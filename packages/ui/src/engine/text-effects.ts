/** wrapText (greedy, hard breaks), decode (430 ms scramble reveal, re-rolled every 65 ms), leaderLine. */
import type { CharGrid } from "./char-grid";
import type { Engine } from "./engine";

export function wrapText(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of String(text).split("\n")) {
    if (!para) {
      out.push("");
      continue;
    }
    let line = "";
    for (let word of para.split(" ")) {
      if (line.length + word.length + (line ? 1 : 0) > width) {
        if (line) out.push(line);
        line = "";
      }
      while (word.length > width) {
        out.push(word.slice(0, width));
        word = word.slice(width);
      }
      line += (line ? " " : "") + word;
    }
    if (line) out.push(line);
  }
  return out;
}

export function leaderLine(grid: CharGrid, x: number, y: number, label: string, value: string, width: number) {
  grid.text(x, y, (`${label} ${value}` + ".".repeat(width)).slice(0, width), 1);
}

const SCRAMBLE = " .:░01";

export function decode(E: Engine, text: string, start = E.state.pageStart): string {
  if (E.reduced) return text;
  const now = E.state.now;
  const shown = Math.floor(text.length * Math.max(0, Math.min(1, (now - start) / 430)));
  return [...text]
    .map((ch, i) => (i < shown || ch === " " ? ch : SCRAMBLE[(i * 7 + Math.floor(now / 65)) % SCRAMBLE.length]))
    .join("");
}
