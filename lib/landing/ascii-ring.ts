// ASCII ring dot field (ported from module 9339): 850 dots sampled on a
// wobbly ellipse that morph into dot-matrix words and back.
import { DOT_FIELD_VISIBILITY_EVENT } from "./events";
import { isPhoneViewport, prefersReducedMotion } from "./media";

/** 5x8 bitmap font, rows top to bottom. */
const FONT: Record<string, string> = {
  a: "00000 00000 01110 00001 01111 10001 01111 00000",
  b: "10000 10000 10000 11110 10001 10001 11110 00000",
  c: "00000 00000 01110 10001 10000 10001 01110 00000",
  d: "00001 00001 00001 01111 10001 10001 01111 00000",
  e: "00000 00000 01110 10001 11111 10000 01110 00000",
  f: "00110 01001 01000 11100 01000 01000 01000 00000",
  g: "00000 00000 01111 10001 10001 01111 00001 01110",
  h: "10000 10000 10000 10110 11001 10001 10001 00000",
  i: "00100 00000 01100 00100 00100 00100 01110 00000",
  j: "00010 00000 00110 00010 00010 00010 10010 01100",
  k: "10000 10000 10010 10100 11000 10100 10010 00000",
  l: "01100 00100 00100 00100 00100 00100 01110 00000",
  m: "00000 00000 11010 10101 10101 10101 10101 00000",
  n: "00000 00000 10110 11001 10001 10001 10001 00000",
  o: "00000 00000 01110 10001 10001 10001 01110 00000",
  p: "00000 00000 11110 10001 10001 11110 10000 10000",
  q: "00000 00000 01111 10001 10001 01111 00001 00001",
  r: "00000 00000 10110 11001 10000 10000 10000 00000",
  s: "00000 00000 01111 10000 01110 00001 11110 00000",
  t: "01000 01000 11100 01000 01000 01001 00110 00000",
  u: "00000 00000 10001 10001 10001 10011 01101 00000",
  v: "00000 00000 10001 10001 10001 01010 00100 00000",
  w: "00000 00000 10001 10001 10101 10101 01010 00000",
  x: "00000 00000 10001 01010 00100 01010 10001 00000",
  y: "00000 00000 10001 10001 10001 01111 00001 01110",
  z: "00000 00000 11111 00010 00100 01000 11111 00000",
  0: "00000 01110 10011 10101 11001 10001 01110 00000",
  1: "00000 00100 01100 00100 00100 00100 01110 00000",
  2: "00000 01110 10001 00001 00110 01000 11111 00000",
  3: "00000 11111 00010 00100 00010 10001 01110 00000",
  4: "00000 00010 00110 01010 10010 11111 00010 00000",
  5: "00000 11111 10000 11110 00001 10001 01110 00000",
  6: "00000 00110 01000 11110 10001 10001 01110 00000",
  7: "00000 11111 00001 00010 00100 01000 01000 00000",
  8: "00000 01110 10001 01110 10001 10001 01110 00000",
  9: "00000 01110 10001 01111 00001 00010 01100 00000",
  "!": "00000 00100 00100 00100 00100 00000 00100 00000",
  "?": "00000 01110 10001 00010 00100 00000 00100 00000",
  ".": "00000 00000 00000 00000 00000 00000 00100 00000",
  ",": "00000 00000 00000 00000 00000 00000 00100 01000",
  "’": "00100 00100 00000 00000 00000 00000 00000 00000",
  " ": "00000 00000 00000 00000 00000 00000 00000 00000",
};

/** Orthex words (lowercase: the font has no capitals), similar lengths to the original list. */
export const ASCII_RING_WORDS = [
  "a refactor",
  "a test fix",
  "a review",
  "a migration",
  "a bug fix",
  "a diff",
  "a new flag",
  "a rename",
  "an edit",
  "a test run",
  "a session",
  "a commit",
  "a build fix",
  "a readme",
  "a type fix",
  "a code tour",
  "a hotfix",
  "an upgrade",
  "a cleanup",
  "a port",
  "a script",
  "a new test",
  "a lint fix",
  "a mcp task",
  "a dry run",
  "a yes or no",
  "your key",
  "your model",
  "your code",
];

const GRID = 180;
const CENTER = 90;
const DOTS = 850;
const HOLD_MS = 1200;
const MORPH_MS = 800;
const DOT_MS = 520;
const DELAY_MS = 280;

interface Pt {
  x: number;
  y: number;
}
interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const advance = (n: number, spacing: number) => 5 * n + Math.max(0, n - 1) * spacing;
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

function shuffle<T>(arr: readonly T[], rand: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function mulberry32(seed: number) {
  let s = seed;
  return () => {
    let e = Math.imul((s = (s + 0x6d2b79f5) >>> 0) ^ (s >>> 15), 1 | s);
    e = (e + Math.imul(e ^ (e >>> 7), 61 | e)) ^ e;
    return ((e ^ (e >>> 14)) >>> 0) / 0x100000000;
  };
}

/** Weighted random sample of ring points (Efraimidis-Spirakis keys). */
function sampleRing(count: number, rand: () => number, exclude?: Box): Pt[] {
  const all: { point: Pt; weight: number }[] = [];
  for (let i = 0; i < GRID; i++)
    for (let j = 0; j < GRID; j++) {
      const p = { x: i + 0.5, y: j + 0.5 };
      const inBox =
        exclude !== undefined &&
        p.x >= exclude.minX &&
        p.x <= exclude.maxX &&
        p.y >= exclude.minY &&
        p.y <= exclude.maxY;
      const n = Math.hypot((p.x - CENTER) / 67.5, (p.y - CENTER) / 47.7);
      const w = Math.exp(-((n - 1) ** 2) / (2 * 0.000484)) + 0.012 * Math.exp(-((n - 1.1) ** 2) / 0.18);
      all.push({ point: p, weight: inBox || n < 0.6 ? 0 : w });
    }
  return all
    .filter((e) => e.weight > 0)
    .map((e) => ({ point: e.point, key: -Math.log(rand() || 1e-9) / e.weight }))
    .sort((a, b) => a.key - b.key)
    .slice(0, count)
    .map((e) => e.point);
}

function wordPixels(word: string): Pt[] {
  const chars = word.toLowerCase().split("").filter((c) => c in FONT);
  let spacing = 1;
  let use = chars;
  if (advance(use.length, spacing) > GRID) spacing = 0;
  while (use.length > 1 && advance(use.length, spacing) > GRID) use = use.slice(0, -1);
  const pts: Pt[] = [];
  use.forEach((c, ci) => {
    const rows = FONT[c].split(" ");
    const x0 = ci * (5 + spacing);
    rows.forEach((row, ri) => {
      for (let k = 0; k < 5; k++) if (row[k] === "1") pts.push({ x: x0 + k + 0.5, y: ri + 0.5 });
    });
  });
  if (!pts.length) return pts;
  const minX = Math.min(...pts.map((p) => p.x));
  const maxX = Math.max(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const maxY = Math.max(...pts.map((p) => p.y));
  const dx = (GRID - (maxX - minX)) / 2 - minX;
  const dy = (GRID - (maxY - minY)) / 2 - minY;
  return pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

/**
 * Starts the dot field on `canvas` once it is within one viewport of the screen.
 * Returns a cleanup function.
 */
export function mountAsciiRing(canvas: HTMLCanvasElement, words: readonly string[], sourceId: string) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  let teardown: (() => void) | null = null;

  const lazy = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting || teardown) return;
      lazy.disconnect();
      teardown = start(canvas, ctx, words, sourceId);
    },
    { rootMargin: "100% 0px" },
  );
  lazy.observe(canvas);
  return () => {
    lazy.disconnect();
    teardown?.();
  };
}

function start(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  words: readonly string[],
  sourceId: string,
) {
  const rand = mulberry32(24301);
  const picked = shuffle(words, Math.random).slice(0, 7);
  const ring = sampleRing(DOTS, rand);
  const frames: Pt[][] = [ring];
  const parkInfo = ring.map((p) => ({ side: p.x < CENTER ? -1 : 1, spread: rand(), y: 63 + GRID * rand() * 0.3 }));
  const parked: Pt[] = parkInfo.map((p) => ({ x: CENTER + GRID * p.side, y: p.y }));
  const parkedCopy = () => parked.map((p) => ({ ...p }));

  picked.forEach((word) => {
    const pix = wordPixels(word).slice(0, DOTS);
    const box: Box = {
      minX: Math.min(...pix.map((p) => p.x)) - 3,
      maxX: Math.max(...pix.map((p) => p.x)) + 3,
      minY: Math.min(...pix.map((p) => p.y)) - 3,
      maxY: Math.max(...pix.map((p) => p.y)) + 3,
    };
    const fresh = sampleRing(ring.length - pix.length, rand, box);
    const prev = frames[frames.length - 1];
    const order = shuffle(
      ring.map((_, i) => i),
      rand,
    );
    const next: (Pt | undefined)[] = new Array(ring.length);
    order.slice(0, pix.length).forEach((idx, k) => {
      next[idx] = pix[k];
    });
    // greedy nearest matching of the remaining dots onto the new ring points
    const free = new Set(order.slice(pix.length));
    for (const target of fresh) {
      let best = -1;
      let bestD = Infinity;
      for (const idx of free) {
        const d = (prev[idx].x - target.x) ** 2 + (prev[idx].y - target.y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = idx;
        }
      }
      if (best === -1) break;
      free.delete(best);
      next[best] = target;
    }
    frames.push(next.map((p, i) => p ?? prev[i]));
  });

  const delays = ring.map(() => DELAY_MS * rand());
  const holds = frames.map((_, i) => HOLD_MS * (i !== 0 ? 1 : 0));
  const cycle = holds.reduce((sum, h) => sum + h + MORPH_MS, 0);

  let W = 0;
  let H = 0;
  let frameGap = 0;
  let L = 0;
  let LY = 0;
  let RX = 0;
  let RY = 0;

  const resize = () => {
    const cw = canvas.clientWidth;
    const chh = canvas.clientHeight;
    if (!cw || !chh) return;
    const rect = canvas.getBoundingClientRect();
    const zx = rect.width / cw;
    const zy = rect.height / chh;
    const phone = isPhoneViewport();
    frameGap = phone ? 1000 / 30 : 0;
    const dpr = Math.min(window.devicePixelRatio || 1, phone ? 2 : Infinity);
    const sx = zx * dpr;
    const sy = zy * dpr;
    W = cw;
    H = chh;
    const unit = Math.min((0.4 * rect.width * 0.75) / 68, (0.9 * rect.height) / 95.4);
    const r = 0.33 * unit;
    L = unit / zx;
    LY = unit / zy;
    RX = r / zx;
    RY = r / zy;
    const halfUnits = W / 2 / L;
    parkInfo.forEach((p, i) => {
      parked[i].x = CENTER + p.side * (halfUnits + 4 + 12 * p.spread);
    });
    canvas.width = Math.round(W * sx);
    canvas.height = Math.round(H * sy);
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
  };

  let curX = 0;
  let curY = 0;
  let targetX = 0;
  let targetY = 0;
  let pointerInside = false;
  let hover = 0;
  const reduced = prefersReducedMotion();
  let insideElapsed = 0;
  let lastT = 0;
  let raf = 0;
  let running = false;
  let state: "outside" | "entering" | "inside" | "exiting" = "outside";
  let stateElapsed = 0;
  let from: Pt[] = parkedCopy();
  let current: Pt[] = parkedCopy();

  const lerpAll = (a: Pt[], b: Pt[], k: (i: number) => number) =>
    a.map((p, i) => {
      const t = k(i);
      return { x: p.x + (b[i].x - p.x) * t, y: p.y + (b[i].y - p.y) * t };
    });

  const draw = (pts: Pt[]) => {
    ctx.clearRect(0, 0, W, H);
    ctx.beginPath();
    const repel = hover > 0.001;
    const rx = 18 * L;
    const ry = 18 * LY;
    for (let i = 0; i < pts.length; i++) {
      let x = W / 2 + (pts[i].x - CENTER) * L;
      let y = H / 2 + (pts[i].y - CENTER) * LY;
      if (repel) {
        const nx = (x - curX) / rx;
        const ny = (y - curY) / ry;
        const d = Math.hypot(nx, ny);
        if (d > 1e-4 && d < 1) {
          const push = ((1 - d) ** 2 * hover * 7) / d;
          x += nx * push * L;
          y += ny * push * LY;
        }
      }
      ctx.moveTo(x + RX, y);
      ctx.ellipse(x, y, RX, RY, 0, 0, 2 * Math.PI);
    }
    ctx.fillStyle = "#000000";
    ctx.fill();
  };

  const timelineAt = (elapsed: number) => {
    let t = elapsed % cycle;
    for (let i = 0; i < frames.length; i++) {
      if (t < holds[i]) return { from: i, to: i, elapsed: 0 };
      t -= holds[i];
      if (t < MORPH_MS) return { from: i, to: (i + 1) % frames.length, elapsed: t };
      t -= MORPH_MS;
    }
    return { from: 0, to: 0, elapsed: 0 };
  };

  const tick = (now: number) => {
    if (frameGap && lastT && now - lastT < frameGap) {
      raf = requestAnimationFrame(tick);
      return;
    }
    const dt = lastT ? Math.min(now - lastT, 64) : 0;
    lastT = now;
    const k = 1 - Math.exp(-dt / 90);
    curX += (targetX - curX) * k;
    curY += (targetY - curY) * k;
    const step = dt / (pointerInside ? 160 : 420);
    const diff = (pointerInside ? 1 : 0) - hover;
    hover += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;

    if (state === "entering") {
      stateElapsed += dt;
      current = lerpAll(from, ring, (i) => easeInOutCubic(clamp01((stateElapsed - delays[i]) / DOT_MS)));
      if (stateElapsed >= MORPH_MS) {
        state = "inside";
        insideElapsed = 0;
        current = ring.map((p) => ({ ...p }));
      }
    } else if (state === "inside") {
      insideElapsed += dt;
      const seg = timelineAt(insideElapsed);
      current = lerpAll(frames[seg.from], frames[seg.to], (i) =>
        easeInOutCubic(clamp01((seg.elapsed - delays[i]) / DOT_MS)),
      );
    } else if (state === "exiting") {
      stateElapsed += dt;
      current = lerpAll(from, parked, (i) => easeInOutCubic(clamp01((stateElapsed - delays[i]) / DOT_MS)));
      if (stateElapsed >= MORPH_MS) {
        state = "outside";
        current = parkedCopy();
      }
    }
    draw(current);
    if (state === "outside") stop();
    else raf = requestAnimationFrame(tick);
  };

  const run = () => {
    if (running || document.hidden) return;
    running = true;
    lastT = 0;
    raf = requestAnimationFrame(tick);
  };
  const stop = () => {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  const announce = (inView: boolean) =>
    window.dispatchEvent(new CustomEvent(DOT_FIELD_VISIBILITY_EVENT, { detail: { sourceId, inView } }));

  resize();
  current = parkedCopy();
  draw(current);

  const fine = !reduced && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const onPointerMove = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const zx = rect.width / canvas.clientWidth;
    const zy = rect.height / canvas.clientHeight;
    const x = (e.clientX - rect.left) / zx;
    const y = (e.clientY - rect.top) / zy;
    const mx = 18 * L;
    const my = 18 * LY;
    const inside = x >= -mx && x <= W + mx && y >= -my && y <= H + my;
    targetX = x;
    targetY = y;
    if (inside && !pointerInside) {
      curX = x;
      curY = y;
    }
    pointerInside = inside;
  };
  const onPointerLeave = () => {
    pointerInside = false;
  };
  if (fine) {
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("blur", onPointerLeave);
  }
  const onVisibility = () => {
    if (document.hidden) stop();
    else if (state !== "outside") run();
  };
  document.addEventListener("visibilitychange", onVisibility);

  const io = new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting && entry.intersectionRatio >= 0.2) {
        announce(true);
        if (state === "inside" || state === "entering") return;
        if (reduced) {
          state = "inside";
          current = frames[Math.min(1, frames.length - 1)].map((p) => ({ ...p }));
          draw(current);
          return;
        }
        from = current.map((p) => ({ ...p }));
        stateElapsed = 0;
        state = "entering";
        run();
      } else {
        announce(false);
        if (state === "outside" || state === "exiting") return;
        if (reduced) {
          state = "outside";
          current = parkedCopy();
          draw(current);
          return;
        }
        from = current.map((p) => ({ ...p }));
        stateElapsed = 0;
        state = "exiting";
        run();
      }
    },
    { threshold: 0.2 },
  );
  io.observe(canvas);

  const ro = new ResizeObserver(() => {
    resize();
    if (state === "outside") current = parkedCopy();
    draw(current);
  });
  ro.observe(canvas);

  return () => {
    if (fine) {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("blur", onPointerLeave);
    }
    document.removeEventListener("visibilitychange", onVisibility);
    io.disconnect();
    ro.disconnect();
    announce(false);
    stop();
  };
}
