import { describe, expect, it, vi } from "vitest";
import type { AgentEvent, CoreState } from "@orthex/core";
import type { AgentClient } from "../src/client";
import { followAgentMode, followAgentState, interruptTurn, onAgentEvent } from "../src/engine/actions";
import { AGENT_COPY } from "../src/engine/content";
import { runCommand } from "../src/engine/commands";
import { escapeDialog } from "../src/engine/dialogs";
import type { DialogId, Engine } from "../src/engine/engine";
import {
  ANSWER_GUARD_MS,
  drawAgentDialog,
  agentDialogCopy,
  agentDialogKey,
  agentDialogTitle,
  commandLineText,
  createAgentUi,
  openPermission,
  resetAgentUi,
  syncAgentDialogs,
  type PermissionEvent,
} from "../src/screens/agent-dialogs";
import { Transcript } from "../src/session";

const texts = (t: Transcript, width = 54) => t.lines(width).map((l) => l.text);

describe("Transcript", () => {
  it("merges consecutive text deltas into one paragraph", () => {
    const t = new Transcript();
    t.apply({ type: "text", delta: "hel" });
    t.apply({ type: "text", delta: "lo" });
    expect(t.lines(54)).toEqual([{ text: "hello", level: 0 }]);
  });

  it("wraps a 120-character text at width 54 into 3 lines", () => {
    const t = new Transcript();
    t.apply({ type: "text", delta: "x".repeat(120) });
    expect(texts(t)).toEqual(["x".repeat(54), "x".repeat(54), "x".repeat(12)]);
  });

  it("formats user, tool and error lines", () => {
    const t = new Transcript();
    t.apply({ type: "user", text: "fix the test" });
    t.apply({ type: "tool_start", id: "1", name: "edit_file", summary: "edit src/a.ts" });
    t.apply({ type: "tool_end", id: "1", ok: true, summary: "edit src/a.ts (+1 −1)" });
    t.apply({ type: "tool_start", id: "2", name: "run_command", summary: "run npm test" });
    t.apply({ type: "tool_end", id: "2", ok: false, summary: "run npm test (exit 1)" });
    t.apply({ type: "error", message: "Model unavailable." });
    expect(t.lines(54)).toEqual([
      { text: "YOU > fix the test", level: 1 },
      { text: "▶ edit src/a.ts", level: 2 },
      { text: "  ✓ edit src/a.ts (+1 −1)", level: 2 },
      { text: "▶ run npm test", level: 2 },
      // The CRT glyph set has no "✗"; "×" is the closest glyph it draws.
      { text: "  × run npm test (exit 1)", level: 2 },
      { text: "! Model unavailable.", level: 1 },
    ]);
  });

  it("marks the turn endings that need explaining", () => {
    const t = new Transcript();
    t.apply({ type: "done", reason: "stop" });
    t.apply({ type: "done", reason: "max_steps" });
    t.apply({ type: "done", reason: "interrupted" });
    t.apply({ type: "done", reason: "locked" });
    expect(texts(t)).toEqual([
      "— step limit reached (50) —",
      "— interrupted —",
      "— locked: log in with $ORTHEX —",
    ]);
  });

  it("starts a new paragraph after a tool step and separates turns with a blank line", () => {
    const t = new Transcript();
    t.apply({ type: "user", text: "one" });
    t.apply({ type: "text", delta: "first" });
    t.apply({ type: "tool_start", id: "1", name: "read_file", summary: "read a.ts" });
    t.apply({ type: "text", delta: "second\n" });
    t.apply({ type: "done", reason: "stop" });
    t.apply({ type: "user", text: "two" });
    expect(texts(t)).toEqual(["YOU > one", "first", "▶ read a.ts", "second", "", "YOU > two"]);
  });

  it("indents wrapped YOU lines under the text", () => {
    const t = new Transcript();
    t.apply({ type: "user", text: "aaaa bbbb cccc" });
    expect(texts(t, 12)).toEqual(["YOU > aaaa", "      bbbb", "      cccc"]);
  });

  it("scroll(-5) at the top clamps to 0", () => {
    const t = new Transcript();
    for (let i = 0; i < 30; i++) t.apply({ type: "error", message: `line ${i}` });
    t.scroll(-5);
    expect(t.offset).toBe(0);
  });

  it("follows the newest line until scrolled up, and follows again at the bottom", () => {
    const t = new Transcript();
    for (let i = 0; i < 30; i++) t.apply({ type: "error", message: `line ${i}` });
    let v = t.view(54, 10);
    expect(v.lines.at(-1)!.text).toBe("! line 29");
    expect(v).toMatchObject({ above: 20, below: 0 });
    t.scroll(-8);
    t.apply({ type: "error", message: "line 30" });
    v = t.view(54, 10);
    expect(v.lines[0].text).toBe("! line 12");
    expect(v).toMatchObject({ above: 12, below: 9 });
    t.scroll(100);
    v = t.view(54, 10);
    expect(v.lines.at(-1)!.text).toBe("! line 30");
    t.apply({ type: "error", message: "line 31" });
    expect(t.view(54, 10).lines.at(-1)!.text).toBe("! line 31");
  });

  it("clear() empties it", () => {
    const t = new Transcript();
    t.apply({ type: "user", text: "hi" });
    t.apply({ type: "text", delta: "hello" });
    t.scroll(-3);
    t.clear();
    expect(t.lines(54)).toEqual([]);
    expect(t.empty).toBe(true);
    expect(t.offset).toBe(0);
  });

  it("keeps the wrapped lines of each width until the transcript changes", () => {
    const t = new Transcript();
    t.apply({ type: "text", delta: "some words to wrap at two widths" });
    const narrow = t.lines(34);
    const wide = t.lines(80);
    expect(t.lines(34)).toBe(narrow);
    expect(t.lines(80)).toBe(wide);
    t.apply({ type: "text", delta: " more" });
    expect(t.lines(34)).not.toBe(narrow);
  });

  it("draws tabs as spaces and drops carriage returns", () => {
    const t = new Transcript();
    t.apply({ type: "text", delta: "a\tb\r\nc" });
    expect(texts(t)).toEqual(["a  b", "c"]);
  });
});

/* ---------------- agent dialogs, key entry and agent state (engine-level, no DOM) ---------------- */

interface Calls {
  setKey: [string, string][];
  prompt: string[];
  answer: [string, string][];
  interrupt: number;
  login: number;
  cancelLogin: number;
}

function fakeEngine(
  over: { dialog?: DialogId | null; busy?: boolean; auto?: boolean; acceptsKeys?: boolean; turnMaxMode?: CoreState["turnMaxMode"] } = {},
) {
  const calls: Calls = { setKey: [], prompt: [], answer: [], interrupt: 0, login: 0, cancelLogin: 0 };
  const logs: string[] = [];
  const core: CoreState = {
    cwd: "~/p",
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    keySet: false,
    gate: { ok: true, dev: true },
    mode: "ask",
    view: "code",
    busy: !!over.busy,
    turnMaxMode: over.turnMaxMode ?? null,
    sessionId: "s1",
  };
  const client = {
    acceptsKeys: over.acceptsKeys,
    state: () => core,
    setKey: (p: string, k: string) => calls.setKey.push([p, k]),
    prompt: (t: string) => calls.prompt.push(t),
    answer: (id: string, a: string) => calls.answer.push([id, a]),
    interrupt: () => calls.interrupt++,
    login: () => calls.login++,
    cancelLogin: () => calls.cancelLogin++,
    clear() {},
    set() {},
  } as unknown as AgentClient;
  const input = { value: "", type: "text", autocomplete: "off", focus() {}, blur() {} };
  const status = { textContent: "" };
  const E = {
    client,
    reduced: true,
    transcript: new Transcript(),
    agent: createAgentUi(),
    afterDialogClose: null,
    regions: [],
    term: { worldVisibility: 1, world: { auto: !!over.auto }, setColor() {} },
    state: {
      dialog: over.dialog ?? null,
      dialogClosing: 0,
      dialogStart: 0,
      detailStart: 0,
      detailPage: 0,
      detailPages: 1,
      listPage: 0,
      selection: 0,
      commandHistory: [] as string[],
      historyIndex: 0,
      focus: null,
      pendingFocus: null,
      modalOrigin: "code",
      colorPreview: null,
      colorReturn: null,
      color: "orange",
      auto: !!over.auto,
      view: "code",
      now: 0,
      log: "",
    },
    dom: { input, status, canvas: { focus() {} } },
    audio: { tick() {} },
    log(t: string) {
      logs.push(t);
      E.state.log = t.toUpperCase();
      status.textContent = t;
    },
  } as unknown as Engine;
  return { E, calls, logs, input };
}

const permission = (id: string, command = "npm test"): PermissionEvent => ({
  type: "permission",
  id,
  tool: "run_command",
  detail: { kind: "command", command },
});

describe("setup dialog key entry", () => {
  it("sends the next submit only to client.setKey: not echoed, kept, logged or stored", () => {
    const writes: string[] = [];
    vi.stubGlobal("localStorage", { setItem: (k: string, v: string) => writes.push(k + v), getItem: () => null });
    try {
      const { E, calls, logs, input } = fakeEngine({ dialog: "setup" });
      E.agent.keyProvider = "openai";
      input.value = "sk-test-SECRET-1234";
      runCommand(E, input.value);
      expect(calls.setKey).toEqual([["openai", "sk-test-SECRET-1234"]]);
      expect(calls.prompt).toEqual([]);
      expect(input.value).toBe("");
      expect(E.state.dialog).toBeNull();
      expect(E.state.commandHistory).toEqual([]);
      const everything = JSON.stringify({
        state: E.state,
        logs,
        status: E.dom.status.textContent,
        transcript: E.transcript.lines(54),
        writes,
      });
      expect(everything).not.toContain("SECRET");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("draws one * per character while setup is open, and the text again after it closes", () => {
    const { E, input } = fakeEngine({ dialog: "setup" });
    input.value = "sk-abc";
    expect(commandLineText(E)).toBe("******");
    E.state.dialog = null;
    input.value = "fix it";
    expect(commandLineText(E)).toBe("FIX IT");
  });

  it("drops a half-typed key when the dialog closes or another dialog replaces it", () => {
    const a = fakeEngine({ dialog: "setup" });
    a.input.value = "sk-half";
    escapeDialog(a.E);
    expect(a.input.value).toBe("");
    expect(a.E.state.dialog).toBeNull();
    const b = fakeEngine({ dialog: "setup" });
    b.input.value = "sk-half";
    openPermission(b.E, permission("p1"));
    expect(b.input.value).toBe("");
    expect(b.E.state.dialog).toBe("permission");
  });

  it("empties the real input when key entry ends, however the dialog went away", () => {
    const { E, input } = fakeEngine({ dialog: "setup" });
    syncAgentDialogs(E);
    input.value = "sk-typing";
    syncAgentDialogs(E);
    expect(input.value).toBe("sk-typing");
    E.state.dialog = null;
    syncAgentDialogs(E);
    expect(input.value).toBe("");
  });

  it("makes the real input a password field while it takes a key, and restores it after", () => {
    const { E, input } = fakeEngine({ dialog: "setup" });
    syncAgentDialogs(E);
    expect([input.type, input.autocomplete]).toEqual(["password", "new-password"]);
    escapeDialog(E);
    E.state.dialogClosing = 0;
    E.state.dialog = null;
    syncAgentDialogs(E);
    expect([input.type, input.autocomplete]).toEqual(["text", "off"]);
  });

  it("rejects a key with whitespace, like the CLI, and keeps the dialog open", () => {
    const { E, calls, logs, input } = fakeEngine({ dialog: "setup" });
    E.agent.keyProvider = "openai";
    input.value = "sk-test one";
    runCommand(E, input.value);
    expect(calls.setKey).toEqual([]);
    expect(logs.at(-1)).toBe(AGENT_COPY.keyWhitespace);
    expect(E.state.dialog).toBe("setup");
    expect(input.value).toBe("");
    expect(JSON.stringify(logs)).not.toContain("sk-test");
  });

  it("opens once when due, and keys 1-5 pick the provider", () => {
    const { E } = fakeEngine();
    E.agent.setupDue = true;
    syncAgentDialogs(E);
    expect(E.state.dialog).toBe("setup");
    expect(E.agent.keyProvider).toBe("anthropic");
    expect(agentDialogKey(E, "4", false)).toBe(true);
    expect(E.agent.keyProvider).toBe("openrouter");
    escapeDialog(E);
    syncAgentDialogs(E);
    expect(E.state.dialog).toBeNull();
  });
});

describe("permission dialog", () => {
  it("opens on a permission event, answers with Y after the guard, and closes", () => {
    const { E, calls } = fakeEngine();
    onAgentEvent(E, permission("p1"));
    syncAgentDialogs(E);
    expect(E.state.dialog).toBe("permission");
    expect(agentDialogTitle(E)).toBe("PERMISSION / RUN_COMMAND");
    E.state.now = E.state.dialogStart + ANSWER_GUARD_MS - 1;
    expect(agentDialogKey(E, "y", false)).toBe(true);
    expect(calls.answer).toEqual([]);
    E.state.now = E.state.dialogStart + ANSWER_GUARD_MS + 1;
    agentDialogKey(E, "Y", false);
    expect(calls.answer).toEqual([["p1", "yes"]]);
    syncAgentDialogs(E);
    expect(E.state.dialog).toBeNull();
  });

  it("closes on permission_resolved and shows the next queued question; Escape answers NO", () => {
    const { E, calls } = fakeEngine();
    onAgentEvent(E, permission("p1"));
    onAgentEvent(E, permission("p2", "rm -rf build"));
    syncAgentDialogs(E);
    expect(E.agent.shown).toBe("p1");
    onAgentEvent(E, { type: "permission_resolved", id: "p1", answer: "always" });
    syncAgentDialogs(E);
    expect(E.state.dialog).toBe("permission");
    expect(E.agent.shown).toBe("p2");
    escapeDialog(E);
    expect(calls.answer).toEqual([["p2", "no"]]);
    syncAgentDialogs(E);
    expect(E.state.dialog).toBeNull();
  });

  it("never opens for a question already resolved in replayed history", () => {
    const { E } = fakeEngine();
    onAgentEvent(E, permission("old"));
    onAgentEvent(E, { type: "permission_resolved", id: "old", answer: "yes" });
    syncAgentDialogs(E);
    expect(E.state.dialog).toBeNull();
  });

  /** Ids of the buttons the permission dialog draws. */
  function buttons(E: Engine): string[] {
    const g = { text() {}, put() {}, fill() {}, rule() {} };
    E.regions = [];
    drawAgentDialog(E, g as never, 0, 0, 58, 30);
    return E.regions.map((r) => r.id);
  }

  it("offers ALWAYS in a normal turn", () => {
    const { E, logs } = fakeEngine({ busy: true });
    onAgentEvent(E, permission("p1"));
    syncAgentDialogs(E);
    expect(buttons(E)).toEqual(["perm-yes", "perm-no", "perm-always"]);
    expect(logs.at(-1)).toBe(AGENT_COPY.permission.log);
    expect(agentDialogCopy(E)).toMatch(/A always for this session\.$/);
  });

  it("offers only YES and NO in a capped MCP turn, and A does nothing", () => {
    const { E, calls, logs } = fakeEngine({ busy: true, turnMaxMode: "auto-edit" });
    onAgentEvent(E, permission("p1"));
    syncAgentDialogs(E);
    expect(buttons(E)).toEqual(["perm-yes", "perm-no"]);
    expect(logs.at(-1)).toBe(AGENT_COPY.permission.cappedLog);
    expect(agentDialogCopy(E)).toMatch(/\nY yes, N no\.$/);
    E.state.now = E.state.dialogStart + ANSWER_GUARD_MS + 1;
    expect(agentDialogKey(E, "a", false)).toBe(true);
    expect(calls.answer).toEqual([]);
    expect(E.state.dialog).toBe("permission");
    agentDialogKey(E, "n", false);
    expect(calls.answer).toEqual([["p1", "no"]]);
  });

  it("forgets open questions when the turn ends", () => {
    const { E } = fakeEngine();
    onAgentEvent(E, permission("p1"));
    const done: AgentEvent = { type: "done", reason: "interrupted" };
    onAgentEvent(E, done);
    syncAgentDialogs(E);
    expect(E.state.dialog).toBeNull();
    expect(E.transcript.lines(54).at(-1)!.text).toBe("— interrupted —");
  });
});

describe("agent state", () => {
  it("rotates the 3D field while busy and restores the user's setting after", () => {
    const off = fakeEngine({ auto: false });
    followAgentState(off.E, true);
    expect(off.E.term.world.auto).toBe(true);
    followAgentState(off.E, false);
    expect(off.E.term.world.auto).toBe(false);
    expect(off.E.state.auto).toBe(false);
    const on = fakeEngine({ auto: true });
    followAgentState(on.E, false);
    expect(on.E.term.world.auto).toBe(true);
  });

  it("Esc interrupts only a running turn", () => {
    const idle = fakeEngine();
    expect(interruptTurn(idle.E)).toBe(false);
    expect(idle.calls.interrupt).toBe(0);
    const busy = fakeEngine({ busy: true });
    expect(interruptTurn(busy.E)).toBe(true);
    expect(busy.calls.interrupt).toBe(1);
  });
});

describe("full permission mode", () => {
  it("warns when the mode becomes full and again after every hello", () => {
    const { E, logs } = fakeEngine();
    followAgentMode(E, "ask");
    expect(logs).toEqual([]);
    followAgentMode(E, "full");
    expect(logs).toEqual(["WARNING: permission mode is FULL — edits and commands run without asking."]);
    followAgentMode(E, "full");
    expect(logs).toHaveLength(1);
    resetAgentUi(E);
    followAgentMode(E, "full");
    expect(logs).toHaveLength(2);
    followAgentMode(E, "ask");
    followAgentMode(E, "full");
    expect(logs).toHaveLength(3);
    expect(E.dom.status.textContent).toBe(AGENT_COPY.fullMode);
  });

  it("/mode full logs the warning", () => {
    const { E, logs } = fakeEngine();
    runCommand(E, "/mode full");
    expect(logs.at(-1)).toBe(AGENT_COPY.fullMode);
  });
});

describe("session glyphs", () => {
  it("draws every transcript mark from the CRT glyph set", async () => {
    const { GLYPH_INDEX } = await import("../src/engine/char-grid");
    const { TRANSCRIPT_MARKS } = await import("../src/session");
    const missing = [...Object.values(TRANSCRIPT_MARKS).join("")].filter((ch) => !GLYPH_INDEX.has(ch));
    expect(missing).toEqual([]);
    expect(TRANSCRIPT_MARKS).toMatchObject({ start: "▶", ok: "✓", failed: "×" });
  });
});

describe("reopening setup", () => {
  it("/key opens the setup dialog in the local app and explains itself in the web preview", () => {
    const local = fakeEngine({ acceptsKeys: true });
    runCommand(local.E, "/key");
    expect(local.E.state.dialog).toBe("setup");
    const web = fakeEngine({ acceptsKeys: false });
    runCommand(web.E, "/key");
    expect(web.E.state.dialog).toBeNull();
    expect(web.logs.at(-1)).toBe("Key entry is only available in the local app.");
  });

  it("lists /key in the slash help", async () => {
    const { SLASH_HELP } = await import("../src/engine/content");
    expect(SLASH_HELP.body).toContain("/key - enter an API key");
  });

  it("opens setup again when a turn ends after a missing-key error (local app only)", () => {
    const missing: AgentEvent = { type: "error", message: "No API key for anthropic. Set one with /key in the app or `orthex config set-key anthropic`." };
    const done: AgentEvent = { type: "done", reason: "error" };
    const local = fakeEngine({ acceptsKeys: true });
    onAgentEvent(local.E, missing);
    syncAgentDialogs(local.E);
    expect(local.E.state.dialog).toBeNull();
    onAgentEvent(local.E, done);
    syncAgentDialogs(local.E);
    expect(local.E.state.dialog).toBe("setup");
    const web = fakeEngine({ acceptsKeys: false });
    onAgentEvent(web.E, missing);
    onAgentEvent(web.E, done);
    syncAgentDialogs(web.E);
    expect(web.E.state.dialog).toBeNull();
    // Another error does not reopen it.
    const other = fakeEngine({ acceptsKeys: true });
    onAgentEvent(other.E, { type: "error", message: "Model unavailable." });
    onAgentEvent(other.E, done);
    syncAgentDialogs(other.E);
    expect(other.E.state.dialog).toBeNull();
  });
});

describe("screen-reader copy during key entry", () => {
  it("never carries the typed key", () => {
    const { E, input } = fakeEngine({ dialog: "setup", acceptsKeys: true });
    input.value = "sk-test-SECRET-9";
    expect(agentDialogCopy(E)).not.toContain("SECRET");
    expect(E.dom.status.textContent).not.toContain("SECRET");
  });

  it("the accessibility mirror never reads the command input", async () => {
    const { readFile } = await import("node:fs/promises");
    const src = await readFile(new URL("../src/engine/accessibility.ts", import.meta.url), "utf8");
    // The mirror (#accessible-copy, control labels) is built from state and copy only; the aria-live status is
    // written solely by Engine.log, whose key-entry messages are fixed strings (see the setKey test above).
    expect(src).not.toMatch(/dom\.input|input\.value|activeElement/);
  });
});

describe("wallet login dialog", () => {
  const URL_OK = "http://localhost:3000/login?code=ABCD-EFGH";
  const waiting = (url = URL_OK): AgentEvent => ({ type: "login", status: "waiting", code: "ABCD-EFGH", url });
  const WALLET = "0x1234567890abcdef1234567890abcdef1234abcd";

  function withWindow() {
    const opened: unknown[][] = [];
    vi.stubGlobal("window", { open: (...args: unknown[]) => opened.push(args) });
    return opened;
  }

  /** Text the dialog draws (g.text strings and button labels). */
  function drawn(E: Engine): string[] {
    const out: string[] = [];
    const g = { text: (_x: number, _y: number, t: string) => out.push(t), put() {}, fill() {}, rule() {} };
    E.regions = [];
    drawAgentDialog(E, g as never, 0, 0, 58, 30);
    return [...out, ...E.regions.map((r) => r.label)];
  }

  it("/login asks the client to start the login", () => {
    const { E, calls } = fakeEngine();
    runCommand(E, "/login");
    expect(calls.login).toBe(1);
  });

  it("a waiting event opens LOGIN / WALLET with the code and url, and opens the page once", () => {
    const opened = withWindow();
    try {
      const { E } = fakeEngine();
      onAgentEvent(E, waiting());
      syncAgentDialogs(E);
      expect(E.state.dialog).toBe("login");
      expect(agentDialogTitle(E)).toBe("LOGIN / WALLET");
      const text = drawn(E);
      expect(text).toContain("CODE  ABCD-EFGH");
      expect(text).toContain(URL_OK);
      expect(text.some((t) => t.includes("[O] OPEN PAGE"))).toBe(true);
      expect(text.some((t) => t.includes("[ESC] CANCEL"))).toBe(true);
      expect(agentDialogCopy(E)).toContain("ABCD-EFGH");
      expect(opened).toEqual([[URL_OK, "_blank", "noopener"]]);
      syncAgentDialogs(E);
      expect(opened).toHaveLength(1);
      // O opens the page again on request.
      expect(agentDialogKey(E, "o", false)).toBe(true);
      expect(opened).toEqual([
        [URL_OK, "_blank", "noopener"],
        [URL_OK, "_blank", "noopener"],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("cuts a long url to fit the dialog", () => {
    vi.stubGlobal("window", { open() {} });
    try {
      const { E } = fakeEngine();
      const long = `https://example.test/login?code=ABCD-EFGH&${"x".repeat(80)}`;
      onAgentEvent(E, waiting(long));
      syncAgentDialogs(E);
      const line = drawn(E).find((t) => t.startsWith("https://example.test/"))!;
      expect(line.length).toBeLessThanOrEqual(52);
      expect(line.endsWith("...")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("never opens a url that is not http(s)", () => {
    const opened = withWindow();
    try {
      const { E } = fakeEngine();
      onAgentEvent(E, waiting("javascript:alert(1)"));
      syncAgentDialogs(E);
      expect(E.state.dialog).toBe("login");
      agentDialogKey(E, "O", false);
      expect(opened).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("ok closes the dialog and logs the short wallet", () => {
    withWindow();
    try {
      const { E, logs } = fakeEngine();
      onAgentEvent(E, waiting());
      syncAgentDialogs(E);
      onAgentEvent(E, { type: "login", status: "ok", wallet: WALLET });
      syncAgentDialogs(E);
      expect(E.state.dialog).toBeNull();
      expect(logs.at(-1)).toBe("Logged in as 0x12...abcd.");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("failed shows the reason in the open dialog with [ESC] CLOSE; Escape closes it", () => {
    withWindow();
    try {
      const { E, calls } = fakeEngine();
      onAgentEvent(E, waiting());
      syncAgentDialogs(E);
      onAgentEvent(E, { type: "login", status: "failed", reason: "The code expired. Run orthex login again." });
      syncAgentDialogs(E);
      expect(E.state.dialog).toBe("login");
      const text = drawn(E).join("\n");
      expect(text).toContain("THE CODE EXPIRED.");
      expect(text).toContain("[ESC] CLOSE");
      expect(text).not.toContain("ABCD-EFGH");
      escapeDialog(E);
      syncAgentDialogs(E);
      expect(E.state.dialog).toBeNull();
      expect(calls.cancelLogin).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("Escape while waiting cancels the login; the cancelled event is only logged", () => {
    withWindow();
    try {
      const { E, calls, logs } = fakeEngine();
      onAgentEvent(E, waiting());
      syncAgentDialogs(E);
      escapeDialog(E);
      expect(calls.cancelLogin).toBe(1);
      syncAgentDialogs(E);
      expect(E.state.dialog).toBeNull();
      onAgentEvent(E, { type: "login", status: "failed", reason: "Login cancelled." });
      syncAgentDialogs(E);
      expect(E.state.dialog).toBeNull();
      expect(logs.at(-1)).toBe("Login cancelled.");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a failure without an open login dialog (the web preview) is only logged, nothing opens", () => {
    const opened = withWindow();
    try {
      const { E, logs } = fakeEngine({ acceptsKeys: false });
      onAgentEvent(E, { type: "login", status: "failed", reason: "Wallet login works in the local app." });
      syncAgentDialogs(E);
      expect(E.state.dialog).toBeNull();
      expect(logs.at(-1)).toBe("Wallet login works in the local app.");
      expect(opened).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a replayed waiting login (hello after a reload) shows the code without opening the page again", () => {
    const opened = withWindow();
    try {
      const { E } = fakeEngine();
      resetAgentUi(E);
      onAgentEvent(E, waiting());
      syncAgentDialogs(E);
      expect(E.state.dialog).toBe("login");
      expect(opened).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("draws every login dialog string from the CRT glyph set", async () => {
    const { GLYPH_INDEX } = await import("../src/engine/char-grid");
    const missing = [...Object.values(AGENT_COPY.login).join("")].filter((ch) => !GLYPH_INDEX.has(ch));
    expect(missing).toEqual([]);
  });
});
