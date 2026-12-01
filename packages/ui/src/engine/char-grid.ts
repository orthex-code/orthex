/**
 * CharGrid: cols x rows Uint32 cell buffer.
 * Cell = glyphIndex (10 bits) | level << 10 (4 bits) | bg << 14 (4 bits).
 * One glyph atlas per grey level; box/block/shade glyphs are painted with fillRect.
 * flush() diff-paints changed cells into a 2D canvas used as a three.js CanvasTexture.
 */
import { CanvasTexture, LinearFilter } from "three";
import { CELL_H, CELL_W, DENSITY_RAMP, GLYPH_FONT, LEVEL_COLORS } from "./config";

const EXTRA_GLYPHS =
  "─│┌┐└┘├┤┬┴┼\xB7•░▒▓█▌▐▀▄■□▂▃▅▆▇▲▼◀▶◆◇↗↘↙↖↔↕↑↓←→↳↵↺⌕⌖⟳\xB0∞\xD7✓−—–‘’“”\xA9\xAE";

export const GLYPHS: string[] = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).concat([
  ...EXTRA_GLYPHS,
]);
export const GLYPH_INDEX = new Map<string, number>(GLYPHS.map((g, i) => [g, i]));

export class CharGrid {
  cols: number;
  rows: number;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  current: Uint32Array;
  previous: Uint32Array;
  atlases: HTMLCanvasElement[];
  texture: CanvasTexture;

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.canvas = document.createElement("canvas");
    this.canvas.width = cols * CELL_W;
    this.canvas.height = rows * CELL_H;
    this.ctx = this.canvas.getContext("2d", { alpha: false })!;
    this.current = new Uint32Array(cols * rows);
    this.previous = new Uint32Array(cols * rows).fill(4294967295);
    this.atlases = LEVEL_COLORS.map((c) => this.atlas(c));
    this.texture = new CanvasTexture(this.canvas);
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = false;
    this.clear();
  }

  atlas(color: string): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = GLYPHS.length * CELL_W;
    c.height = CELL_H;
    const g = c.getContext("2d")!;
    g.fillStyle = color;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = GLYPH_FONT;
    GLYPHS.forEach((ch, i) => {
      const x = i * CELL_W;
      if (ch === "█") g.fillRect(x, 0, CELL_W, CELL_H);
      else if (ch === "▀") g.fillRect(x, 0, CELL_W, CELL_H / 2);
      else if (ch === "▄") g.fillRect(x, CELL_H / 2, CELL_W, CELL_H / 2);
      else if (ch === "▌") g.fillRect(x, 0, CELL_W / 2, CELL_H);
      else if (ch === "▐") g.fillRect(x + CELL_W / 2, 0, CELL_W / 2, CELL_H);
      else if (ch === "─") g.fillRect(x, CELL_H * 0.51, CELL_W, 1);
      else if (ch === "│") g.fillRect(x + CELL_W / 2, 0, 1, CELL_H);
      else if ("░▒▓".includes(ch)) {
        const density = ch === "░" ? 1 : ch === "▒" ? 2 : 3;
        for (let y = 0; y < CELL_H; y += 2)
          for (let xx = 0; xx < CELL_W; xx += 2) if ((xx / 2 + y / 2) % 4 < density) g.fillRect(x + xx, y, 1.25, 1.25);
      } else g.fillText(ch, x + CELL_W / 2, CELL_H * 0.48);
    });
    return c;
  }

  clear() {
    this.current.fill(0);
  }

  toLines(): string[] {
    return Array.from({ length: this.rows }, (_, y) =>
      Array.from({ length: this.cols }, (_, x) => GLYPHS[this.current[y * this.cols + x] & 1023] || " ").join(""),
    );
  }

  put(x: number, y: number, ch: string, level = 1, bg = 0) {
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    const index = GLYPH_INDEX.get(ch) ?? GLYPH_INDEX.get("?")!;
    this.current[y * this.cols + x] = index | (level << 10) | (bg << 14);
  }

  text(x: number, y: number, str: string, level = 1, bg = 0, max = Infinity) {
    [...String(str)].slice(0, max).forEach((ch, i) => this.put(x + i, y, ch, level, bg));
  }

  fill(x: number, y: number, w: number, h: number, ch = " ", level = 1, bg = 0) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.put(x + i, y + j, ch, level, bg);
  }

  rule(x: number, y: number, w: number, level = 2, ch = "─") {
    this.fill(x, y, w, 1, ch, level);
  }

  box(x: number, y: number, w: number, h: number, level = 2, bg = 0) {
    this.fill(x, y, w, h, " ", level, bg);
    this.rule(x + 1, y, w - 2, level);
    this.rule(x + 1, y + h - 1, w - 2, level);
    for (let j = 1; j < h - 1; j++) {
      this.put(x, y + j, "│", level, bg);
      this.put(x + w - 1, y + j, "│", level, bg);
    }
    this.put(x, y, "┌", level, bg);
    this.put(x + w - 1, y, "┐", level, bg);
    this.put(x, y + h - 1, "└", level, bg);
    this.put(x + w - 1, y + h - 1, "┘", level, bg);
  }

  /** t < 1 with reveal = the post-intro radial materialise. */
  flush(t = 1, reveal = false): boolean {
    let changed = false;
    const limit = t < 1 ? Math.floor(this.current.length * t) : this.current.length;
    for (let i = 0; i < this.current.length; i++) {
      let cell = i < limit ? this.current[i] : 0;
      if (reveal && t < 1) {
        const cx = i % this.cols;
        const cy = Math.floor(i / this.cols);
        const dx = (cx / this.cols - 0.5) * 2;
        const dy = (cy / this.rows - 0.45) * 1.7;
        const m = Math.hypot(dx, dy) * 0.47 + (cy / this.rows) * 0.12 + (((cx * 17 + cy * 31) % 29) / 29) * 0.13;
        cell = t > m ? this.current[i] : 0;
        if (cell && t - m < 0.075) cell = GLYPH_INDEX.get("▒")! | 2048;
      }
      if (this.previous[i] === cell) continue;
      changed = true;
      this.previous[i] = cell;
      const glyph = cell & 1023;
      const level = (cell >> 10) & 15;
      const bg = (cell >> 14) & 15;
      const px = (i % this.cols) * CELL_W;
      const py = Math.floor(i / this.cols) * CELL_H;
      this.ctx.fillStyle = LEVEL_COLORS[bg] || LEVEL_COLORS[0];
      this.ctx.fillRect(px, py, CELL_W, CELL_H);
      if (glyph !== 0)
        this.ctx.drawImage(this.atlases[level] || this.atlases[1], glyph * CELL_W, 0, CELL_W, CELL_H, px, py, CELL_W, CELL_H);
    }
    if (changed) this.texture.needsUpdate = true;
    return changed;
  }

  dispose() {
    this.texture.dispose();
  }
}

export function createDensityAtlas(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = CELL_W * 16;
  c.height = CELL_H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#fff";
  g.font = "24px Terminal,monospace";
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let i = 0; i < 16; i++) g.fillText(DENSITY_RAMP[i], i * CELL_W + CELL_W / 2, CELL_H * 0.48);
  const tex = new CanvasTexture(c);
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}
