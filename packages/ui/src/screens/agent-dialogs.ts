/**
 * Agent dialogs: permission (Y / N / A), model key setup and saved sessions. Drawn inside the engine's dialog
 * box with g.text / g.fill / g.rule and the widgets only (narrow interface, spec §7).
 * - Permission opens on a `permission` event and closes on `permission_resolved` (or once answered here);
 *   several questions queue up. Replayed history never opens one: the open/close happens once per frame.
 * - Setup opens after the first hello when the core has no key. While it is open, the next command-line
 *   submit goes only to client.setKey: not echoed, not in history, not logged, and drawn as "*".
 * - Login opens on a `login` waiting event (code, page url, [O] open page, [ESC] cancel) and opens the page once
 *   for a live event (not for one replayed by a hello). A failure shows its reason there; ok closes it and logs.
 */
import type { AgentEvent, LoginEvent, PermissionMode, ProviderId, SessionInfo } from "@orthex/core";
import type { PermissionAnswer } from "../client";
import type { CharGrid } from "../engine/char-grid";
import { PALETTES } from "../engine/config";
import { AGENT_COPY, PROVIDER_CHOICES, fitLeft, fitRight, shortWallet } from "../engine/content";
import { closeDialog, openDialog } from "../engine/dialogs";
import type { Engine } from "../engine/engine";
import { focusCommand } from "../engine/layout";
import { wrapText } from "../engine/text-effects";
import { barButton } from "../engine/widgets";
import { GRID_LEVEL } from "./session-screen";

export type PermissionEvent = Extract<AgentEvent, { type: "permission" }>;
export type AgentDialogId = "permission" | "setup" | "sessions" | "login";

const AGENT_DIALOGS: readonly string[] = ["permission", "setup", "sessions", "login"];
export const isAgentDialog = (d: string | null): d is AgentDialogId => !!d && AGENT_DIALOGS.includes(d);

/** Y / N / A are ignored this long after a question appears, so keys typed a moment earlier don't answer it. */
export const ANSWER_GUARD_MS = 400;

export interface AgentUi {
  /** Open permission questions, oldest first; the first one is on screen. */
  pending: PermissionEvent[];
  /** Id of the question the dialog shows. */
  shown: string | null;
  /** The first hello found no key: open setup once the screen is ready. */
  setupDue: boolean;
  /** Provider the setup key is for (keys 1-5). */
  keyProvider: ProviderId;
  /** Saved sessions; null while loading. */
  sessions: SessionInfo[] | null;
  sessionsFailed: boolean;
  sessionsRequest: number;
  /** Key entry was on at the last frame (setup open). */
  keyEntry: boolean;
  /** This turn failed for want of a key: setup opens again when it ends. */
  keyMissing: boolean;
  /** Permission mode at the last state; null until the first state after a hello. */
  mode: PermissionMode | null;
  /** The login the dialog shows (waiting or failed); null when there is none. */
  login: Exclude<LoginEvent, { status: "ok" }> | null;
  /** The login dialog should be on screen (until the user closes it or the login succeeds). */
  loginVisible: boolean;
  /** Page of a live waiting login, opened once at the next frame. */
  loginPage: string | null;
  /** Between a reset and the next frame: events are a hello's replay, not live. */
  replaying: boolean;
}

export function createAgentUi(): AgentUi {
  return {
    pending: [],
    shown: null,
    setupDue: false,
    keyProvider: "anthropic",
    sessions: null,
    sessionsFailed: false,
    sessionsRequest: 0,
    keyEntry: false,
    keyMissing: false,
    mode: null,
    login: null,
    loginVisible: false,
    loginPage: null,
    replaying: false,
  };
}

/** Bookkeeping for the permission queue (called for every agent event, replayed ones included). */
export function trackAgentEvent(E: Engine, e: AgentEvent) {
  const a = E.agent;
  if (e.type === "permission") {
    if (!a.pending.some((p) => p.id === e.id)) a.pending.push(e);
  } else if (e.type === "permission_resolved") a.pending = a.pending.filter((p) => p.id !== e.id);
  else if (e.type === "error" && e.message.startsWith(MISSING_KEY)) a.keyMissing = true;
  else if (e.type === "login") trackLogin(E, e);
  else if (e.type === "done") {
    // A finished turn has no open questions left; one that failed for want of a key reopens setup.
    a.pending = [];
    if (a.keyMissing && E.client.acceptsKeys === true) a.setupDue = true;
    a.keyMissing = false;
  }
}

/** Start of the core's error when the provider has no key ("No API key for <provider>. ..."). */
export const MISSING_KEY = "No API key for ";

/** Session reset (every hello and /clear): drop the old session's questions. */
export function resetAgentUi(E: Engine) {
  E.agent.pending = [];
  E.agent.shown = null;
  E.agent.keyMissing = false;
  // The state that follows every hello warns again when the mode is full.
  E.agent.mode = null;
  // A hello carries the login status again; until the next frame its events are a replay.
  E.agent.login = null;
  E.agent.loginVisible = false;
  E.agent.loginPage = null;
  E.agent.replaying = true;
}

/* ---------------- permission ---------------- */

export function openPermission(E: Engine, ev: PermissionEvent) {
  const a = E.agent;
  a.pending = [ev, ...a.pending.filter((p) => p.id !== ev.id)];
  const s = E.state;
  // A colour preview in progress is dropped, not kept, when the agent interrupts with a question.
  if (s.colorPreview) {
    s.colorPreview = null;
    E.term.setColor(PALETTES.find((p) => p.id === s.color)!, true);
  }
  s.colorReturn = null;
  openDialog(E, "permission");
  showPermission(E, ev);
}

function showPermission(E: Engine, ev: PermissionEvent) {
  const s = E.state;
  E.agent.shown = ev.id;
  s.detailPage = 0;
  s.detailPages = 1;
  s.dialogStart = performance.now();
  s.detailStart = s.dialogStart;
  // Default focus is NO, so a stray Enter never approves.
  s.pendingFocus = "perm-no";
  E.log(cappedTurn(E) ? AGENT_COPY.permission.cappedLog : AGENT_COPY.permission.log);
}

/** An MCP turn runs capped and does not keep "always" approvals: the dialog offers only YES and NO. */
function cappedTurn(E: Engine): boolean {
  return !!E.client.state()?.turnMaxMode;
}

export function answerPermission(E: Engine, answer: PermissionAnswer) {
  const a = E.agent;
  const s = E.state;
  if (s.dialog !== "permission" || s.dialogClosing) return;
  const p = a.pending.find((x) => x.id === a.shown);
  if (!p) return;
  E.client.answer(p.id, answer);
  a.pending = a.pending.filter((x) => x.id !== p.id);
  E.log(`${p.tool}: ${answer}.`);
  E.audio.tick();
}

function permissionLines(p: PermissionEvent, width: number): { text: string; level: number }[] {
  if (p.detail.kind === "command")
    return wrapText(`$ ${p.detail.command.replace(/\t/g, "  ").replace(/\r/g, "")}`, width).map((text) => ({
      text,
      level: GRID_LEVEL[0],
    }));
  const out: { text: string; level: number }[] = [];
  for (const raw of p.detail.diff.replace(/\r/g, "").replace(/\t/g, "  ").split("\n")) {
    // +/- per the CRT colour rule: added lines bright (level 0), removed lines dim (level 2), the rest faint.
    const added = raw.startsWith("+") && !raw.startsWith("+++");
    const removed = raw.startsWith("-") && !raw.startsWith("---");
    const level = GRID_LEVEL[added ? 0 : removed ? 2 : 3];
    if (!raw) out.push({ text: "", level });
    for (let i = 0; i < raw.length; i += width) out.push({ text: raw.slice(i, i + width), level });
  }
  return out;
}

function drawPermission(E: Engine, g: CharGrid, x: number, y: number, w: number, h: number) {
  const s = E.state;
  const p = E.agent.pending.find((x) => x.id === E.agent.shown);
  if (!p) return;
  const left = x + 3;
  const inner = w - 6;
  const copy = AGENT_COPY.permission;
  const head =
    p.detail.kind === "command" ? copy.command : `${copy.edit} ${fitLeft(p.detail.path, inner - copy.edit.length - 2)}:`;
  g.text(left, y + 5, head, 3, 0, inner);
  const top = y + 7;
  const perPage = Math.max(1, y + h - 7 - top);
  const lines = permissionLines(p, inner);
  s.detailPages = Math.max(1, Math.ceil(lines.length / perPage));
  s.detailPage = Math.min(s.detailPage, s.detailPages - 1);
  lines
    .slice(s.detailPage * perPage, (s.detailPage + 1) * perPage)
    .forEach((line, i) => g.text(left, top + i, line.text, line.level, 0, inner));
  if (s.detailPages > 1) {
    const pager = `${s.detailPage + 1}/${s.detailPages} ${copy.more}`;
    g.text(x + Math.floor((w - pager.length) / 2), y + h - 6, pager, 2);
  }
  const half = Math.floor((inner - 2) / 2);
  barButton(E, g, "perm-yes", left, y + h - 4, half, copy.yes, () => answerPermission(E, "yes"));
  barButton(E, g, "perm-no", left + half + 2, y + h - 4, inner - half - 2, copy.no, () => answerPermission(E, "no"));
  if (!cappedTurn(E)) barButton(E, g, "perm-always", left, y + h - 2, inner, copy.always, () => answerPermission(E, "always"));
}

/* ---------------- setup ---------------- */

/** Setup is open (not closing): the command line takes a key. Closing it empties the input at once. */
export function keyEntryOpen(E: Engine): boolean {
  return E.state.dialog === "setup" && !E.state.dialogClosing;
}

export function openSetup(E: Engine) {
  E.agent.keyProvider = E.client.state()?.provider ?? "anthropic";
  E.dom.input.value = "";
  openDialog(E, "setup");
  // Straight into the command line, which now takes the key.
  E.state.pendingFocus = null;
  focusCommand(E);
}

export function chooseKeyProvider(E: Engine, index: number) {
  const choice = PROVIDER_CHOICES[index];
  if (!choice) return;
  E.agent.keyProvider = choice.id;
  E.audio.tick();
}

/** The setup dialog's command-line submit: the key goes to client.setKey and nowhere else. */
export function submitKey(E: Engine, raw: string) {
  E.dom.input.value = "";
  const key = raw.trim();
  const provider = E.agent.keyProvider;
  if (provider === "ollama") {
    E.log(AGENT_COPY.setup.ollama);
    closeDialog(E);
    return;
  }
  if (!key) {
    E.log(AGENT_COPY.setup.empty);
    return;
  }
  // Same rule as `orthex config set-key`: one line, no spaces. The dialog stays open for another try.
  if (/\s/.test(key)) {
    E.log(AGENT_COPY.keyWhitespace);
    return;
  }
  E.client.setKey(provider, key);
  closeDialog(E);
  E.log(AGENT_COPY.setup.sent);
}

/** What the "YOU >" line (and the setup field) draws: the typed text, or one "*" per character of a key. */
export function commandLineText(E: Engine): string {
  const value = E.dom.input.value;
  return keyEntryOpen(E) ? "*".repeat(value.length) : value.toUpperCase();
}

/**
 * Empties the real input whenever key entry starts or ends, whatever closed the dialog, and makes it a password
 * field while it takes a key (restored to text afterwards). Only the local UI takes keys, and its input is
 * plain DOM (main.ts), so the type sticks; the grid draws the key as "*".
 */
export function syncKeyEntry(E: Engine) {
  const keyMode = keyEntryOpen(E);
  if (keyMode === E.agent.keyEntry) return;
  E.agent.keyEntry = keyMode;
  const input = E.dom.input;
  input.value = "";
  input.type = keyMode ? "password" : "text";
  input.autocomplete = keyMode ? "new-password" : "off";
}

function drawSetup(E: Engine, g: CharGrid, x: number, y: number, w: number, h: number) {
  const s = E.state;
  const copy = AGENT_COPY.setup;
  const left = x + 3;
  const inner = w - 6;
  const state = E.client.state();
  let cy = y + 5;
  for (const line of wrapText(copy.lead, inner)) g.text(left, cy++, line, 3);
  cy++;
  g.text(left, cy, copy.model, 2);
  if (state) g.text(left + 7, cy, fitRight(`${state.provider}/${state.model}`, inner - 7), 1);
  cy += 2;
  g.text(left, cy++, copy.pick, 2, 0, inner);
  PROVIDER_CHOICES.forEach((c, i) =>
    barButton(E, g, `setup-${c.id}`, left, cy++, inner, `${i + 1} ${c.label}`, () => chooseKeyProvider(E, i), E.agent.keyProvider === c.id),
  );
  cy++;
  const choice = PROVIDER_CHOICES.find((c) => c.id === E.agent.keyProvider)!;
  const note = choice.env ? copy.paste : copy.ollama;
  for (const line of wrapText(note, inner)) g.text(left, cy++, line, 1);
  const envNote = E.client.keyNote ?? (choice.env ? `${copy.env} ${choice.env} ${copy.envAfter}` : undefined);
  if (choice.env && envNote) {
    cy++;
    for (const line of wrapText(envNote.toUpperCase(), inner)) g.text(left, cy++, line, 2);
  }
  // The key field mirrors the command line (masked). Its region shares the command line's id.
  const fieldY = y + h - 6;
  const fieldX = left + copy.field.length;
  const fieldW = inner - copy.field.length;
  const typed = commandLineText(E);
  const shown = typed.slice(Math.max(0, typed.length - fieldW + 1));
  g.text(left, fieldY, copy.field, 1);
  g.text(fieldX, fieldY, (shown + "\xB7".repeat(fieldW)).slice(0, fieldW), s.commandFocused ? 3 : 2);
  if (s.commandFocused && (E.reduced || Math.floor(s.now / 650) % 2 === 0))
    g.text(fieldX + Math.min(shown.length, fieldW - 1), fieldY, "█", 3);
  E.regions.push({
    id: "command",
    x: fieldX,
    y: fieldY,
    w: fieldW,
    h: 1,
    label: `API key for ${choice.label.toLowerCase()}. Paste it and press Enter.`,
    callback: () => focusCommand(E),
  });
  barButton(E, g, "setup-save", left, y + h - 4, inner, copy.save, () => submitKey(E, E.dom.input.value));
  barButton(E, g, "setup-later", left, y + h - 2, inner, copy.later, () => closeDialog(E));
}

/* ---------------- sessions ---------------- */

export function openSessions(E: Engine) {
  const a = E.agent;
  a.sessions = null;
  a.sessionsFailed = false;
  const request = ++a.sessionsRequest;
  openDialog(E, "sessions");
  E.state.pendingFocus = "sessions-return";
  E.client.sessions().then(
    (list) => {
      if (a.sessionsRequest !== request) return;
      a.sessions = list;
      if (E.state.dialog === "sessions" && list.length) E.state.pendingFocus = "session-0";
    },
    () => {
      if (a.sessionsRequest === request) a.sessionsFailed = true;
    },
  );
}

export function resumeSession(E: Engine, id: string) {
  E.client.resume(id);
  closeDialog(E);
  E.log(AGENT_COPY.sessions.resume);
}

const SESSION_ROWS = 3;

function sessionsPerPage(h: number) {
  return Math.max(1, Math.floor((h - 14) / SESSION_ROWS));
}

function drawSessions(E: Engine, g: CharGrid, x: number, y: number, w: number, h: number) {
  const s = E.state;
  const a = E.agent;
  const copy = AGENT_COPY.sessions;
  const left = x + 3;
  const inner = w - 6;
  const list = a.sessions;
  const status = a.sessionsFailed
    ? copy.failed
    : !list
      ? copy.loading
      : !list.length
        ? copy.empty
        : `${list.length} ${copy.count}`;
  g.text(left, y + 5, status, list?.length ? 2 : 1, 0, inner);
  if (list?.length) {
    const perPage = sessionsPerPage(h);
    const pages = Math.ceil(list.length / perPage);
    s.listPage = Math.min(s.listPage, pages - 1);
    const current = E.client.state()?.sessionId;
    list.slice(s.listPage * perPage, (s.listPage + 1) * perPage).forEach((info, i) => {
      const index = s.listPage * perPage + i;
      const rowY = y + 7 + i * SESSION_ROWS;
      const title = info.title.replace(/\s+/g, " ").trim() || copy.untitled;
      barButton(E, g, `session-${index}`, left, rowY, inner, fitRight(title, inner - 1), () => resumeSession(E, info.id)).label =
        `Resume: ${title}`;
      const when = info.created.replace("T", " ").slice(0, 16);
      g.text(left + 1, rowY + 1, `${when}${info.id === current ? ` ${copy.current}` : ""}`, 2, 0, inner - 1);
    });
    if (pages > 1) {
      if (s.listPage > 0) barButton(E, g, "sessions-prev", left, y + h - 4, 10, "< PREV", () => pageSessions(E, -1));
      g.text(x + Math.floor(w / 2) - 2, y + h - 4, `${s.listPage + 1}/${pages}`, 2);
      if (s.listPage < pages - 1) barButton(E, g, "sessions-next", x + w - 13, y + h - 4, 10, "NEXT >", () => pageSessions(E, 1));
    }
  }
  barButton(E, g, "sessions-return", left, y + h - 2, inner, copy.back, () => closeDialog(E));
}

function pageSessions(E: Engine, dir: number) {
  const s = E.state;
  const list = E.agent.sessions ?? [];
  const pages = Math.max(1, Math.ceil(list.length / sessionsPerPage(s.mobile ? 39 : 30)));
  s.listPage = Math.max(0, Math.min(pages - 1, s.listPage + dir));
  s.pendingFocus = list.length ? `session-${s.listPage * sessionsPerPage(s.mobile ? 39 : 30)}` : "sessions-return";
  E.audio.tick();
}

/* ---------------- login ---------------- */

/** /login: asks the client to start (a running login just shows its dialog again). */
export function startLogin(E: Engine) {
  const a = E.agent;
  if (a.login?.status === "waiting") {
    a.loginVisible = true;
    return;
  }
  E.log(AGENT_COPY.login.starting);
  E.client.login();
}

function trackLogin(E: Engine, e: LoginEvent) {
  const a = E.agent;
  const live = !a.replaying;
  if (e.status === "waiting") {
    a.login = e;
    a.loginVisible = true;
    if (live) a.loginPage = e.url;
    return;
  }
  a.loginPage = null;
  if (e.status === "ok") {
    a.login = null;
    a.loginVisible = false;
    E.log(`${AGENT_COPY.login.loggedIn} ${shortWallet(e.wallet)}.`);
    return;
  }
  // A failure shows in the dialog the user still has open; otherwise (cancelled, the web preview, a failure
  // before any code) it is only logged.
  if (a.loginVisible && a.login) a.login = e;
  else {
    a.login = null;
    a.loginVisible = false;
  }
  if (live) E.log(e.reason);
}

/** Opens the login page in a new tab, only for an http(s) address. */
export function openLoginPage(E: Engine, url: string): boolean {
  let protocol = "";
  let href = "";
  try {
    const u = new URL(url);
    protocol = u.protocol;
    href = u.href;
  } catch {
    // Not an address at all: refused below.
  }
  if (protocol !== "http:" && protocol !== "https:") {
    E.log(AGENT_COPY.login.badUrl);
    return false;
  }
  window.open(href, "_blank", "noopener");
  return true;
}

function openLogin(E: Engine) {
  openDialog(E, "login");
  E.state.pendingFocus = E.agent.login?.status === "waiting" ? "login-open" : "login-close";
}

/** Escape / [ESC]: a waiting login is cancelled; a failed one just closes. */
function closeLogin(E: Engine) {
  const a = E.agent;
  if (a.login?.status === "waiting") {
    E.client.cancelLogin();
    E.log(AGENT_COPY.login.cancelling);
  }
  a.login = null;
  a.loginVisible = false;
  a.loginPage = null;
  closeDialog(E);
}

function drawLogin(E: Engine, g: CharGrid, x: number, y: number, w: number, h: number) {
  const l = E.agent.login;
  if (!l) return;
  const copy = AGENT_COPY.login;
  const left = x + 3;
  const inner = w - 6;
  let cy = y + 5;
  if (l.status === "waiting") {
    for (const line of wrapText(copy.lead, inner)) g.text(left, cy++, line, 1);
    cy++;
    g.text(left, cy, `${copy.code}  ${l.code}`, 3, 0, inner);
    cy += 2;
    g.text(left, cy, fitRight(l.url, inner), 2, 0, inner);
    barButton(E, g, "login-open", left, y + h - 4, inner, copy.open, () => openLoginPage(E, l.url));
    barButton(E, g, "login-cancel", left, y + h - 2, inner, copy.cancel, () => closeLogin(E));
    return;
  }
  g.text(left, cy, copy.failed, 3, 0, inner);
  cy += 2;
  for (const line of wrapText(l.reason.toUpperCase(), inner)) g.text(left, cy++, line, 1);
  barButton(E, g, "login-close", left, y + h - 2, inner, copy.close, () => closeLogin(E));
}

/* ---------------- engine hooks ---------------- */

/**
 * Once per frame after the intro: shows the oldest open permission question (or closes the dialog when none
 * is left), shows or closes the login dialog (and opens a live login's page once), opens setup when it is
 * due, and keeps the real input in step with key entry.
 */
export function syncAgentDialogs(E: Engine) {
  const s = E.state;
  const a = E.agent;
  a.replaying = false;
  syncKeyEntry(E);
  if (a.loginPage) {
    const url = a.loginPage;
    a.loginPage = null;
    openLoginPage(E, url);
  }
  if (s.dialogClosing) return;
  const top = a.pending[0];
  if (s.dialog === "permission") {
    if (!top) {
      a.shown = null;
      closeDialog(E);
    } else if (a.shown !== top.id) showPermission(E, top);
    return;
  }
  const showLogin = !!a.login && a.loginVisible;
  if (top) openPermission(E, top);
  else if (s.dialog === "login") {
    if (!showLogin) closeDialog(E);
  } else if (showLogin && !s.dialog) openLogin(E);
  else if (a.setupDue && !s.dialog) {
    a.setupDue = false;
    openSetup(E);
  }
}

export function agentDialogTitle(E: Engine): string {
  switch (E.state.dialog) {
    case "permission": {
      const p = E.agent.pending.find((x) => x.id === E.agent.shown);
      return `${AGENT_COPY.permission.title} / ${(p?.tool ?? "").toUpperCase()}`;
    }
    case "setup":
      return AGENT_COPY.setup.title;
    case "login":
      return AGENT_COPY.login.title;
    default:
      return AGENT_COPY.sessions.title;
  }
}

export function drawAgentDialog(E: Engine, g: CharGrid, x: number, y: number, w: number, h: number) {
  const d = E.state.dialog;
  if (d === "permission") drawPermission(E, g, x, y, w, h);
  else if (d === "setup") drawSetup(E, g, x, y, w, h);
  else if (d === "sessions") drawSessions(E, g, x, y, w, h);
  else if (d === "login") drawLogin(E, g, x, y, w, h);
}

/** Escape / the close button: a question is answered NO, a waiting login is cancelled; the others just close. */
export function escapeAgentDialog(E: Engine) {
  if (E.state.dialog === "permission") answerPermission(E, "no");
  else if (E.state.dialog === "login") closeLogin(E);
  else closeDialog(E);
}

/**
 * Dialog keys (canvas focus): Y / N / A answer a question, 1-5 pick the setup provider, O opens the login page.
 * True when handled.
 */
export function agentDialogKey(E: Engine, key: string, repeat: boolean): boolean {
  const s = E.state;
  const lower = key.toLowerCase();
  if (s.dialog === "permission") {
    const answer = ({ y: "yes", n: "no", a: "always" } as Record<string, PermissionAnswer>)[lower];
    if (!answer) return false;
    // A in a capped turn is swallowed: nothing would remember it.
    if (answer === "always" && cappedTurn(E)) return true;
    if (!repeat && s.now - s.dialogStart >= ANSWER_GUARD_MS) answerPermission(E, answer);
    return true;
  }
  if (s.dialog === "login" && lower === "o") {
    const l = E.agent.login;
    if (!repeat && l?.status === "waiting") openLoginPage(E, l.url);
    return true;
  }
  if (s.dialog === "setup" && /^[1-5]$/.test(key)) {
    chooseKeyProvider(E, Number(key) - 1);
    return true;
  }
  return false;
}

/** PgUp / PgDn inside an agent dialog. True when handled. */
export function pageAgentDialog(E: Engine, dir: number): boolean {
  const s = E.state;
  if (s.dialog === "permission") {
    s.detailPage = Math.max(0, Math.min(s.detailPages - 1, s.detailPage + dir));
    return true;
  }
  if (s.dialog === "sessions") {
    pageSessions(E, dir);
    return true;
  }
  return false;
}

/** Screen-reader copy for the agent dialogs (the key itself is never part of it). */
export function agentDialogCopy(E: Engine): string {
  const s = E.state;
  const a = E.agent;
  if (s.dialog === "permission") {
    const p = a.pending.find((x) => x.id === a.shown);
    if (!p) return "";
    const what = p.detail.kind === "command" ? `Command: ${p.detail.command}` : `Edit ${p.detail.path}:\n${p.detail.diff}`;
    const keys = cappedTurn(E) ? "Y yes, N no." : "Y yes, N no, A always for this session.";
    return `Permission needed for ${p.tool}.\n${what}\n${keys}`;
  }
  if (s.dialog === "setup") {
    const st = E.client.state();
    return `${AGENT_COPY.setup.lead}\nModel: ${st ? `${st.provider}/${st.model}` : "-"}.\nKey for: ${a.keyProvider}. Keys 1 to 5 choose the provider.\n${AGENT_COPY.setup.paste}`;
  }
  if (s.dialog === "sessions") {
    if (a.sessionsFailed) return AGENT_COPY.sessions.failed;
    if (!a.sessions) return AGENT_COPY.sessions.loading;
    if (!a.sessions.length) return AGENT_COPY.sessions.empty;
    return a.sessions.map((x) => `${x.title || AGENT_COPY.sessions.untitled} (${x.created})`).join("\n");
  }
  if (s.dialog === "login") {
    const l = a.login;
    if (!l) return "";
    return l.status === "waiting"
      ? `Wallet login. Code ${l.code}. Login page: ${l.url}. O opens the page; Escape cancels the login.`
      : `Login failed: ${l.reason} Escape closes.`;
  }
  return "";
}
