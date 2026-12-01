/**
 * Home screen layout - exact cell coordinates of the original (desktop 84x46, mobile 40x56).
 * Header row 2, logo (3,4) 10x7, inverse banner x=17 (mobile 14) rows 4..8, USP heading y=11, field y=12,
 * projection y=13, world rect y=14.., right menu x=60 rows 14..35, rule y=36 (mobile 40), suggestions y=37..39
 * (mobile 42..44), command line y=42 (mobile 47), status y=44 (mobile 49..50), mobile footer y=53.
 * Additions: home status rows
 * PROJECT/MODEL/ACCESS/MODE at x=3, y=32..35 under the 3D field (mobile y=30..33, above the menu); once the
 * transcript has lines, the session screen takes rows 13..31 (mobile 13..29) in place of the projection line.
 */
import type { CharGrid } from "./char-grid";
import { BRAND, HOLDER_ACCESS, STATUS_LABEL_WIDTH, VIEWS, VIEW_IDS, homeStatus } from "./content";
import { activeColor, openColorPicker, openStory, setView } from "./actions";
import { runCommand } from "./commands";
import { openDialog } from "./dialogs";
import type { Engine } from "./engine";
import { decode, leaderLine, wrapText } from "./text-effects";
import { barButton, drawBrandMark, linkButton, textButton } from "./widgets";
import { commandLineText } from "../screens/agent-dialogs";
import { drawSession, sessionRect, sessionShown } from "../screens/session-screen";

export function drawHeader(E: Engine, g: CharGrid) {
  const s = E.state;
  const mobile = s.mobile;
  const cols = g.cols;
  const view = VIEWS[s.view];
  g.text(3, 2, (E.reduced || Math.floor(s.now / 1000) % 2 ? "↗" : "→") + BRAND.header, 1);
  if (!mobile) linkButton(E, g, "source", cols - 18, 2, 14, BRAND.homeLabel, "home", true);
  drawBrandMark(E, g, 3, 4);
  const x = mobile ? 14 : 17;
  const w = cols - x - 4;
  g.fill(x, 4, w, 5, " ", 5, 4);
  (mobile ? BRAND.bannerMobile : BRAND.bannerDesktop).forEach((line, i) =>
    g.text(x + 1, 4 + i, line, i === 0 ? 3 : 5, 4, w - 2),
  );
  if (!mobile) g.text(cols - 5 - view.name.length, 4, decode(E, view.name), 3, 4, view.name.length);
  leaderLine(g, 3, 11, "VIEW:", decode(E, view.name), cols - 7);
  if (mobile) g.text(3, 12, decode(E, view.shortField), 2, 0, 34);
  else {
    g.text(3, 12, decode(E, view.field), 2, 0, 54);
    g.text(60, 12, BRAND.modesLabel, 2);
  }
}

export function drawBody(E: Engine, g: CharGrid) {
  const s = E.state;
  const view = VIEWS[s.view];
  const [m1, m2, m3] = VIEW_IDS;
  // A session in progress takes the projection line and the 3D field's cells (the field dims behind it).
  const session = sessionShown(E);
  if (session) drawSession(E, g, sessionRect(E));
  if (s.mobile) {
    if (!session) g.text(3, 13, `[ ${view.number} / ${view.mobileProjection} ]`, 2, 0, 34);
    drawStatus(E, g, 30, 34);
    barButton(E, g, m1, 3, 34, 16, VIEWS[m1].mobileMenu, () => setView(E, m1), s.view === m1);
    barButton(E, g, m2, 22, 34, 15, VIEWS[m2].mobileMenu, () => setView(E, m2), s.view === m2);
    barButton(E, g, m3, 3, 36, 16, VIEWS[m3].mobileMenu, () => setView(E, m3), s.view === m3);
    barButton(E, g, "free", 22, 36, 15, "4 ACCESS", () => openDialog(E, "free", HOLDER_ACCESS));
    barButton(E, g, "config", 3, 38, 16, "5 DISPLAY", () => openDialog(E, "config"));
    textButton(E, g, "story", 22, 38, 15, "STORY [U] ↵", () => openStory(E));
    textButton(E, g, "color", 3, 39, 18, `COLOR: ${activeColor(E).toUpperCase()} [C]`, () => openColorPicker(E));
  } else {
    if (!session) g.text(3, 13, `[ ${view.number} / ${view.projection} ]`, 2);
    g.text(60, 14, BRAND.whyLabel, 1);
    g.rule(60, 15, 20, 2, ".");
    VIEW_IDS.forEach((id, i) =>
      barButton(E, g, id, 60, 17 + i * 2, 20, VIEWS[id].menu, () => setView(E, id), s.view === id),
    );
    barButton(E, g, "free", 60, 23, 20, "4 HOLDER ACCESS", () => openDialog(E, "free", HOLDER_ACCESS));
    barButton(E, g, "config", 60, 25, 20, "5 DISPLAY CONFIG.", () => openDialog(E, "config"));
    g.text(60, 27, "KEYBOARD READY", 2);
    g.text(60, 28, "↑↓←→ SELECT / ↵ OPEN", 2);
    textButton(E, g, "story", 60, 30, 20, "ABOUT THIS VIEW [U]", () => openStory(E));
    textButton(E, g, "help", 60, 31, 20, "ALL SHORTCUTS [?] ↵", () => openDialog(E, "help"));
    textButton(E, g, "color", 60, 33, 20, `COLOR: ${activeColor(E).toUpperCase()} [C]`, () => openColorPicker(E));
    drawStatus(E, g, 32, 54);
  }
  if (s.scanning && !session) {
    const r = E.term.rect;
    const p = s.scanProgress;
    const filled = Math.round((r.w - 10) * p);
    g.fill(r.x, r.y + r.h - 3, r.w, 3, " ", 1, 0);
    g.text(r.x + 1, r.y + r.h - 3, "VISUAL FIELD SWEEP", 3);
    g.text(
      r.x + 1,
      r.y + r.h - 1,
      "[" +
        "█".repeat(filled) +
        "░".repeat(r.w - 10 - filled) +
        "] " +
        String(Math.floor(p * 100)).padStart(2, "0") +
        "%",
      1,
    );
  }
}

/** PROJECT / MODEL / ACCESS / MODE rows from the client's state: labels dim, values bright. */
function drawStatus(E: Engine, g: CharGrid, y: number, width: number) {
  homeStatus(E.client.state(), width).forEach(([label, value], i) => {
    g.text(3, y + i, label, 2);
    g.text(3 + STATUS_LABEL_WIDTH, y + i, value, 1, 0, width - STATUS_LABEL_WIDTH);
  });
}

export function focusCommand(E: Engine) {
  E.dom.input.focus({ preventScroll: true });
  E.state.commandFocused = true;
  E.state.focus = "command";
  E.state.hoverStart = performance.now();
}

export function drawFooter(E: Engine, g: CharGrid) {
  const s = E.state;
  const mobile = s.mobile;
  const cols = g.cols;
  const ruleY = mobile ? 40 : 36;
  const suggestY = mobile ? 42 : 37;
  const ctaX = mobile ? 22 : cols - 19;
  const ctaW = 15;
  const suggestions = mobile ? BRAND.suggestionsMobile : BRAND.suggestionsDesktop;
  g.rule(3, ruleY, cols - 7, 2);
  const ctas: [string, string, (() => void) | string][] = [
    ["examples", "EXAMPLES [E]", () => openDialog(E, "list")],
    ["overview", "OVERVIEW [A]", () => openDialog(E, "overview")],
    ["start", BRAND.ctaStart, "start"],
  ];
  ctas.forEach(([id, label, action], i) => {
    const text = suggestions[i].slice(0, ctaX - 5);
    g.text(3, suggestY + i, text, 2);
    g.text(4 + text.length, suggestY + i, ".".repeat(Math.max(0, ctaX - text.length - 5)), 7);
    if (typeof action === "string") linkButton(E, g, id, ctaX, suggestY + i, ctaW, label, action);
    else barButton(E, g, id, ctaX, suggestY + i, ctaW, label, action, true);
  });

  const cmdY = mobile ? 47 : 42;
  const fieldX = mobile ? 5 : 11;
  const fieldW = mobile ? 22 : cols - fieldX - 19;
  g.text(3, cmdY, mobile ? "> " : "YOU > ", 1);
  const typed = commandLineText(E);
  const offset = Math.max(0, typed.length - fieldW + 1);
  g.text(fieldX, cmdY, (typed.slice(offset) + "\xB7".repeat(fieldW)).slice(0, fieldW), s.commandFocused ? 3 : 2);
  E.regions.push({
    id: "command",
    x: fieldX,
    y: cmdY,
    w: fieldW,
    h: 1,
    label: "Ask the agent or enter a command. Type /HELP for commands.",
    callback: () => focusCommand(E),
  });
  if (E.reduced || Math.floor(s.now / 650) % 2 === 0)
    g.put(fieldX + Math.min(typed.length, fieldW - 1), cmdY, "█", s.commandFocused ? 3 : 2);
  barButton(
    E,
    g,
    "send",
    mobile ? 29 : cols - 17,
    cmdY,
    mobile ? 8 : 13,
    "SEND ↵",
    () => {
      if (E.dom.input.value.trim()) runCommand(E, E.dom.input.value);
      else focusCommand(E);
    },
    true,
  );
  // Mobile: the idle status has a one-row variant.
  const log = mobile && s.log === BRAND.defaultLog ? BRAND.defaultLogMobile : s.log;
  const lines = wrapText(log, mobile ? 32 : cols - 11);
  const statusY = mobile ? 49 : 44;
  const typedChars = E.reduced ? Infinity : Math.floor((s.now - s.logAt) / 12);
  let used = 0;
  for (let i = 0; i < Math.min(mobile ? 2 : 1, lines.length); i++) {
    g.text(3, statusY + i, (i === 0 ? "↳ " : "  ") + lines[i].slice(0, Math.max(0, typedChars - used)), 2, 0, cols - 6);
    used += lines[i].length;
  }
  if (mobile) g.text(3, 53, `${BRAND.mobileFooter} / ${s.sound ? "AUDIO ON" : "? FOR HELP"}`, 2);
}
