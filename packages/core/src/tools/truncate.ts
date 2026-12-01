/** Tool output limit, shared by the Node tools and the browser's memory tools (no Node imports here). */
export const MAX_OUTPUT = 30000;
export const HEAD_CHARS = 8000;
export const TAIL_CHARS = 20000;

export const omittedNote = (n: number): string => `\n[… ${n} characters omitted …]\n`;

/** Output up to MAX_OUTPUT is kept whole; longer output keeps HEAD_CHARS of head and TAIL_CHARS of tail. */
export function truncate(s: string): string {
  if (s.length <= MAX_OUTPUT) return s;
  return s.slice(0, HEAD_CHARS) + omittedNote(s.length - HEAD_CHARS - TAIL_CHARS) + s.slice(-TAIL_CHARS);
}
