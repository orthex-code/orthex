// Edge-lens chromatic overlay (ported from module 53483).
// A tiny DOM rasteriser paints only the elements inside the top and bottom
// viewport strips into a 2D canvas; a WebGL2 shader bends those strips
// (circular lens sag) and adds a 16-tap spectral dispersion.

const isHighFixed = (s: CSSStyleDeclaration) => s.position === "fixed" && Number(s.zIndex) >= 30;
const TRANSPARENT = /^(transparent|rgba\([^)]*,\s*0\))$/;
const SIDES: Record<string, [number, number]> = {
  top: [0, -1],
  bottom: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};
const SVG_STYLE_PROPS =
  "fill fill-opacity stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin opacity visibility display color font-family font-size font-weight letter-spacing text-anchor dominant-baseline".split(
    " ",
  );

export const LENS_BAND = 0.08;
export const LENS_STRIP = 0.096;

type Radii = number[];
interface Clip {
  rect: DOMRect;
  radii: Radii;
}
interface TextCache {
  data: string;
  width: number;
  count: number;
  words: { text: string; x: number; top: number }[];
}
interface SvgCache {
  observer: MutationObserver;
  dirty: boolean;
  loading: boolean;
  image: HTMLImageElement | null;
}

function radii(style: CSSStyleDeclaration, rect: DOMRect, zoom: number): Radii {
  const max = Math.min(rect.width, rect.height) / 2;
  return [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ].map((r) => Math.min(max, (parseFloat(r) || 0) * zoom));
}

function roundRectPath(ctx: CanvasRenderingContext2D, rect: DOMRect, r: Radii) {
  ctx.beginPath();
  ctx.roundRect(rect.left, rect.top, rect.width, rect.height, r);
}

function linearGradient(
  ctx: CanvasRenderingContext2D,
  image: string,
  rect: DOMRect,
): CanvasGradient | null {
  const m = /^linear-gradient\((.*)\)$/.exec(image);
  if (!m) return null;
  const parts = m[1].split(/,(?![^(]*\))/).map((s) => s.trim());
  const first = parts[0].replace(/\s*in \S+$/, "");
  let dx = 0;
  let dy = 1;
  if (/^(to |-?[\d.]+deg$|$)/.test(first)) {
    parts.shift();
    if (first.endsWith("deg")) {
      const a = (parseFloat(first) * Math.PI) / 180;
      dx = Math.sin(a);
      dy = -Math.cos(a);
    } else if (first) {
      [dx, dy] = first
        .slice(3)
        .split(" ")
        .reduce<[number, number]>(
          ([x, y], w) => [x + (SIDES[w]?.[0] ?? 0), y + (SIDES[w]?.[1] ?? 0)],
          [0, 0],
        );
      if (dx && dy) {
        dx *= rect.height;
        dy *= rect.width;
      }
    }
  }
  if (parts.length < 2) return null;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  const half = (Math.abs(rect.width * dx) + Math.abs(rect.height * dy)) / 2;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
  try {
    parts.forEach((stop, i) => {
      const pm = /\s(-?[\d.]+)%$/.exec(stop);
      g.addColorStop(
        pm ? Math.min(1, Math.max(0, parseFloat(pm[1]) / 100)) : i / (parts.length - 1),
        pm ? stop.slice(0, pm.index) : stop,
      );
    });
  } catch {
    return null;
  }
  return g;
}

export class StripRasterizer {
  private root: Element;
  private background: string;
  private tracked = new Set<Element>();
  private inside: [Set<Element>, Set<Element>] = [new Set(), new Set()];
  private observers: IntersectionObserver[];
  private mutations: MutationObserver;
  private texts = new WeakMap<Text, TextCache>();
  private svgs = new Map<SVGSVGElement, SvgCache>();
  private opacities = new Map<Element, number>();
  private clips = new Map<Element, Clip | null>();
  private zoom = 1;

  constructor(root: Element, strip: number) {
    this.root = root;
    this.background = getComputedStyle(document.documentElement)
      .getPropertyValue("--color-background")
      .trim() || "#f2f3f1";
    const inset = Math.round((1 - 1.6 * strip) * 100);
    this.observers = [`0px 0px -${inset}% 0px`, `-${inset}% 0px 0px 0px`].map(
      (rootMargin, idx) =>
        new IntersectionObserver(
          (entries) => {
            for (const en of entries) {
              if (en.isIntersecting) this.inside[idx].add(en.target);
              else this.inside[idx].delete(en.target);
            }
          },
          { rootMargin },
        ),
    );
    this.mutations = new MutationObserver((records) => {
      for (const r of records) {
        r.addedNodes.forEach((n) => this.track(n));
        r.removedNodes.forEach((n) => this.untrack(n));
      }
    });
    this.mutations.observe(root, { childList: true, subtree: true });
    this.track(root);
  }

  destroy() {
    this.observers.forEach((o) => o.disconnect());
    this.mutations.disconnect();
    this.svgs.forEach((s) => s.observer.disconnect());
    this.svgs.clear();
  }

  private track(node: Node) {
    if (!(node instanceof Element) || this.tracked.has(node)) return;
    this.tracked.add(node);
    this.observers.forEach((o) => o.observe(node));
    if (node instanceof SVGSVGElement) return;
    for (const c of Array.from(node.children)) this.track(c);
  }

  private untrack(node: Node) {
    if (!(node instanceof Element) || !this.tracked.delete(node)) return;
    this.observers.forEach((o) => o.unobserve(node));
    this.inside.forEach((s) => s.delete(node));
    if (node instanceof SVGSVGElement) {
      this.svgs.get(node)?.observer.disconnect();
      this.svgs.delete(node);
    }
    for (const c of Array.from(node.children)) this.untrack(c);
  }

  /** Paints the top strip, then the bottom strip, stacked into `ctx` (CSS px). */
  paint(ctx: CanvasRenderingContext2D, stripPx: number) {
    this.zoom = parseFloat(getComputedStyle(document.body).zoom) || 1;
    this.opacities.clear();
    this.clips.clear();
    const { clientWidth: w, clientHeight: h } = document.documentElement;
    this.inside.forEach((set, idx) => {
      const top = idx ? h - stripPx : 0;
      ctx.save();
      ctx.translate(0, idx * stripPx - top);
      ctx.beginPath();
      ctx.rect(0, top, w, stripPx);
      ctx.clip();
      ctx.fillStyle = this.background;
      ctx.fillRect(0, top, w, stripPx);
      const ordered = [...set].sort((a, b) =>
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
      );
      for (const el of ordered) this.paintElement(ctx, el, top, top + stripPx);
      ctx.restore();
    });
  }

  private opacity(el: Element | null): number {
    if (!el || el === this.root) return 1;
    let o = this.opacities.get(el);
    if (o === undefined) {
      const s = getComputedStyle(el);
      o = isHighFixed(s) ? 0 : parseFloat(s.opacity) * this.opacity(el.parentElement);
      this.opacities.set(el, o);
    }
    return o;
  }

  private clip(el: Element): Clip | null {
    const parent = el.parentElement;
    if (el === this.root || !parent || parent === this.root) return null;
    if (!this.clips.has(parent)) {
      const s = getComputedStyle(parent);
      const rect =
        s.overflowX !== "visible" || s.overflowY !== "visible" ? parent.getBoundingClientRect() : null;
      this.clips.set(parent, rect ? { rect, radii: radii(s, rect, this.zoom) } : this.clip(parent));
    }
    return this.clips.get(parent) ?? null;
  }

  private paintElement(ctx: CanvasRenderingContext2D, el: Element, y0: number, y1: number) {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom <= y0 || rect.top >= y1) return;
    const s = getComputedStyle(el);
    if (s.visibility === "hidden") return;
    const alpha = this.opacity(el);
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const c = this.clip(el);
    if (c) {
      roundRectPath(ctx, c.rect, c.radii);
      ctx.clip();
    }
    const r = radii(s, rect, this.zoom);
    if (s.backgroundClip !== "text") {
      for (const fill of [s.backgroundColor, linearGradient(ctx, s.backgroundImage, rect)]) {
        if (!fill || (typeof fill === "string" && TRANSPARENT.test(fill))) continue;
        ctx.fillStyle = fill;
        roundRectPath(ctx, rect, r);
        ctx.fill();
      }
    }
    this.drawBorders(ctx, s, rect, r);
    if (s.overflowX !== "visible" || s.overflowY !== "visible") {
      roundRectPath(ctx, rect, r);
      ctx.clip();
    }
    if (el instanceof HTMLImageElement || el instanceof HTMLVideoElement) this.drawMedia(ctx, el, rect, s, r);
    else if (el instanceof HTMLCanvasElement) {
      if (el.width && el.height) ctx.drawImage(el, rect.left, rect.top, rect.width, rect.height);
    } else if (el instanceof SVGSVGElement) this.drawSvg(ctx, el, rect);
    else if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) this.drawField(ctx, el, rect, s);
    if (!(el instanceof SVGElement)) {
      for (const n of Array.from(el.childNodes)) {
        if (n instanceof Text && n.data.trim()) this.drawText(ctx, n, s);
      }
    }
    ctx.restore();
  }

  private drawBorders(ctx: CanvasRenderingContext2D, s: CSSStyleDeclaration, rect: DOMRect, r: Radii) {
    const sides = ["top", "right", "bottom", "left"].map((side) => ({
      width:
        s.getPropertyValue(`border-${side}-style`) === "none"
          ? 0
          : (parseFloat(s.getPropertyValue(`border-${side}-width`)) || 0) * this.zoom,
      color: s.getPropertyValue(`border-${side}-color`),
    }));
    const [t, rt, b, l] = sides;
    if (sides.every((x) => x.width === t.width && x.color === t.color)) {
      if (!t.width || TRANSPARENT.test(t.color)) return;
      const h = t.width / 2;
      ctx.strokeStyle = t.color;
      ctx.lineWidth = t.width;
      ctx.beginPath();
      ctx.roundRect(
        rect.left + h,
        rect.top + h,
        rect.width - t.width,
        rect.height - t.width,
        r.map((x) => Math.max(0, x - h)),
      );
      ctx.stroke();
      return;
    }
    const boxes: [number, number, number, number][] = [
      [rect.left, rect.top, rect.width, t.width],
      [rect.right - rt.width, rect.top, rt.width, rect.height],
      [rect.left, rect.bottom - b.width, rect.width, b.width],
      [rect.left, rect.top, l.width, rect.height],
    ];
    sides.forEach((side, i) => {
      if (!side.width) return;
      ctx.fillStyle = side.color;
      ctx.fillRect(...boxes[i]);
    });
  }

  private drawMedia(
    ctx: CanvasRenderingContext2D,
    el: HTMLImageElement | HTMLVideoElement,
    rect: DOMRect,
    s: CSSStyleDeclaration,
    r: Radii,
  ) {
    const [nw, nh] =
      el instanceof HTMLVideoElement
        ? [el.readyState >= 2 ? el.videoWidth : 0, el.videoHeight]
        : [el.complete ? el.naturalWidth : 0, el.naturalHeight];
    if (
      !nw ||
      (el instanceof HTMLImageElement &&
        new URL(el.currentSrc || el.src, location.href).origin !== location.origin)
    )
      return;
    const fit = s.objectFit;
    const k =
      fit === "cover"
        ? Math.max(rect.width / nw, rect.height / nh)
        : fit === "contain"
          ? Math.min(rect.width / nw, rect.height / nh)
          : 0;
    const w = k ? nw * k : rect.width;
    const h = k ? nh * k : rect.height;
    ctx.save();
    roundRectPath(ctx, rect, r);
    ctx.clip();
    ctx.drawImage(el, rect.left + (rect.width - w) / 2, rect.top + (rect.height - h) / 2, w, h);
    ctx.restore();
  }

  private setFont(ctx: CanvasRenderingContext2D, s: CSSStyleDeclaration) {
    const size = parseFloat(s.fontSize) * this.zoom;
    ctx.font = `${s.fontStyle} ${s.fontWeight} ${size}px ${s.fontFamily}`;
    ctx.letterSpacing = `${(parseFloat(s.letterSpacing) || 0) * this.zoom}px`;
    ctx.fillStyle = s.color;
    return ctx.measureText("Hg");
  }

  private drawText(ctx: CanvasRenderingContext2D, node: Text, s: CSSStyleDeclaration) {
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = range.getClientRects();
    if (!rects.length) return;
    const first = rects[0];
    const width = node.parentElement!.getBoundingClientRect().width;
    let cache = this.texts.get(node);
    if (!cache || cache.data !== node.data || cache.width !== width || cache.count !== rects.length) {
      const words: TextCache["words"] = [];
      let i = 0;
      for (const part of node.data.split(/(\s+)/)) {
        const start = i;
        i += part.length;
        if (!part.trim()) continue;
        range.setStart(node, start);
        range.setEnd(node, i);
        const wr = range.getClientRects()[0];
        if (wr) words.push({ text: part, x: wr.left - first.left, top: wr.top - first.top });
      }
      cache = { data: node.data, width, count: rects.length, words };
      this.texts.set(node, cache);
    }
    const ascent = this.setFont(ctx, s).fontBoundingBoxAscent;
    for (const w of cache.words) ctx.fillText(w.text, first.left + w.x, first.top + w.top + ascent);
  }

  private drawField(
    ctx: CanvasRenderingContext2D,
    el: HTMLTextAreaElement | HTMLInputElement,
    rect: DOMRect,
    s: CSSStyleDeclaration,
  ) {
    if (!el.value) return;
    const z = this.zoom;
    const m = this.setFont(ctx, s);
    const ascent = m.fontBoundingBoxAscent;
    const lh = (parseFloat(s.lineHeight) || 1.2 * parseFloat(s.fontSize)) * z;
    const x = rect.left + (parseFloat(s.paddingLeft) || 0) * z;
    const y =
      rect.top +
      (parseFloat(s.paddingTop) || 0) * z +
      (lh - ascent - m.fontBoundingBoxDescent) / 2 +
      ascent -
      el.scrollTop * z;
    el.value.split("\n").forEach((line, i) => ctx.fillText(line, x, y + i * lh));
  }

  private drawSvg(ctx: CanvasRenderingContext2D, el: SVGSVGElement, rect: DOMRect) {
    let cache = this.svgs.get(el);
    if (!cache) {
      const fresh: SvgCache = {
        observer: new MutationObserver(() => (fresh.dirty = true)),
        dirty: true,
        loading: false,
        image: null,
      };
      fresh.observer.observe(el, { attributes: true, childList: true, subtree: true, characterData: true });
      this.svgs.set(el, fresh);
      cache = fresh;
    }
    if (cache.dirty && !cache.loading) {
      const entry = cache;
      entry.dirty = false;
      entry.loading = true;
      const clone = el.cloneNode(true) as SVGSVGElement;
      const cloned = [clone, ...Array.from(clone.querySelectorAll("*"))];
      [el, ...Array.from(el.querySelectorAll("*"))].forEach((src, i) => {
        const cs = getComputedStyle(src);
        cloned[i].setAttribute("style", SVG_STYLE_PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(";"));
        cloned[i].removeAttribute("class");
      });
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", String(rect.width));
      clone.setAttribute("height", String(rect.height));
      const url = URL.createObjectURL(
        new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" }),
      );
      const img = new Image();
      img.onload = img.onerror = () => {
        URL.revokeObjectURL(url);
        entry.loading = false;
        if (img.naturalWidth) entry.image = img;
      };
      img.src = url;
    }
    if (cache.image) ctx.drawImage(cache.image, rect.left, rect.top, rect.width, rect.height);
  }
}

const LENS_VERT = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const LENS_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uStrips; // top strip, then bottom strip, top row first
in vec2 vUv;
out vec4 outColor;

const float BAND = 0.08;
const float STRIP = 0.096;

vec3 scene(vec2 uv) {
  float fromTop = 1.0 - uv.y;
  float row = fromTop < 0.5
    ? clamp(fromTop, 0.0, STRIP)
    : STRIP + clamp(fromTop - (1.0 - STRIP), 0.0, STRIP);
  return texture(uStrips, vec2(uv.x, row / (2.0 * STRIP))).rgb;
}

void main() {
  bool top = vUv.y > 0.5;
  float t = (top ? vUv.y - (1.0 - BAND) : BAND - vUv.y) / BAND;
  if (t < 0.0) discard;

  float dist = (1.0 - sqrt(1.0 - t * t)) * BAND;
  vec2 uv = vec2(vUv.x, vUv.y + (top ? -dist : dist));

  vec3 color = vec3(0.0);
  vec3 weights = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    float s = float(i) / 15.0;
    vec3 w = vec3(
      smoothstep(0.8, 0.2, s),
      smoothstep(0.0, 0.5, s) * smoothstep(1.0, 0.5, s),
      smoothstep(0.2, 0.8, s)
    );
    color += scene(uv + vec2(0.0, (s - 0.5) * 0.3 * dist)) * w;
    weights += w;
  }

  float alpha = smoothstep(0.0, 0.12, t);
  outColor = vec4(color / weights * alpha, alpha);
}
`;

/** Mounts the lens on `canvas`. Returns a cleanup function (or null when WebGL2 is missing). */
export function mountEdgeLens(canvas: HTMLCanvasElement): (() => void) | null {
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false });
  const strips = document.createElement("canvas");
  const ctx = strips.getContext("2d");
  if (!gl || !ctx) return null;
  const program = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, LENS_VERT],
    [gl.FRAGMENT_SHADER, LENS_FRAG],
  ] as const) {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    gl.attachShader(program, sh);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error("[lens]", gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const raster = new StripRasterizer(document.body, LENS_STRIP);
  const doc = document.documentElement;
  let dpr = 0;
  let cw = 0;
  let ch = 0;
  let stripPx = 0;
  let raf = 0;

  const frame = () => {
    raf = requestAnimationFrame(frame);
    const nextDpr = Math.min(devicePixelRatio || 1, 2);
    if (doc.clientWidth !== cw || doc.clientHeight !== ch || nextDpr !== dpr) {
      dpr = nextDpr;
      cw = doc.clientWidth;
      ch = doc.clientHeight;
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      stripPx = Math.ceil(LENS_STRIP * ch);
      strips.width = canvas.width;
      strips.height = Math.round(2 * stripPx * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    raster.paint(ctx, stripPx);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, strips);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  const insideHighFixed = (el: Element | null) => {
    for (; el; el = el.parentElement) if (isHighFixed(getComputedStyle(el))) return true;
    return false;
  };

  // Clicks inside a band are re-targeted to the element under the refracted point.
  const onClick = (e: MouseEvent) => {
    if (!e.isTrusted) return;
    const band = LENS_BAND * ch;
    const y = e.clientY;
    const top = y < band;
    if (!top && y <= ch - band) return;
    const target = e.target as Element | null;
    if (insideHighFixed(target) && target?.closest("a, button, input, textarea, select, label")) return;
    const t = top ? (band - y) / band : (y - ch + band) / band;
    const sag = (1 - Math.sqrt(1 - t * t)) * band;
    const hit = document
      .elementsFromPoint(e.clientX, top ? y + sag : y - sag)
      .find((el) => !insideHighFixed(el));
    if (hit instanceof HTMLElement && hit !== target) {
      e.preventDefault();
      e.stopPropagation();
      hit.click();
    }
  };

  raf = requestAnimationFrame(frame);
  window.addEventListener("click", onClick, true);
  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener("click", onClick, true);
    raster.destroy();
    gl.deleteTexture(tex);
    gl.deleteProgram(program);
  };
}
