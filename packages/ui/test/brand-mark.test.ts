import { describe, expect, it } from "vitest";
import { ORTHEX_MARK_PATH } from "../src/engine/brand-mark";

// The pixel mark as it lands on the 10 x 14 half-row grid (frame 0, before the spin).
const EXPECTED = [
  "..##..##..",
  ".###..###.",
  "#.##..##.#",
  "##.####.##",
  "###....###",
  "..#....#..",
  "...#..#...",
  "...#..#...",
  "..#....#..",
  "###....###",
  "##.####.##",
  "#.##..##.#",
  ".###..###.",
  "..##..##..",
];

describe("ORTHEX_MARK_PATH", () => {
  it("is whole cells of the wheel", () => {
    const rects = [...ORTHEX_MARK_PATH.matchAll(/M([\d.]+) ([\d.]+)H([\d.]+)V([\d.]+)H[\d.]+Z/g)].map((m) =>
      m.slice(1).map(Number),
    );
    expect(rects.length).toBe(34);
    const grid = Array.from({ length: 14 }, () => Array(10).fill("."));
    for (const [x0, y0, x1, y1] of rects)
      for (let y = Math.round((y0 * 14) / 18); y < Math.round((y1 * 14) / 18); y++)
        for (let x = Math.round(x0 / 1.8); x < Math.round(x1 / 1.8); x++) {
          expect(grid[y][x], `cell ${x},${y} drawn twice`).toBe(".");
          grid[y][x] = "#";
        }
    expect(grid.map((r) => r.join(""))).toEqual(EXPECTED);
  });
});
