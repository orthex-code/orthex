/**
 * Palettes, grey levels and renderer constants (values copied 1:1 from the original engine).
 * The char grid and composite pass are greyscale; only the CRT pass applies the phosphor colour.
 */

export type Vec3 = [number, number, number];

export interface Palette {
  id: string;
  label: string;
  rgb: Vec3;
  bleed: Vec3;
  haze: Vec3;
}

export const PALETTES: Palette[] = [
  // Orthex terracotta (#d97757 burning towards peach, #c96442 bleed, warm brown haze): the site's own colours.
  { id: "terracotta", label: "TERRACOTTA", rgb: [0.96, 0.42, 0.27], bleed: [0.84, 0.3, 0.16], haze: [0.5, 0.18, 0.09] },
  { id: "purple", label: "PURPLE", rgb: [0.735, 0.58, 1], bleed: [0.85, 0.18, 0.95], haze: [0.1, 0.14, 0.8] },
  { id: "pink", label: "PINK", rgb: [1, 0.57, 0.79], bleed: [1, 0.14, 0.45], haze: [0.42, 0.1, 0.8] },
  { id: "orange", label: "ORANGE", rgb: [1, 0.55, 0.2], bleed: [1, 0.12, 0.11], haze: [0.21, 0.085, 0.7] },
  { id: "blue", label: "BLUE", rgb: [0.43, 0.72, 1], bleed: [0.12, 0.38, 1], haze: [0.34, 0.1, 0.78] },
  { id: "white", label: "WHITE", rgb: [1, 1, 1], bleed: [0.32, 0.42, 0.95], haze: [0.1, 0.16, 0.6] },
  { id: "green", label: "GREEN", rgb: [0.2, 1, 0.2], bleed: [0, 0.5, 0.22], haze: [0, 0.36, 0.6] },
  { id: "amber", label: "AMBER", rgb: [1, 0.69, 0], bleed: [1, 0.36, 0.02], haze: [0.6, 0.07, 0.24] },
  { id: "cyan", label: "CYAN", rgb: [0.33, 1, 1], bleed: [0, 0.38, 0.92], haze: [0.56, 0.1, 0.66] },
];

/** Default phosphor: terracotta, to match the site. ORANGE and the others stay one /color away. */
export const DEFAULT_COLOR = "terracotta";

/** The glass behind the phosphor: Orthex's warm charcoal (#1f1e1d) instead of pure black. */
export const GLASS_BASE: Vec3 = [0.122, 0.118, 0.114];

export const LEVEL_COLORS = ["#000000", "#dedede", "#a8a8a8", "#ffffff", "#c4c4c4", "#000000", "#ededed", "#494949"];

export const CELL_W = 12;
export const CELL_H = 18;
export const GLYPH_FONT = "24px Terminal, monospace";
export const MAX_DPR = 1.6;
export const MAX_CSS_SCALE = 1.72;
export const REVEAL_MS = 1050;
export const DENSITY_RAMP = " .,:;-=+*ox%#@MW";

export interface WorldRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ViewportLayout {
  mobile: boolean;
  cols: number;
  rows: number;
  worldRect: WorldRect;
}

export function layoutForViewport(): ViewportLayout {
  const mobile = window.innerWidth < 700;
  return mobile
    ? { mobile, cols: 40, rows: 56, worldRect: { x: 2, y: 14, w: 36, h: 16 } }
    : { mobile, cols: 84, rows: 46, worldRect: { x: 3, y: 14, w: 54, h: 18 } };
}

export const DISPLAY_DEFAULTS = { gain: 1, lens: 0.11, glow: 0.9, crt: true, mosaic: false } as const;
