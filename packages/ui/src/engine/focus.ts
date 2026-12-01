/** Hit-testing, spatial arrow navigation, Tab order, lens-inverse hitTarget (identical scoring to the original). */
import { previewColor } from "./actions";
import { currentList } from "./dialogs";
import type { Engine, Region } from "./engine";

export function spatialNeighbor(regions: Region[], current: string | null, key: string): string | null {
  if (!regions.length) return null;
  const from = regions.find((r) => r.id === current) || regions[0];
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const dir = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  const cx = from.x + from.w / 2;
  const cy = from.y + from.h / 2;
  const scored = regions
    .filter((r) => r !== from)
    .map((r) => {
      const dx = r.x + r.w / 2 - cx;
      const dy = r.y + r.h / 2 - cy;
      const forward = (horizontal ? dx : dy) * dir;
      const side = Math.abs(horizontal ? dy : dx);
      const aligned = horizontal ? Math.abs(dy) < 0.8 : r.x <= cx && r.x + r.w >= cx;
      return { region: r, forward, side, score: forward + side * (aligned ? 0.14 : 3.8) + (aligned ? 0 : 9) };
    });
  const ahead = scored.filter((c) => c.forward > 0.25).sort((a, b) => a.score - b.score);
  if (ahead.length) return ahead[0].region.id;
  scored.sort((a, b) => (a.side - b.side) * 6 + (a.forward - b.forward));
  return scored[0]?.region.id || from.id;
}

export function tabNeighbor(regions: Region[], current: string | null, back = false): string | null {
  if (!regions.length) return null;
  const i = regions.findIndex((r) => r.id === current);
  return i < 0 ? regions[back ? regions.length - 1 : 0].id : regions[(i + regions.length + (back ? -1 : 1)) % regions.length].id;
}

export function hitTest(E: Engine, p: { x: number; y: number }) {
  return [...E.regions].reverse().find((r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y - 0.2 && p.y < r.y + r.h + 0.2);
}

export function setHover(E: Engine, id: string | null) {
  const s = E.state;
  if (s.hover === id) return;
  s.hover = id;
  s.hoverStart = performance.now();
  if (s.dialog === "colors" && id?.startsWith("color-")) {
    s.keyboard = false;
    focusControl(E, id);
    s.hover = id;
  }
}

export function isOverWorld(E: Engine, p: { x: number; y: number }) {
  const r = E.term.rect;
  return E.state.ready && !E.state.dialog && p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
}

export function hitTarget(E: Engine, id: string) {
  const r = E.regions.find((x) => x.id === id);
  if (!r) return null;
  const term = E.term;
  const tx = ((r.x + r.w / 2) / term.grid.cols) * 2 - 1;
  const ty = 1 - ((r.y + 0.5) / term.grid.rows) * 2;
  let x = tx;
  let y = ty;
  for (let i = 0; i < 12; i++) {
    const w = 1 - Math.min((x * x + y * y) * 0.45, 1);
    const fx = x * (1 + y * y * term.curvature) + term.pointer.x * 0.009 * w;
    const fy = y * (1 + x * x * term.curvature * 0.72) + term.pointer.y * 0.009 * w;
    x += (tx - fx) * 0.8;
    y += (ty - fy) * 0.8;
  }
  const b = E.dom.canvas.getBoundingClientRect();
  return { x: b.x + (x * 0.5 + 0.5) * b.width, y: b.y + (1 - (y * 0.5 + 0.5)) * b.height };
}

export function focusControl(E: Engine, id: string | null | undefined) {
  if (!id || !E.regions.find((r) => r.id === id)) return;
  const s = E.state;
  s.focus = id;
  s.pendingFocus = null;
  s.hover = null;
  s.hoverStart = performance.now();
  previewColor(E, id);
  if (id.startsWith("case-") && (s.dialog === "list" || s.dialog === "saved"))
    s.selection = Math.max(
      0,
      currentList(E).findIndex((e) => "case-" + e.id === id),
    );
  E.dom.controls.querySelector<HTMLElement>(`[data-action="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}
