/**
 * Session screen: the transcript in place of the view's projection line and over the 3D field (desktop x=3,
 * rows 13..31, 54 wide; mobile rows 13..29, 34 wide). Row 13 is the session header; the field stays behind as
 * a dimmed backdrop (SESSION_FIELD_DIM). Draws with g.text only (narrow interface, spec §7).
 */
import type { CharGrid } from "../engine/char-grid";
import { AGENT_COPY, sessionLabel } from "../engine/content";
import type { Engine } from "../engine/engine";
import type { TranscriptLevel } from "../session";

export interface CellRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Transcript level -> CRT grey level: text normal, emphasis brightest, tool steps dim, markers faint. */
export const GRID_LEVEL: Record<TranscriptLevel, number> = { 0: 1, 1: 3, 2: 2, 3: 7 };

/** 3D field brightness behind the transcript, so the text stays readable while the field keeps moving. */
export const SESSION_FIELD_DIM = 0.16;

export function sessionShown(E: Engine): boolean {
  return !E.transcript.empty;
}

/** Header row plus transcript rows. */
export function sessionRect(E: Engine): CellRect {
  return E.state.mobile ? { x: 3, y: 13, w: 34, h: 17 } : { x: 3, y: 13, w: 54, h: 19 };
}

export function drawSession(E: Engine, g: CharGrid, rect: CellRect) {
  const state = E.client.state();
  const busy = !!state?.busy;
  const label = sessionLabel(state, rect.w);
  g.text(rect.x, rect.y, label, busy ? 3 : 2, 0, rect.w);
  const view = E.transcript.view(rect.w, rect.h - 1);
  if (view.above || view.below) {
    const hint = `${view.above ? "↑" : " "}${view.below ? "↓" : " "} ${AGENT_COPY.scrollHint}`;
    if (label.length + 1 + hint.length <= rect.w) g.text(rect.x + rect.w - hint.length, rect.y, hint, view.below ? 3 : 2);
  }
  view.lines.forEach((line, i) => g.text(rect.x, rect.y + 1 + i, line.text, GRID_LEVEL[line.level], 0, rect.w));
}

/** PgUp / PgDn (dir -1 / 1) by a screen less two lines; the wheel scrolls by `lines`. */
export function scrollSession(E: Engine, dir: number, lines?: number) {
  E.transcript.scroll(dir * (lines ?? Math.max(1, sessionRect(E).h - 3)));
}
