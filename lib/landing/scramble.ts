// Scramble-text core (ported from module 3384).
export const SCRAMBLE_CHARSET = ["+", "x", ".", "˚"] as const;
export const TICK_MS = 38;

/** Characters before `revealed` (counted across all lines) are real; others are random glyphs. */
export function buildFrame(lines: readonly string[], revealed: number): string[] {
  let n = 0;
  return lines.map((line) =>
    Array.from(line)
      .map((ch) => {
        const out =
          ch === " " || n < revealed
            ? ch
            : SCRAMBLE_CHARSET[Math.floor(Math.random() * SCRAMBLE_CHARSET.length)];
        n += 1;
        return out;
      })
      .join(""),
  );
}

export function countChars(lines: readonly string[]): number {
  return lines.reduce((sum, l) => sum + l.length, 0);
}

/** Characters revealed per tick. No duration means one character per tick. */
export function revealStep(total: number, durationMs?: number): number {
  return durationMs ? Math.max(1, Math.ceil(total / Math.max(1, durationMs / TICK_MS))) : 1;
}
