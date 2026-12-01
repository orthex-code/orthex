/**
 * Boot intro "SIGNAL GENESIS" - 5200 ms software-rasterised ASCII torus/knot + orbit rings (algorithm and timings
 * identical to the original). Phases by r = elapsed/5200: <.28, <.65, <.84, else. Logo clearance r .66-.765, logo
 * fade-in .765-.9 (composited by the shader via uIntro), field fade after .85. Skip = 280 ms fade.
 */
import type { CharGrid } from "./char-grid";
import { DENSITY_RAMP } from "./config";
import type { IntroPresentation } from "./renderer";

function introDensityChar(v: number, x: number, y: number, p: IntroPresentation) {
  const d = Math.hypot(x + 0.5 - p.x - 5, (y + 0.5 - p.y - 3.5) * 1.5);
  const r = Math.max(0, Math.min(1, (d - 7.2) / 7.2));
  const a = 1 - p.clearance * (1 - r * r * (3 - 2 * r));
  return DENSITY_RAMP[Math.floor(Math.max(0, Math.min(1, v)) * a * (DENSITY_RAMP.length - 1))];
}

export const INTRO_TITLE = "N I X I E / SIGNAL GENESIS";
const CAPTIONS = [
  "EXCITING THE PHASE FIELD",
  "FOLDING THE CHARACTER LATTICE",
  "RESOLVING A COHERENT SIGNAL",
  "OPENING THE INTERFACE",
];

export class IntroSequence {
  duration = 5200;
  started: number | null = null;
  skipAt: number | null = null;
  phase = 0;
  presentation: IntroPresentation = { x: 0, y: 0, clearance: 0, opacity: 0 };

  reset() {
    this.started = null;
    this.skipAt = null;
    this.phase = 0;
    this.presentation = { x: 0, y: 0, clearance: 0, opacity: 0 };
  }

  skip(now: number) {
    if (this.skipAt === null) this.skipAt = now;
  }

  elapsed(now: number) {
    if (this.started === null) this.started = now;
    return Math.max(0, now - this.started);
  }

  remaining(now: number) {
    return this.skipAt === null ? this.duration - this.elapsed(now) : Math.max(0, 280 - (now - this.skipAt));
  }

  /** Draws one frame; returns the gain multiplier (skip fade). */
  draw(t: CharGrid, now: number) {
    const n = this.elapsed(now);
    const s = n * 0.001;
    const r = Math.min(1, n / this.duration);
    this.phase = r < 0.28 ? 0 : r < 0.65 ? 1 : r < 0.84 ? 2 : 3;
    const a = t.cols;
    const o = t.rows;
    const l = (a - 1) / 2;
    const c = o * 0.47;
    const ss = (p0: number, p1: number) => {
      const w = Math.max(0, Math.min(1, (r - p0) / (p1 - p0)));
      return w * w * (3 - 2 * w);
    };
    this.presentation = {
      x: Math.floor(l) - 5,
      y: Math.floor(c) - 3,
      clearance: ss(0.66, 0.765),
      opacity: ss(0.765, 0.9),
    };
    const depth = new Float32Array(a * o).fill(-Infinity);
    const value = new Float32Array(a * o);
    const p = (Math.sin(s * 0.92 - 1.2) + 1) * 0.5;
    const g = s * 0.39;
    const E = s * 0.31;
    const m = Math.cos(g);
    const f = Math.sin(g);
    const S = Math.cos(E);
    const x = Math.sin(E);
    const V = r > 0.74 ? 1 - Math.min(1, (r - 0.74) / 0.22) : 1;
    const C = Math.min(a * 0.28, o * 0.45) * (0.48 + Math.min(1, s * 0.9) * 0.52) * (0.35 + V * 0.65);
    const plot = (P: number, L: number, W: number, B: number) => {
      const $ = L * m - W * f;
      const G = L * f + W * m;
      const ot = P * S + G * x;
      const ht = G * S - P * x;
      const pt = 6.9 / (6.9 - ht);
      const wt = Math.round(l + ot * C * 0.65 * pt);
      const kt = Math.round(c - $ * C * 0.4 * pt);
      if (wt < 2 || wt >= a - 2 || kt < 7 || kt >= o - 8) return;
      const Y = kt * a + wt;
      if (ht > depth[Y]) {
        depth[Y] = ht;
        value[Y] = Math.min(1, B * (0.56 + pt * 0.35));
      }
    };
    for (let P = 0; P < 210; P++) {
      const L = (P / 210) * Math.PI * 2;
      const W = Math.cos(L);
      const B = Math.sin(L);
      const $ = 1.5 + 0.52 * Math.cos(L * 3 + s * 0.24);
      const G = $ * Math.cos(L * 2);
      const ot = $ * Math.sin(L * 2);
      const ht = 0.78 * Math.sin(L * 3);
      for (let pt = 0; pt < 15; pt++) {
        const wt = (pt / 15) * Math.PI * 2 + s * 0.23;
        const kt = 0.26 + 0.15 * p;
        const Y = (1.65 + kt * Math.cos(wt)) * W;
        const it = (1.65 + kt * Math.cos(wt)) * B;
        plot(
          Y * (1 - p) + (G + kt * Math.cos(wt) * W) * p,
          it * (1 - p) + (ot + kt * Math.cos(wt) * B) * p,
          kt * Math.sin(wt) + ht * p,
          0.27 + (0.65 * (Math.cos(wt - 0.65) + 1)) / 2,
        );
      }
    }
    for (let P = 0; P < 3; P++)
      for (let L = 0; L < 160; L++) {
        const W = (L / 160) * Math.PI * 2 + s * (P % 2 ? -0.3 : 0.3);
        const B = 2.35 + P * 0.13;
        plot(
          Math.cos(W) * B,
          Math.sin(W) * B * Math.cos(P * 0.86 + s * 0.12),
          Math.sin(W) * B * Math.sin(P * 0.86 + s * 0.12),
          0.2 + P * 0.06,
        );
      }
    for (let P = 0; P < value.length; P++)
      if (value[P] > 0.015) {
        const L = value[P] * (r > 0.85 ? Math.max(0, (1 - r) / 0.15) : 1);
        const W = P % a;
        const B = Math.floor(P / a);
        const ch = introDensityChar(L, W, B, this.presentation);
        if (ch !== " ") t.put(W, B, ch, L > 0.72 ? 3 : L > 0.38 ? 1 : 2);
      }
    t.text(Math.floor((a - INTRO_TITLE.length) / 2), 3, INTRO_TITLE, 1);
    t.text(3, 5, `PHASE 0${this.phase + 1} / ${a}x${o}`, 2);
    if (a > 50) t.text(a - 24, 5, "MONOCHROME / LIVE FIELD", 2);
    const caption = CAPTIONS[this.phase];
    t.text(Math.floor((a - caption.length) / 2), o - 7, caption, 1);
    const y = Math.min(36, a - 10);
    const w = Math.floor(y * r);
    t.text(Math.floor((a - y - 2) / 2), o - 5, "[" + "=".repeat(w) + ".".repeat(y - w) + "]", 2);
    const skip = "[ ENTER / ESC ] SKIP SEQUENCE";
    t.text(Math.floor((a - skip.length) / 2), o - 3, skip, 2);
    return this.skipAt === null ? 1 : Math.max(0, 1 - (now - this.skipAt) / 280);
  }
}
