"use client";
// 3D tile map from the Orthex site (canvas 2D, no WebGL): perspective plane, extruded tiles, parallax.
import { useEffect, useRef } from "react";

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ------------------------------------------------------------------ hero 3D tile map

/** Smooth 2D value noise in [0, 1]. */
function makeNoise(seed: number) {
  const perm = new Uint8Array(512);
  let s = seed >>> 0;
  const rnd = () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296;
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [p[i], p[j]] = [p[j]!, p[i]!];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255]!;
  const val = new Float32Array(256).map(() => rnd());
  const at = (x: number, y: number) => val[perm[(perm[x & 255]! + y) & 511]!]!;
  const fade = (t: number) => t * t * (3 - 2 * t);
  const n2 = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = fade(x - xi), yf = fade(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  };
  return (x: number, y: number) => n2(x, y) * 0.55 + n2(x * 2.1, y * 2.1) * 0.28 + n2(x * 4.3, y * 4.3) * 0.17;
}

/** One raised tile: its base point, half-sizes, height and the three face colours. */
type Tile = { x: number; y: number; rx: number; ry: number; h: number; top: string; left: string; right: string; lift: number; e: number };

/**
 * A 3D map of raised blue tiles on a tilted ground plane: land masses from noise, each tile an
 * extruded block (lit top, shaded sides) that gets smaller and fades toward the horizon. Calls
 * pulse as bright tiles with rings and links arc between them; tiles under the pointer rise and
 * glow, and the whole plane eases with the pointer for a little parallax. The static plane is
 * drawn once to an offscreen layer; only the light and the raised tiles are redrawn per frame.
 */
export function DotMap({ className, seed = 4663, full = false }: { className?: string; seed?: number; full?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    const layer = document.createElement("canvas");
    const lctx = layer.getContext("2d")!;
    const noise = makeNoise(seed);
    const still = reduced();
    let W = 0, H = 0, dpr = 1, pad = 0;
    let tiles: Tile[] = [];
    let nodes: { i: number; t0: number; per: number }[] = [];
    let links: { a: number; b: number; t0: number; dur: number }[] = [];
    const ptr = { x: -9999, y: -9999, tx: -9999, ty: -9999, on: 0, ton: 0, px: 0, py: 0 };

    /** Draws one extruded tile (top diamond lifted by h, then its left and right faces). */
    const block = (g: CanvasRenderingContext2D, t: Tile, h: number, top: string, left: string, right: string) => {
      const { x, y, rx, ry } = t;
      const yt = y - h;
      if (h > 0.6) {
        g.beginPath();
        g.moveTo(x - rx, yt);
        g.lineTo(x, yt + ry);
        g.lineTo(x, y + ry);
        g.lineTo(x - rx, y);
        g.closePath();
        g.fillStyle = left;
        g.fill();
        g.beginPath();
        g.moveTo(x + rx, yt);
        g.lineTo(x, yt + ry);
        g.lineTo(x, y + ry);
        g.lineTo(x + rx, y);
        g.closePath();
        g.fillStyle = right;
        g.fill();
      }
      g.beginPath();
      g.moveTo(x, yt - ry);
      g.lineTo(x + rx, yt);
      g.lineTo(x, yt + ry);
      g.lineTo(x - rx, yt);
      g.closePath();
      g.fillStyle = top;
      g.fill();
    };

    const host = c.parentElement ?? c;
    const setup = () => {
      // Size from the container: the canvas itself is larger by `pad` on each side.
      const r = host.getBoundingClientRect();
      W = Math.max(1, r.width);
      H = Math.max(1, r.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      pad = Math.round(Math.min(W, H) * 0.03); // room for the parallax shift
      for (const cv of [c, layer]) {
        cv.width = Math.round((W + pad * 2) * dpr);
        cv.height = Math.round((H + pad * 2) * dpr);
      }
      c.style.width = `${W + pad * 2}px`;
      c.style.height = `${H + pad * 2}px`;
      c.style.left = `${-pad}px`;
      c.style.top = `${-pad}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      lctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Ground plane seen from above at an angle: screen y = horizon + K / z (z = depth).
      const Wp = W + pad * 2, Hp = H + pad * 2;
      const mobile = W < 760;
      const c0 = Math.max(16, Math.min(30, Wp / 56)); // tile width at the nearest row
      const horizon = -0.42 * Hp;
      const K = Hp * 1.04 - horizon;
      const zFar = K / (-12 - horizon);
      const q = 1 / (1 - c0 / (2.05 * K)); // row step: rows are about half a tile apart on screen
      const cx = full || mobile ? Wp * 0.5 : Wp * 0.64;
      const out: Tile[] = [];
      let row = 0;
      for (let z = 1; z < zFar; z *= q, row++) {
        const y = horizon + K / z;
        const cw = c0 / z;
        const half = Math.ceil((Wp / 2 + Math.abs(cx - Wp / 2)) / cw) + 2;
        const depth = Math.log(z) / Math.log(zFar); // 0 near .. 1 at the horizon
        for (let j = -half; j <= half; j++) {
          const col = j + (row % 2 ? 0.5 : 0);
          const x = cx + col * cw;
          if (x < -cw || x > Wp + cw) continue;
          // Continents and islands, in world units (col, row) so the land sits on the plane.
          const n = noise(col * 0.06 + 11.3, row * 0.075 + 4.1);
          const u = x / Wp;
          const leftFade = full || mobile ? 0 : Math.max(0, 0.34 - u) * 1.2;
          const shape = n + 0.1 * Math.sin(col * 0.05) - leftFade;
          if (shape < 0.53) continue;
          const e = Math.min(1, (shape - 0.53) / 0.24);
          // Fog toward the horizon, light from the top right.
          const fog = 1 - depth * 0.78;
          const light = (0.35 + 0.65 * e) * fog * (0.62 + 0.38 * Math.min(1, u * 1.5));
          const L = 10 + light * 34;
          const S = 34 + e * 26;
          out.push({
            x, y,
            rx: cw * 0.46,
            ry: cw * 0.26,
            h: cw * (0.15 + e * e * 1.05),
            e,
            lift: cw * 1.6,
            top: `hsl(16 ${S.toFixed(0)}% ${L.toFixed(1)}%)`,
            left: `hsl(18 ${(S - 6).toFixed(0)}% ${(L * 0.55).toFixed(1)}%)`,
            right: `hsl(20 ${(S - 10).toFixed(0)}% ${(L * 0.38).toFixed(1)}%)`,
          });
        }
      }
      // Far rows first, so nearer blocks overlap the ones behind them.
      out.sort((a, b) => a.y - b.y);
      tiles = out;
      lctx.clearRect(0, 0, Wp, Hp);
      for (const t of tiles) block(lctx, t, t.h, t.top, t.left, t.right);
      // A thin lit rim on the highest blocks.
      lctx.fillStyle = "rgba(255, 190, 160, .35)";
      for (const t of tiles) if (t.e > 0.85 && t.rx > 4) lctx.fillRect(t.x - t.rx * 0.35, t.y - t.h - t.ry - 0.5, t.rx * 0.7, 1);
      const pick = () => Math.floor(Math.random() * tiles.length);
      nodes = tiles.length ? Array.from({ length: Math.min(22, Math.round(tiles.length / 450)) }, () => ({ i: pick(), t0: Math.random() * 6, per: 3 + Math.random() * 4 })) : [];
      links = [];
      ctx.clearRect(0, 0, Wp, Hp);
      ctx.drawImage(layer, 0, 0, Wp, Hp);
    };

    let raf = 0;
    let last = performance.now();
    const draw = (now: number) => {
      const t = now / 1000;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const Wp = W + pad * 2, Hp = H + pad * 2;
      ptr.x += (ptr.tx - ptr.x) * Math.min(1, dt * 9);
      ptr.y += (ptr.ty - ptr.y) * Math.min(1, dt * 9);
      ptr.on += (ptr.ton - ptr.on) * Math.min(1, dt * 4);
      // Parallax: the plane drifts a little against the pointer.
      const tpx = ptr.ton ? -((ptr.tx - pad) / W - 0.5) * pad * 1.6 : 0;
      const tpy = ptr.ton ? -((ptr.ty - pad) / H - 0.5) * pad * 1.2 : 0;
      ptr.px += (tpx - ptr.px) * Math.min(1, dt * 3);
      ptr.py += (tpy - ptr.py) * Math.min(1, dt * 3);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, Wp, Hp);
      ctx.translate(ptr.px, ptr.py);
      ctx.drawImage(layer, 0, 0, Wp, Hp);

      // A slow band of light sweeps across the plane.
      ctx.globalCompositeOperation = "lighter";
      const sweep = (((t * 0.05) % 1.4) - 0.2) * Wp;
      const g = ctx.createLinearGradient(sweep - 260, 0, sweep + 260, 0);
      g.addColorStop(0, "rgba(240, 150, 110, 0)");
      g.addColorStop(0.5, "rgba(240, 150, 110, .09)");
      g.addColorStop(1, "rgba(240, 150, 110, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, Wp, Hp);
      ctx.globalCompositeOperation = "source-over";

      // Pointer: nearby blocks rise and glow (redrawn front to back order is kept by y).
      if (ptr.on > 0.01) {
        const px = ptr.x - ptr.px, py = ptr.y - ptr.py;
        const R = Math.max(120, Math.min(W, H) * 0.2);
        for (const tl of tiles) {
          const dx = tl.x - px, dy = (tl.y - py) * 1.6;
          const d2 = dx * dx + dy * dy;
          if (d2 > R * R) continue;
          const k = (1 - Math.sqrt(d2) / R) ** 2 * ptr.on;
          if (k < 0.03) continue;
          const L = 30 + 38 * k;
          block(ctx, tl, tl.h + tl.lift * k, `hsl(16 78% ${L.toFixed(1)}%)`, `hsl(18 62% ${(L * 0.55).toFixed(1)}%)`, `hsl(20 55% ${(L * 0.4).toFixed(1)}%)`);
        }
      }

      // Calls: a tile pulses with a ring on the plane; now and then a link arcs to another.
      ctx.globalCompositeOperation = "lighter";
      for (const n of nodes) {
        const tl = tiles[n.i];
        if (!tl) continue;
        const ph = ((t + n.t0) % n.per) / n.per;
        const a = Math.max(0, 1 - ph * 2.2);
        const yt = tl.y - tl.h;
        ctx.fillStyle = `rgba(170,215,255,${(0.35 + 0.6 * a).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(tl.x, yt - tl.ry);
        ctx.lineTo(tl.x + tl.rx, yt);
        ctx.lineTo(tl.x, yt + tl.ry);
        ctx.lineTo(tl.x - tl.rx, yt);
        ctx.closePath();
        ctx.fill();
        if (a > 0) {
          const rr = tl.rx * (1.5 + ph * 9);
          ctx.strokeStyle = `rgba(110,180,255,${(0.55 * a).toFixed(3)})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(tl.x, yt, rr, rr * 0.56, 0, 0, Math.PI * 2);
          ctx.stroke();
          // A beam of light above the call.
          const beam = ctx.createLinearGradient(0, yt - tl.rx * 9, 0, yt);
          beam.addColorStop(0, "rgba(235, 140, 100, 0)");
          beam.addColorStop(1, `rgba(120,190,255,${(0.35 * a).toFixed(3)})`);
          ctx.fillStyle = beam;
          ctx.fillRect(tl.x - Math.max(0.8, tl.rx * 0.12), yt - tl.rx * 9, Math.max(1.6, tl.rx * 0.24), tl.rx * 9);
        }
      }
      if (!still && nodes.length > 1 && links.length < 4 && Math.random() < dt * 0.8) {
        const a = Math.floor(Math.random() * nodes.length);
        let b = Math.floor(Math.random() * nodes.length);
        if (b === a) b = (b + 1) % nodes.length;
        links.push({ a, b, t0: t, dur: 1.6 + Math.random() * 1.2 });
      }
      links = links.filter((l) => t - l.t0 < l.dur + 0.6);
      for (const l of links) {
        const A = tiles[nodes[l.a]!.i], B = tiles[nodes[l.b]!.i];
        if (!A || !B) continue;
        const ay = A.y - A.h, by = B.y - B.h;
        const mx = (A.x + B.x) / 2, my = Math.min(ay, by) - Math.hypot(B.x - A.x, by - ay) * 0.45;
        const k = Math.min(1, (t - l.t0) / l.dur);
        const fadeOut = 1 - Math.max(0, (t - l.t0 - l.dur) / 0.6);
        ctx.strokeStyle = `rgba(120,190,255,${(0.32 * fadeOut).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(A.x, ay);
        ctx.quadraticCurveTo(mx, my, B.x, by);
        ctx.stroke();
        ctx.setLineDash([]);
        const px = (1 - k) * (1 - k) * A.x + 2 * (1 - k) * k * mx + k * k * B.x;
        const py = (1 - k) * (1 - k) * ay + 2 * (1 - k) * k * my + k * k * by;
        ctx.fillStyle = `rgba(225,242,255,${fadeOut.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
      if (!still) raf = requestAnimationFrame(draw);
    };

    const onMove = (e: PointerEvent) => {
      const r = c.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const inside = x >= pad && y >= pad && x <= r.width - pad && y <= r.height - pad;
      ptr.tx = x;
      ptr.ty = y;
      if (ptr.on < 0.02) {
        ptr.x = x;
        ptr.y = y;
      }
      ptr.ton = inside ? 1 : 0;
    };
    const onLeave = () => (ptr.ton = 0);
    setup();
    raf = requestAnimationFrame(draw);
    const ro = new ResizeObserver(() => {
      setup();
      if (still) requestAnimationFrame(draw);
    });
    ro.observe(host);
    addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    // Pause while off screen.
    const io = new IntersectionObserver(([en]) => {
      cancelAnimationFrame(raf);
      if (en?.isIntersecting && !still) {
        last = performance.now();
        raf = requestAnimationFrame(draw);
      }
    });
    io.observe(host);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, [seed, full]);
  return <canvas ref={ref} className={className} style={{ position: "absolute" }} aria-hidden />;
}

// ------------------------------------------------------------------ preloader

/** Counts to 100% while fonts load, then fades out (once per session). */
