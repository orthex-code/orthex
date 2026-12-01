/**
 * Dialog system (one modal at a time). Desktop 58 x 30 at y=10, mobile 36 x 39 at y=9, colours 40 x 33 centred.
 * Open: box grows from one row over 230 ms (content after full open), then texts decode/type (detail body: 1 char
 * per 7 ms after 180 ms). Close: shrinks over 180 ms. Background cells y>=10 are dimmed to level 7.
 */
import type { CharGrid } from "./char-grid";
import { PALETTES } from "./config";
import { BRAND, CATEGORIES, EXAMPLES, HELP_NOTE, HELP_ROWS, OVERVIEW, type Example, type Story } from "./content";
import {
  activeColor,
  chooseColor,
  closeColorPicker,
  openColorPicker,
  replayIntro,
  restoreDisplayDefaults,
  toggleRaster,
  toggleRotation,
  toggleSound,
} from "./actions";
import { STORAGE_KEY, type DialogId, type Engine } from "./engine";
import { decode, wrapText } from "./text-effects";
import {
  agentDialogTitle,
  drawAgentDialog,
  escapeAgentDialog,
  isAgentDialog,
  type AgentDialogId,
} from "../screens/agent-dialogs";
import { barButton, closeButton, linkButton, slider, textButton } from "./widgets";

const DETAIL_DIALOGS: DialogId[] = ["message", "overview", "usp", "free", "response"];
export const isDetailDialog = (d: DialogId | null) => !!d && DETAIL_DIALOGS.includes(d);

const TITLES: Record<Exclude<DialogId, AgentDialogId>, string> = {
  config: "DISPLAY CONFIGURATION",
  help: "TERMINAL FIELD GUIDE",
  list: "WHAT CAN YOU ASK?",
  saved: "YOUR SAVED PROMPTS",
  overview: "MEET YOUR CODING AGENT",
  message: "PROMPTS INTO ANSWERS",
  usp: "ORTHEX / ABOUT THIS VIEW",
  free: "HOLDER ACCESS / THE DETAILS",
  colors: "CHOOSE YOUR PHOSPHOR",
  response: "AGENT / RESPONSE",
};

export function currentList(E: Engine): Example[] {
  return E.state.dialog === "saved"
    ? (E.savedIdeas.map((id) => EXAMPLES.find((e) => e.id === id)).filter(Boolean) as Example[])
    : EXAMPLES.filter((e) => e.category === E.state.category);
}

export function openDialog(E: Engine, id: DialogId, message: Story | null = null) {
  const s = E.state;
  // Leaving the setup dialog: whatever key was typed is dropped at once, before any other submit can see it.
  if (s.dialog === "setup" && id !== "setup") E.dom.input.value = "";
  if (!s.dialog) s.modalOrigin = s.focus || s.view;
  s.dialog = id;
  s.message = message;
  s.dialogStart = performance.now();
  s.detailStart = s.dialogStart;
  s.dialogClosing = 0;
  s.selection = 0;
  s.listPage = 0;
  s.detailPage = 0;
  s.detailPages = 1;
  E.term.worldVisibility = 0;
  E.dom.input.blur();
  E.dom.canvas.focus({ preventScroll: true });
  s.commandFocused = false;
  s.focus = null;
  E.audio.tick();
  s.pendingFocus =
    id === "config"
      ? "gain"
      : id === "help"
        ? "guide-return"
        : id === "colors"
          ? `color-${s.color}`
          : id === "list" || id === "saved"
            ? "@list"
            : "@detail";
}

export function closeDialog(E: Engine, after?: () => void) {
  const s = E.state;
  if (!s.dialog) return;
  if (s.dialog === "setup") E.dom.input.value = "";
  if (E.reduced) {
    s.dialog = null;
    s.dialogClosing = 0;
    E.term.worldVisibility = 1;
    s.pendingFocus = s.modalOrigin;
    after?.();
  } else {
    s.dialogClosing = performance.now();
    E.afterDialogClose = after || null;
  }
  E.dom.canvas.focus({ preventScroll: true });
  E.audio.tick();
}

export function escapeDialog(E: Engine) {
  if (E.state.dialog === "colors") closeColorPicker(E);
  else if (isAgentDialog(E.state.dialog)) escapeAgentDialog(E);
  else closeDialog(E);
}

export function openExample(E: Engine, ex?: Example) {
  if (!ex) return;
  openDialog(E, "message", ex);
  E.log(`Explore: ${ex.title}.`);
}

export function saveIdea(E: Engine, ex: Story) {
  if (E.savedIdeas.includes(ex.id)) {
    E.log("This prompt is already saved. Type SAVED to find it.");
    return;
  }
  E.savedIdeas.push(ex.id);
  let stored = true;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(E.savedIdeas));
  } catch {
    stored = false;
  }
  E.log(stored ? "Prompt saved on this device. Type SAVED to return to it." : "Prompt saved for this session.");
  E.audio.tick();
}

export function detailText(story: Story) {
  return story.body + (story.prompt ? `\n\n${BRAND.tryAsking}\n> ` + story.prompt : "");
}

export function pageDetail(E: Engine, dir: number) {
  const s = E.state;
  s.detailPage = Math.max(0, Math.min(s.detailPages - 1, s.detailPage + dir));
  s.detailStart = performance.now();
  s.pendingFocus = "@detail";
  E.audio.tick();
}

function drawDetailDialog(E: Engine, g: CharGrid, x: number, y: number, w: number, h: number, story: Story) {
  const s = E.state;
  const kind = s.dialog!;
  const left = x + 3;
  const inner = w - 6;
  let cy = y + 5;
  wrapText(story.title, inner).forEach((line) => g.text(left, cy++, line, 3));
  cy++;
  g.text(left, cy++, story.tag, 2, 0, inner);
  cy++;
  const lines = wrapText(detailText(story), inner);
  const perPage = Math.max(1, y + h - 9 - cy);
  s.detailPages = Math.max(1, Math.ceil(lines.length / perPage));
  s.detailPage = Math.min(s.detailPage, s.detailPages - 1);
  const page = lines.slice(s.detailPage * perPage, (s.detailPage + 1) * perPage);
  const typed = E.reduced ? Infinity : Math.max(0, Math.floor((s.now - s.detailStart - 180) / 7));
  let used = 0;
  for (const line of page) {
    g.text(left, cy++, line.slice(0, Math.max(0, typed - used)), 1);
    used += line.length;
  }
  const pagerY = y + h - 8;
  if (s.detailPages > 1) {
    if (s.detailPage > 0) barButton(E, g, "detail-prev", left, pagerY, 9, "< PREV", () => pageDetail(E, -1));
    g.text(x + Math.floor(w / 2) - 2, pagerY, `${s.detailPage + 1}/${s.detailPages}`, 2);
    if (s.detailPage < s.detailPages - 1)
      barButton(E, g, "detail-next", x + w - 12, pagerY, 9, "NEXT >", () => pageDetail(E, 1));
  }
  const plain = kind === "response";
  if (!plain) linkButton(E, g, "detail-source", left, y + h - 6, inner, BRAND.sourceLabel, "home", true);
  const half = Math.floor((inner - 2) / 2);
  if (kind === "message") {
    barButton(
      E,
      g,
      "preserve",
      left,
      y + h - 4,
      half,
      E.savedIdeas.includes(story.id) ? "PROMPT SAVED ✓" : "SAVE PROMPT +",
      () => saveIdea(E, story),
      true,
    );
  } else if (!plain) linkButton(E, g, "detail-pricing", left, y + h - 4, half, "TOKEN DETAILS ↗", "pricing");
  if (!plain) linkButton(E, g, "detail-start", left + half + 2, y + h - 4, inner - half - 2, `GET ${BRAND.ticker} ↗`, "start");
  barButton(
    E,
    g,
    "detail-return",
    left,
    y + h - 2,
    inner,
    kind === "message" ? "RETURN TO EXAMPLES ↵" : "RETURN TO TERMINAL ↵",
    () => (kind === "message" ? openDialog(E, "list") : closeDialog(E)),
  );
}

function setCategory(E: Engine, id: string) {
  const s = E.state;
  s.category = id;
  s.selection = 0;
  s.listPage = 0;
  s.detailStart = performance.now();
  s.pendingFocus = "@list";
  E.audio.tick();
}

function drawListDialog(E: Engine, g: CharGrid, x: number, y: number, w: number, h: number, saved: boolean) {
  const s = E.state;
  const left = x + 3;
  const inner = w - 6;
  if (saved) g.text(left, y + 5, "PROMPTS KEPT ON THIS DEVICE.", 3, 0, inner);
  else {
    const tabW = Math.floor((inner - 2) / 3);
    CATEGORIES.forEach((c, i) =>
      barButton(E, g, `category-${c.id}`, left + i * (tabW + 1), y + 5, tabW, c.label, () => setCategory(E, c.id), s.category === c.id),
    );
  }
  const list = currentList(E);
  const pages = Math.max(1, Math.ceil(list.length / 4));
  s.listPage = Math.min(s.listPage, pages - 1);
  g.text(
    left,
    y + 7,
    saved ? `${list.length} SAVED / READY WHEN YOU ARE` : CATEGORIES.find((c) => c.id === s.category)!.description,
    2,
    0,
    inner,
  );
  if (!list.length)
    wrapText("Your next question belongs here. Open an example and choose SAVE PROMPT to keep it on this device.", inner).forEach(
      (line, i) => g.text(left, y + 11 + i, line, 1),
    );
  list.slice(s.listPage * 4, s.listPage * 4 + 4).forEach((ex, i) => {
    const index = s.listPage * 4 + i;
    const rowY = y + 10 + i * 4;
    g.text(left, rowY - 1, `${String(index + 1).padStart(2, "0")} / ${ex.tag}`, 2, 0, inner);
    barButton(E, g, `case-${ex.id}`, left, rowY, inner, decode(E, ex.title, s.detailStart), () => openExample(E, ex), s.selection === index).label =
      ex.title;
    g.text(left + 1, rowY + 1, decode(E, ex.teaser, s.detailStart), 2, 0, inner - 1);
  });
  if (pages > 1) {
    if (s.listPage > 0)
      barButton(E, g, "list-prev", left, y + h - 6, 10, "< PREV", () => {
        s.listPage--;
        s.selection = s.listPage * 4;
        s.detailStart = performance.now();
      });
    g.text(x + Math.floor(w / 2) - 2, y + h - 6, `${s.listPage + 1}/${pages}`, 2);
    if (s.listPage < pages - 1)
      barButton(E, g, "list-next", x + w - 13, y + h - 6, 10, "NEXT >", () => {
        s.listPage++;
        s.selection = s.listPage * 4;
        s.detailStart = performance.now();
      });
  }
  barButton(
    E,
    g,
    "saved-list",
    left,
    y + h - 4,
    inner,
    saved ? "EXPLORE ALL EXAMPLES ↵" : `SAVED PROMPTS [${String(E.savedIdeas.length).padStart(2, "0")}] ↵`,
    () => openDialog(E, saved ? "list" : "saved"),
  );
  barButton(E, g, "list-return", left, y + h - 2, inner, "RETURN TO TERMINAL ↵", () => closeDialog(E));
}

function drawHelpDialog(E: Engine, g: CharGrid, x: number, y: number, w: number, h: number) {
  const left = x + 3;
  const inner = w - 6;
  let cy = y + 5;
  for (const [key, what] of HELP_ROWS) {
    if (E.state.mobile) {
      g.text(left, cy++, key, 3);
      g.text(left, cy++, what, 2, 0, inner);
      cy++;
    } else {
      g.text(left, cy, key, 3);
      g.text(left + 20, cy, what, 2, 0, inner - 20);
      cy += 2;
    }
  }
  wrapText(HELP_NOTE, inner).forEach((line, i) => g.text(left, y + h - 5 + i, line, 2));
  barButton(E, g, "guide-return", left, y + h - 2, inner, "RETURN TO TERMINAL ↵", () => closeDialog(E));
}

function drawConfigDialog(E: Engine, g: CharGrid, x: number, y: number, w: number, h: number) {
  const s = E.state;
  const left = x + 3;
  const inner = w - 6;
  textButton(E, g, "config-replay", left, y + 5, inner, "REPLAY THE INTRO [B] ↵", () => replayIntro(E));
  g.text(left, y + 7, `PHOSPHOR GAIN ...... ${Math.round(s.gain * 100)}%`, 1, 0, inner);
  slider(E, g, "gain", left, y + 8, inner, (s.gain - 0.6) / 1.2, (p) => {
    s.gain = 0.6 + p * 1.2;
    E.term.gain = s.gain;
  }, "Phosphor brightness");
  g.text(left, y + 10, `LENS CURVATURE ..... ${Math.round(s.lens * 1000)}`, 1, 0, inner);
  slider(E, g, "lens", left, y + 11, inner, s.lens / 0.18, (p) => {
    s.lens = p * 0.18;
    E.term.curvature = s.lens;
  }, "Glass lens curvature");
  barButton(E, g, "config-color", left, y + 13, inner, `PHOSPHOR COLOR: ${s.color.toUpperCase()} ↵`, () => openColorPicker(E));
  g.text(left, y + 15, `GLYPH GLOW ........ ${Math.round(s.glow * 100)}%`, 1, 0, inner);
  slider(E, g, "glow", left, y + 16, inner, s.glow / 1.4, (p) => {
    s.glow = p * 1.4;
    E.term.glow = s.glow;
  }, "Character glow, not a screen border");
  barButton(E, g, "config-raster", left, y + 18, inner, `RASTER: ${s.mosaic ? "CHARACTER BLOCKS" : "ASCII CHARACTERS"} ↵`, () =>
    toggleRaster(E),
  );
  barButton(E, g, "config-orbit", left, y + 20, inner, `Y ROTATION: ${s.auto ? "ON" : "OFF"} ↵`, () => toggleRotation(E));
  barButton(E, g, "config-crt", left, y + 22, inner, `SCANLINES: ${s.crt ? "ON" : "OFF"} ↵`, () => {
    s.crt = !s.crt;
    E.term.crt = s.crt ? 1 : 0;
  });
  barButton(E, g, "config-sound", left, y + 24, inner, `AMBIENT AUDIO: ${s.sound ? "ON" : "OFF"} ↵`, () => void toggleSound(E));
  barButton(E, g, "config-reset", left, y + h - 5, inner, "RESTORE DISPLAY DEFAULTS ↺", () => restoreDisplayDefaults(E));
  barButton(E, g, "config-return", left, y + h - 3, inner, "RETURN TO TERMINAL ↵", () => closeDialog(E));
}

function drawColorsDialog(E: Engine, g: CharGrid, x: number, y: number, w: number, h: number) {
  const s = E.state;
  const left = x + 3;
  const inner = w - 6;
  g.text(left, y + 5, "LIVE COLOR. EVERY CHARACTER.", 2, 0, inner);
  PALETTES.forEach((p, i) => {
    const on = activeColor(E) === p.id;
    barButton(
      E,
      g,
      `color-${p.id}`,
      left,
      y + 8 + i * 2,
      inner,
      `${i + 1} ${p.label}${on ? (p.id === s.color ? " / SELECTED" : " / PREVIEW") : ""}`,
      () => chooseColor(E, p.id),
      on,
    );
  });
  g.text(left, y + h - 6, "HOVER / ARROWS = LIVE PREVIEW", 2, 0, inner);
  g.text(left, y + h - 5, "ENTER KEEP / ESC CANCEL", 2, 0, inner);
  barButton(E, g, "colors-return", left, y + h - 3, inner, "KEEP ORIGINAL COLOR ↵", () => closeColorPicker(E));
}

export function drawDialog(E: Engine, g: CharGrid) {
  const s = E.state;
  if (!s.dialog) return;
  E.regions = [];
  const mobile = s.mobile;
  const colors = s.dialog === "colors";
  const w = mobile ? 36 : colors ? 40 : 58;
  const h = colors ? 17 + PALETTES.length * 2 : mobile ? 39 : 30;
  const x = Math.floor((g.cols - w) / 2);
  const y = colors ? Math.max(9, Math.floor((g.rows - h) / 2)) : mobile ? 9 : 10;
  for (let row = 10; row < g.rows - 1; row++)
    for (let col = 2; col < g.cols - 2; col++) {
      const i = row * g.cols + col;
      g.current[i] = (g.current[i] & 1023) | 7168;
    }
  const open = E.reduced ? 1 : Math.min(1, (s.now - s.dialogStart) / 230);
  let boxH = Math.max(1, Math.floor(h * open));
  if (s.dialogClosing) boxH = Math.max(1, Math.floor(h * (1 - Math.min(1, (s.now - s.dialogClosing) / 180))));
  g.box(x, y + Math.floor((h - boxH) / 2), w, boxH, 1, 0);
  if (open < 1 || s.dialogClosing) return;
  g.text(x + 2, y + 1, isAgentDialog(s.dialog) ? agentDialogTitle(E) : TITLES[s.dialog], 2, 0, w - 7);
  closeButton(E, g, x + w - 5, y + 1);
  g.rule(x + 1, y + 3, w - 2, 7);
  if (isDetailDialog(s.dialog)) drawDetailDialog(E, g, x, y, w, h, s.dialog === "overview" ? OVERVIEW : s.message!);
  else if (s.dialog === "list" || s.dialog === "saved") drawListDialog(E, g, x, y, w, h, s.dialog === "saved");
  else if (s.dialog === "help") drawHelpDialog(E, g, x, y, w, h);
  else if (s.dialog === "config") drawConfigDialog(E, g, x, y, w, h);
  else if (s.dialog === "colors") drawColorsDialog(E, g, x, y, w, h);
  else if (isAgentDialog(s.dialog)) drawAgentDialog(E, g, x, y, w, h);
}
