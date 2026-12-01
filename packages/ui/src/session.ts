/**
 * Transcript: the session as screen lines. Pure (no DOM, no engine): agent events in, wrapped lines out.
 * Levels: 0 agent text, 1 emphasis (YOU, errors), 2 tool steps, 3 turn markers. The session screen maps them
 * to the CRT's grey levels.
 * Glyphs come from the CRT set: "▶", "✓", "—" and "−" exist; "✗" does not, so a failed step shows "×".
 */
import type { AgentEvent } from "@orthex/core";
import { wrapText } from "./engine/text-effects";

export type TranscriptLevel = 0 | 1 | 2 | 3;

export interface TranscriptLine {
  text: string;
  level: TranscriptLevel;
}

export const STEP_LIMIT = 50;

export const TRANSCRIPT_MARKS = {
  start: "▶",
  ok: "✓",
  failed: "×",
  max_steps: `— step limit reached (${STEP_LIMIT}) —`,
  interrupted: "— interrupted —",
  locked: "— locked: log in with $ORTHEX —",
} as const;

interface Item {
  kind: "user" | "text" | "line" | "gap";
  text: string;
  level: TranscriptLevel;
  /** Prefix of the first line; wrapped lines are indented by its width. */
  lead?: string;
}

/** Tabs become spaces and carriage returns go: the grid draws neither. */
const clean = (s: string) => s.replace(/\r/g, "").replace(/\t/g, "  ");

export class Transcript {
  /** Index of the first visible line (0 = top). Kept at the bottom while `follow` is on. */
  offset = 0;
  /** Stick to the newest line; off after scrolling up, on again once scrolled back to the bottom. */
  follow = true;
  private items: Item[] = [];
  /** Wrapped lines per width (the screen and the screen-reader copy wrap at different widths). */
  private cache = new Map<number, TranscriptLine[]>();

  get empty(): boolean {
    return this.items.length === 0;
  }

  apply(e: AgentEvent): void {
    switch (e.type) {
      case "user":
        if (this.items.length) this.push({ kind: "gap", text: "", level: 0 });
        this.push({ kind: "user", text: clean(e.text), level: 1, lead: "YOU > " });
        return;
      case "text": {
        const last = this.items.at(-1);
        if (last?.kind === "text") {
          last.text += clean(e.delta);
          this.cache.clear();
        } else this.push({ kind: "text", text: clean(e.delta), level: 0 });
        return;
      }
      case "tool_start":
        this.push({ kind: "line", text: clean(e.summary), level: 2, lead: `${TRANSCRIPT_MARKS.start} ` });
        return;
      case "tool_end":
        this.push({
          kind: "line",
          text: clean(e.summary),
          level: 2,
          lead: `  ${e.ok ? TRANSCRIPT_MARKS.ok : TRANSCRIPT_MARKS.failed} `,
        });
        return;
      case "error":
        this.push({ kind: "line", text: clean(e.message), level: 1, lead: "! " });
        return;
      case "done":
        if (e.reason === "max_steps" || e.reason === "interrupted" || e.reason === "locked")
          this.push({ kind: "line", text: TRANSCRIPT_MARKS[e.reason], level: 3 });
        return;
      // Permission questions are dialogs; the tool step that follows records the outcome.
      case "permission":
      case "permission_resolved":
        return;
      // Wallet login is a dialog and the status line, not part of the session.
      case "login":
        return;
    }
  }

  lines(width: number): TranscriptLine[] {
    const cached = this.cache.get(width);
    if (cached) return cached;
    const out: TranscriptLine[] = [];
    for (const item of this.items) {
      if (item.kind === "gap") {
        out.push({ text: "", level: item.level });
        continue;
      }
      let text = item.text;
      // A paragraph's leading and trailing blank lines carry nothing on screen.
      if (item.kind === "text") text = text.replace(/^\s*\n/, "").replace(/\n\s*$/, "");
      if (item.kind === "text" && !text.trim()) continue;
      const lead = item.lead ?? "";
      const indent = " ".repeat(lead.length);
      wrapText(text, Math.max(1, width - lead.length)).forEach((line, i) =>
        out.push({ text: (i === 0 ? lead : indent) + line, level: item.level }),
      );
    }
    this.cache.set(width, out);
    return out;
  }

  scroll(delta: number): void {
    this.offset = Math.max(0, this.offset + delta);
    this.follow = false;
  }

  /** The `height` lines to show, with how many are hidden above and below. Clamps the offset. */
  view(width: number, height: number): { lines: TranscriptLine[]; above: number; below: number } {
    const all = this.lines(width);
    const max = Math.max(0, all.length - height);
    if (this.follow || this.offset >= max) {
      this.offset = max;
      this.follow = true;
    }
    const lines = all.slice(this.offset, this.offset + height);
    return { lines, above: this.offset, below: all.length - this.offset - lines.length };
  }

  clear(): void {
    this.items = [];
    this.cache.clear();
    this.offset = 0;
    this.follow = true;
  }

  private push(item: Item) {
    this.items.push(item);
    this.cache.clear();
  }
}
