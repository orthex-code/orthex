/**
 * Animated 10x7-cell pixel brand mark (top-left, also composited into the intro centre).
 * Same rasteriser as the original: 80 pre-rendered frames of an 18x18 SVG path drawn into a 40x56 canvas
 * (4x supersample of 10 cols x 14 half-rows), Y-spin by cos() scaling with smootherstep easing in r .44-.84 of an
 * 8 s cycle, half-block pairing, diagonal highlight sweep every 3.4 s.
 *
 * Orthex mark: the wheel (four pieces split by an X, a V notch cut into each), pixel version of app/icon.svg.
 * Whole cells on the 18 grid (10 cols x 14 half-rows, a cell is 1.8 x 18/14), one rectangle per run of lit cells
 * in a row. Rectangles never overlap, so the even-odd fill never cuts holes.
 */
import type { CharGrid } from "./char-grid";

export const ORTHEX_MARK_PATH =
  // the wheel: four pieces split by an X, a V notch in each, one rectangle per run of lit cells
  "M3.6 0H7.2V1.2857H3.6Z" +
  "M10.8 0H14.4V1.2857H10.8Z" +
  "M1.8 1.2857H7.2V2.5714H1.8Z" +
  "M10.8 1.2857H16.2V2.5714H10.8Z" +
  "M0 2.5714H1.8V3.8571H0Z" +
  "M3.6 2.5714H7.2V3.8571H3.6Z" +
  "M10.8 2.5714H14.4V3.8571H10.8Z" +
  "M16.2 2.5714H18V3.8571H16.2Z" +
  "M0 3.8571H3.6V5.1429H0Z" +
  "M5.4 3.8571H12.6V5.1429H5.4Z" +
  "M14.4 3.8571H18V5.1429H14.4Z" +
  "M0 5.1429H5.4V6.4286H0Z" +
  "M12.6 5.1429H18V6.4286H12.6Z" +
  "M3.6 6.4286H5.4V7.7143H3.6Z" +
  "M12.6 6.4286H14.4V7.7143H12.6Z" +
  "M5.4 7.7143H7.2V9H5.4Z" +
  "M10.8 7.7143H12.6V9H10.8Z" +
  "M5.4 9H7.2V10.2857H5.4Z" +
  "M10.8 9H12.6V10.2857H10.8Z" +
  "M3.6 10.2857H5.4V11.5714H3.6Z" +
  "M12.6 10.2857H14.4V11.5714H12.6Z" +
  "M0 11.5714H5.4V12.8571H0Z" +
  "M12.6 11.5714H18V12.8571H12.6Z" +
  "M0 12.8571H3.6V14.1429H0Z" +
  "M5.4 12.8571H12.6V14.1429H5.4Z" +
  "M14.4 12.8571H18V14.1429H14.4Z" +
  "M0 14.1429H1.8V15.4286H0Z" +
  "M3.6 14.1429H7.2V15.4286H3.6Z" +
  "M10.8 14.1429H14.4V15.4286H10.8Z" +
  "M16.2 14.1429H18V15.4286H16.2Z" +
  "M1.8 15.4286H7.2V16.7143H1.8Z" +
  "M10.8 15.4286H16.2V16.7143H10.8Z" +
  "M3.6 16.7143H7.2V18H3.6Z" +
  "M10.8 16.7143H14.4V18H10.8Z";

export class BrandMark {
  frames: string[][] = [];
  frame = 0;

  constructor(path = ORTHEX_MARK_PATH) {
    const cols = 10;
    const halfRows = 14;
    const ss = 4;
    const canvas = document.createElement("canvas");
    canvas.width = cols * ss;
    canvas.height = halfRows * ss;
    const g = canvas.getContext("2d", { willReadFrequently: true })!;
    const shape = new Path2D(path);
    for (let f = 0; f < 80; f++) {
      const r = f / 80;
      const c = Math.max(0, Math.min(1, (r - 0.44) / 0.4));
      const eased = c * c * c * (c * (c * 6 - 15) + 10);
      const cos = Math.cos(eased * Math.PI * 2);
      const sx = Math.sign(cos) * Math.max(0.14, Math.abs(cos));
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.save();
      g.translate(canvas.width / 2, canvas.height / 2);
      g.scale((canvas.width / 18) * 0.94 * sx, (canvas.height / 18) * 0.96);
      g.rotate(Math.sin(r * Math.PI * 2) * 0.035);
      g.translate(-9, -9);
      g.fillStyle = "#fff";
      g.fill(shape, "evenodd");
      g.restore();
      const data = g.getImageData(0, 0, canvas.width, canvas.height).data;
      const bits = new Uint8Array(cols * halfRows);
      for (let y = 0; y < halfRows; y++)
        for (let x = 0; x < cols; x++) {
          let sum = 0;
          for (let j = 0; j < ss; j++)
            for (let i = 0; i < ss; i++) sum += data[((y * ss + j) * canvas.width + x * ss + i) * 4 + 3];
          bits[y * cols + x] = sum / (ss * ss * 255) > 0.38 ? 1 : 0;
        }
      const cells: string[] = [];
      for (let y = 0; y < halfRows; y += 2)
        for (let x = 0; x < cols; x++) {
          const top = bits[y * cols + x];
          const bottom = bits[(y + 1) * cols + x];
          cells.push(top ? (bottom ? "█" : "▀") : bottom ? "▄" : " ");
        }
      this.frames.push(cells);
    }
  }

  draw(grid: CharGrid, x: number, y: number, seconds: number, reduced = false) {
    seconds = Math.max(0, seconds);
    this.frame = reduced ? 0 : Math.min(this.frames.length - 1, Math.floor(((seconds % 8) / 8) * this.frames.length));
    const cells = this.frames[this.frame];
    const band = reduced ? -20 : ((seconds % 3.4) / 3.4) * 13 - 3;
    cells.forEach((ch, i) => {
      const row = Math.floor(i / 10);
      const col = i % 10;
      const lit = Math.abs(col * 0.36 + row - band) < 0.9;
      grid.put(x + col, y + row, ch, lit ? 3 : 1);
    });
  }
}
