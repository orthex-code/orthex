/**
 * Immediate-mode grid widgets; each registers a hit region.
 * barButton: inverse fill grows left->right over 150 ms (">" prefix for keyboard focus).
 * textButton: plain link (dim, bright on hover, inverse when focused). slider: "[──█──]" rail.
 */
import type { CharGrid } from "./char-grid";
import { BRAND, LINKS } from "./content";
import { escapeDialog, openDialog } from "./dialogs";
import type { Engine, Region } from "./engine";

export function barButton(
  E: Engine,
  g: CharGrid,
  id: string,
  x: number,
  y: number,
  w: number,
  label: string,
  callback: () => void,
  active = false,
): Region {
  const s = E.state;
  const region: Region = { id, x, y, w, h: 1, label, callback };
  E.regions.push(region);
  const lit = s.hover === id || s.focus === id;
  const t = active || E.reduced ? 1 : Math.min(1, (s.now - s.hoverStart) / 150);
  const filled = active || lit ? Math.ceil(w * t) : 0;
  const text = ((s.keyboard && s.focus === id ? ">" : " ") + label).padEnd(w, " ").slice(0, w);
  const chars = [...text];
  for (let i = 0; i < w; i++) {
    const on = i < filled;
    g.put(x + i, y, chars[i] ?? " ", on ? 5 : 1, on ? (lit ? 1 : 4) : 0);
  }
  return region;
}

export function textButton(
  E: Engine,
  g: CharGrid,
  id: string,
  x: number,
  y: number,
  w: number,
  label: string,
  callback: () => void,
): Region {
  const s = E.state;
  const region: Region = { id, x, y, w, h: 1, label, callback };
  E.regions.push(region);
  const focused = s.focus === id;
  if (focused) g.fill(x, y, w, 1, " ", 5, 4);
  g.text(x, y, label, focused ? 5 : s.hover === id ? 3 : 2, focused ? 4 : 0, w);
  return region;
}

export function closeButton(E: Engine, g: CharGrid, x: number, y: number) {
  const s = E.state;
  const lit = s.hover === "close" || s.focus === "close";
  g.fill(x, y, 3, 1, " ", lit ? 5 : 1, lit ? 4 : 0);
  g.put(x + 1, y, "X", lit ? 5 : 3, lit ? 4 : 0);
  E.regions.push({ id: "close", x, y, w: 3, h: 1, label: "Close window. Escape.", callback: () => escapeDialog(E) });
}

export function openLink(E: Engine, key: string) {
  const href = LINKS[key] ?? "#";
  E.state.lastLink = href;
  if (href === "#") {
    E.log("Link not live yet. Placeholder until launch.");
    return;
  }
  window.open(href, "_blank", "noopener,noreferrer");
  E.log(`${key === "home" ? "Orthex home" : key} opens in a new tab.`);
}

export function linkButton(
  E: Engine,
  g: CharGrid,
  id: string,
  x: number,
  y: number,
  w: number,
  label: string,
  key: string,
  plain = false,
) {
  const region = plain
    ? textButton(E, g, id, x, y, w, label, () => openLink(E, key))
    : barButton(E, g, id, x, y, w, label, () => openLink(E, key), true);
  region.href = LINKS[key] && LINKS[key] !== "#" ? LINKS[key] : undefined;
}

export function slider(
  E: Engine,
  g: CharGrid,
  id: string,
  x: number,
  y: number,
  w: number,
  value: number,
  onChange: (v: number) => void,
  label: string,
) {
  const rail = w - 2;
  const pos = Math.max(0, Math.min(rail - 1, Math.round(value * (rail - 1))));
  const focused = E.state.focus === id;
  g.text(x, y, "[" + "─".repeat(rail) + "]", focused ? 5 : 2, focused ? 4 : 0);
  g.put(x + pos + 1, y, "█", focused ? 5 : 3, focused ? 4 : 0);
  E.regions.push({
    id,
    x,
    y,
    w,
    h: 1,
    label,
    range: true,
    value,
    onChange,
    callback: () => onChange(Math.min(1, value + 0.1)),
  });
}

export function drawBrandMark(E: Engine, g: CharGrid, x: number, y: number) {
  E.brandMark.draw(g, x, y, (E.state.now - (E.term?.started || 0)) * 0.001, E.reduced);
  E.regions.push({
    id: "brand",
    x,
    y,
    w: 10,
    h: 7,
    label: `Animated ${BRAND.name} pixel mark. Open product overview.`,
    callback: () => openDialog(E, "overview"),
  });
}
