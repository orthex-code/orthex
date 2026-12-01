import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LanguageModel } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig, saveConfig } from "../src/config";
import { BusyError, OrthexCore } from "../src/core";
import type { AgentEvent } from "../src/events";
import { createFakeModel } from "../src/fake-model";
import { MissingKeyError } from "../src/providers";

let home: string;
let cwd: string;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-core-"));
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-core-cwd-"));
  for (const k of ["ORTHEX_HOME", "ORTHEX_DEV_GATE", "ORTHEX_FAKE_MODEL", "OPENAI_API_KEY"]) saved[k] = process.env[k];
  process.env.ORTHEX_HOME = home;
  process.env.ORTHEX_DEV_GATE = "1";
  delete process.env.ORTHEX_FAKE_MODEL;
  delete process.env.OPENAI_API_KEY;
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(cwd, { recursive: true, force: true });
});

const make = (factory?: () => LanguageModel) =>
  new OrthexCore({ cwd, modelFactory: factory ?? (() => createFakeModel([[{ text: "hello" }]])) });

const collect = (core: OrthexCore) => {
  const events: AgentEvent[] = [];
  core.onEvent((e) => events.push(e));
  return events;
};

describe("OrthexCore", () => {
  it("prompt emits events and saves the session", async () => {
    const core = make();
    await core.init();
    const events = collect(core);
    await core.prompt("hi");
    expect(events.map((e) => e.type)).toEqual(["user", "text", "done"]);
    expect(core.turnEvents()).toEqual(events);
    expect(core.listSessions()).toHaveLength(1);
    expect(core.state().busy).toBe(false);
  });

  it("rejects a second prompt while busy", async () => {
    const core = make();
    await core.init();
    const first = core.prompt("one");
    await expect(core.prompt("two")).rejects.toBeInstanceOf(BusyError);
    await first;
  });

  it("is locked without a gate: error + done(locked), factory never called", async () => {
    delete process.env.ORTHEX_DEV_GATE;
    const factory = vi.fn(() => createFakeModel([[{ text: "x" }]]));
    const core = make(factory);
    await core.init();
    expect(core.state().gate).toEqual({ ok: false, reason: "login_required" });
    const events = collect(core);
    await core.prompt("hi");
    expect(events).toEqual([
      { type: "user", text: "hi" },
      { type: "error", message: "Orthex is locked. Log in with a wallet that holds $ORTHEX (orthex login)." },
      { type: "done", reason: "locked" },
    ]);
    expect(factory).not.toHaveBeenCalled();
    expect(core.state().busy).toBe(false);
  });

  it("reports a missing key", async () => {
    const core = make(() => {
      throw new MissingKeyError("anthropic");
    });
    await core.init();
    const events = collect(core);
    await core.prompt("hi");
    expect(events.slice(1)).toEqual([
      { type: "error", message: "No API key for anthropic. Set one with /key in the app or `orthex config set-key anthropic`." },
      { type: "done", reason: "error" },
    ]);
  });

  it("setKey stores the key without ever emitting it", async () => {
    const core = make();
    await core.init();
    const events = collect(core);
    const states: unknown[] = [];
    core.onState((s) => states.push(s));
    core.setModel("openai", "gpt-5");
    core.setKey("openai", "sk-test");
    await core.prompt("hi");
    expect(core.state().keySet).toBe(true);
    expect(JSON.stringify([events, states, core.state()])).not.toContain("sk-test");
    expect(loadConfig().keys.openai).toBe("sk-test");
  });

  it("setMode persists to the config", () => {
    const core = make();
    core.setMode("full");
    expect(core.state().mode).toBe("full");
    expect(loadConfig().mode).toBe("full");
  });

  it("setters persist only the changed field, never run-only overrides", () => {
    saveConfig({ ...loadConfig(), mode: "ask", keys: { anthropic: "sk-test-a" } });
    const core = new OrthexCore({
      cwd,
      config: { ...loadConfig(), mode: "full", provider: "openai", model: "gpt-run-only" },
      modelFactory: () => createFakeModel([[{ text: "hello" }]]),
    });
    core.setKey("openai", "sk-test-o");
    let disk = loadConfig();
    expect(disk.mode).toBe("ask");
    expect(disk.provider).toBe("anthropic");
    expect(disk.model).not.toBe("gpt-run-only");
    expect(disk.keys).toEqual({ anthropic: "sk-test-a", openai: "sk-test-o" });
    expect(core.state().mode).toBe("full");
    core.setMode("auto-edit");
    disk = loadConfig();
    expect(disk.mode).toBe("auto-edit");
    expect(disk.provider).toBe("anthropic");
    core.setModel("google", "gemini-x");
    disk = loadConfig();
    expect([disk.provider, disk.model, disk.mode]).toEqual(["google", "gemini-x", "auto-edit"]);
  });

  it("forgets always answers on clear and on resume", async () => {
    fs.writeFileSync(path.join(cwd, "a.txt"), "v0");
    let n = 0;
    const core = make(() => {
      const i = n++;
      return createFakeModel([
        [{ tool: { name: "edit_file", input: { path: "a.txt", old_string: `v${i}`, new_string: `v${i + 1}` } } }],
        [{ text: "ok" }],
      ]);
    });
    await core.init();
    let asked = 0;
    core.onEvent((e) => {
      if (e.type === "permission") {
        asked++;
        core.answerPermission(e.id, "always");
      }
    });
    await core.prompt("one");
    await core.prompt("two");
    expect(asked).toBe(1);
    const first = core.state().sessionId;
    core.clear();
    await core.prompt("three");
    expect(asked).toBe(2);
    core.resume(first);
    await core.prompt("four");
    expect(asked).toBe(3);
    expect(fs.readFileSync(path.join(cwd, "a.txt"), "utf8")).toBe("v4");
  });

  it("applies /mode ask set mid-turn to the next tool call", async () => {
    const step = (n: number) => [{ tool: { name: "run_command", input: { command: `node -e "console.log(${n})"` } } }];
    const core = new OrthexCore({
      cwd,
      config: { ...loadConfig(), mode: "full" },
      modelFactory: () => createFakeModel([step(1), step(2), [{ text: "ok" }]]),
    });
    await core.init();
    const events = collect(core);
    core.onEvent((e) => {
      if (e.type === "tool_end" && core.state().mode === "full") core.setMode("ask");
      if (e.type === "permission") core.answerPermission(e.id, "no");
    });
    await core.prompt("go");
    const perms = events.filter((e) => e.type === "permission");
    expect(perms).toHaveLength(1);
    expect(perms[0]).toMatchObject({ detail: { command: 'node -e "console.log(2)"' } });
  });

  describe("maxMode cap", () => {
    const cmdStep = (n: number) => [{ tool: { name: "run_command", input: { command: `node -e "console.log(${n})"` } } }];
    const fullCore = (steps: Parameters<typeof createFakeModel>[0]) =>
      new OrthexCore({ cwd, config: { ...loadConfig(), mode: "full" }, modelFactory: () => createFakeModel(steps) });

    it("asks in a full-mode config when the turn is capped at auto-edit, and not without a cap", async () => {
      const capped = fullCore([cmdStep(1), [{ text: "ok" }]]);
      await capped.init();
      const events = collect(capped);
      capped.onEvent((e) => {
        if (e.type === "permission") capped.answerPermission(e.id, "no");
      });
      await capped.prompt("go", { maxMode: "auto-edit" });
      expect(events.filter((e) => e.type === "permission")).toHaveLength(1);

      const open = fullCore([cmdStep(1), [{ text: "ok" }]]);
      await open.init();
      const events2 = collect(open);
      await open.prompt("go");
      expect(events2.filter((e) => e.type === "permission")).toHaveLength(0);
    });

    it("stays live: setMode ask mid-turn makes the next edit ask", async () => {
      fs.writeFileSync(path.join(cwd, "a.txt"), "v0");
      const edit = (n: number) => [{ tool: { name: "edit_file", input: { path: "a.txt", old_string: `v${n}`, new_string: `v${n + 1}` } } }];
      const core = fullCore([edit(0), edit(1), [{ text: "ok" }]]);
      await core.init();
      const events = collect(core);
      core.onEvent((e) => {
        if (e.type === "tool_end" && core.state().mode === "full") core.setMode("ask");
        if (e.type === "permission") core.answerPermission(e.id, "no");
      });
      await core.prompt("go", { maxMode: "auto-edit" });
      // First edit: auto-edit allows it. After setMode("ask"), the second edit asks.
      expect(events.filter((e) => e.type === "permission")).toHaveLength(1);
      expect(fs.readFileSync(path.join(cwd, "a.txt"), "utf8")).toBe("v1");
    });

    it("capped turns ignore stored always allowances and never create them", async () => {
      fs.writeFileSync(path.join(cwd, "a.txt"), "v0");
      const cmd = [{ tool: { name: "run_command", input: { command: 'node -e "console.log(7)"' } } }];
      const edit = (n: number) => [{ tool: { name: "edit_file", input: { path: "a.txt", old_string: `v${n}`, new_string: `v${n + 1}` } } }];
      const ok = [{ text: "ok" }];
      // One model per prompt() call, in order.
      const turns = [[cmd, ok], [edit(0), ok], [cmd, ok], [edit(1), ok], [cmd, ok], [cmd, ok]];
      let n = 0;
      const core = new OrthexCore({
        cwd,
        config: { ...loadConfig(), mode: "ask" },
        modelFactory: () => createFakeModel(turns[n++] as Parameters<typeof createFakeModel>[0]),
      });
      await core.init();
      let asked = 0;
      let answer: "always" | "yes" = "always";
      core.onEvent((e) => {
        if (e.type === "permission") {
          asked++;
          core.answerPermission(e.id, answer);
        }
      });
      await core.prompt("uncapped cmd"); // grants always for the command
      await core.prompt("uncapped edit"); // grants always for edits
      expect(asked).toBe(2);
      core.setMode("ask");
      await core.prompt("capped cmd", { maxMode: "auto-edit" }); // stored command allowance ignored
      expect(asked).toBe(3);
      await core.prompt("capped edit", { maxMode: "auto-edit" }); // ask-mode live config + stored edit allowance ignored
      expect(asked).toBe(4);
      core.clear(); // forget the uncapped allowances
      await core.prompt("capped cmd again", { maxMode: "auto-edit" }); // answered always, must not be stored
      expect(asked).toBe(5);
      await core.prompt("uncapped cmd again"); // still asks
      expect(asked).toBe(6);
    });

    it("exposes turnMaxMode in state only while a capped turn runs", async () => {
      const core = fullCore([cmdStep(1), [{ text: "ok" }]]);
      await core.init();
      expect(core.state().turnMaxMode).toBeNull();
      const seen: Array<unknown> = [];
      core.onState((s) => seen.push(s.turnMaxMode));
      core.onEvent((e) => {
        if (e.type === "permission") {
          seen.push(core.state().turnMaxMode);
          core.answerPermission(e.id, "yes");
        }
      });
      await core.prompt("go", { maxMode: "auto-edit" });
      expect(seen).toContain("auto-edit");
      expect(core.state().turnMaxMode).toBeNull();
      expect(seen[seen.length - 1]).toBeNull();
      const plain = fullCore([[{ text: "ok" }]]);
      await plain.init();
      const seen2: Array<unknown> = [];
      plain.onState((s) => seen2.push(s.turnMaxMode));
      await plain.prompt("go");
      expect(seen2.every((v) => v === null)).toBe(true);
    });
  });

  it("clear starts a new session", () => {
    const core = make();
    const before = core.state().sessionId;
    core.clear();
    expect(core.state().sessionId).not.toBe(before);
  });

  it("leaves nothing on disk until the first prompt", async () => {
    const core = make();
    core.clear();
    expect(core.listSessions()).toEqual([]);
    const id = core.state().sessionId;
    await core.init();
    await core.prompt("hi");
    expect(core.state().sessionId).toBe(id);
    expect(core.listSessions()).toHaveLength(1);
  });

  it("refuses clear/resume during a turn and keeps the session intact", async () => {
    let calls = 0;
    const core = make(() =>
      createFakeModel(
        calls++ === 0
          ? [[{ tool: { name: "write_file", input: { path: "a.txt", content: "x" } } }], [{ text: "done" }]]
          : [[{ text: "again" }]],
      ),
    );
    await core.init();
    const events = collect(core);
    const id = core.state().sessionId;
    const turn = core.prompt("write it");
    await vi.waitFor(() => expect(core.pending()).toHaveLength(1));
    expect(() => core.clear()).toThrow(BusyError);
    expect(() => core.resume(id)).toThrow(BusyError);
    expect(core.state().sessionId).toBe(id);
    core.answerPermission((core.pending()[0] as { id: string }).id, "yes");
    await turn;
    expect(events.at(-1)).toEqual({ type: "done", reason: "stop" });
    expect(core.listSessions()).toHaveLength(1);
    core.clear();
    await core.prompt("again");
    expect(core.listSessions()).toHaveLength(2);
    expect(core.state().sessionId).not.toBe(id);
  });

  it("interrupt during the gate check ends the turn as interrupted", async () => {
    const core = make();
    await core.init();
    const events = collect(core);
    const turn = core.prompt("hi");
    core.interrupt();
    await turn;
    expect(events.at(-1)).toEqual({ type: "done", reason: "interrupted" });
    expect(core.listSessions()).toEqual([]);
  });

  it("turns an unexpected factory failure into error + done(error)", async () => {
    const core = make(() => {
      throw new Error("boom sk-abcdefgh12345");
    });
    await core.init();
    const events = collect(core);
    await core.prompt("hi");
    expect(events.slice(1)).toEqual([
      { type: "error", message: "Model call failed: boom [key]" },
      { type: "done", reason: "error" },
    ]);
    expect(core.state().busy).toBe(false);
    expect(core.listSessions()).toEqual([]);
  });

  it("resume restores history starting with the original user event", async () => {
    const first = make();
    await first.init();
    await first.prompt("remember me");
    const id = first.state().sessionId;
    const second = make();
    second.resume(id);
    expect(second.state().sessionId).toBe(id);
    const h = second.history();
    expect(h[0]).toEqual({ type: "user", text: "remember me" });
    expect(h[1]).toEqual({ type: "text", delta: "hello" });
    expect(() => second.resume("nope")).toThrow("Unknown session");
  });

  it("uses ORTHEX_FAKE_MODEL when set and reports the key as set", async () => {
    const file = path.join(home, "fake.json");
    fs.writeFileSync(file, JSON.stringify([[{ text: "scripted" }]]));
    process.env.ORTHEX_FAKE_MODEL = file;
    const core = new OrthexCore({ cwd });
    await core.init();
    expect(core.state().keySet).toBe(true);
    const events = collect(core);
    await core.prompt("hi");
    expect(events).toContainEqual({ type: "text", delta: "scripted" });
  });
});

describe("OrthexCore login", () => {
  type LoginFn = NonNullable<ConstructorParameters<typeof OrthexCore>[0]["loginFn"]>;
  const WALLET = "0x1234567890abcdef1234567890abcdef1234abcd";
  const loginEvents = (events: AgentEvent[]) => events.filter((e) => e.type === "login");

  /** A device login that shows a code, then waits for `approve()` (or the abort signal). */
  function fakeLogin(writeToken?: () => Promise<void>) {
    let approve!: () => void;
    const approved = new Promise<void>((r) => (approve = r));
    const calls: number[] = [];
    const fn: LoginFn = async (o) => {
      calls.push(1);
      o.onCode({ code: "ABCD-EFGH", url: "http://localhost:3000/login?code=ABCD-EFGH", expiresIn: 600 });
      const aborted = new Promise<void>((r) => o.signal?.addEventListener("abort", () => r(), { once: true }));
      await Promise.race([approved, aborted]);
      if (o.signal?.aborted) return { ok: false, reason: "Login cancelled." };
      await writeToken?.();
      return { ok: true, wallet: WALLET };
    };
    return { fn, approve, calls };
  }

  it("emits waiting then ok, re-checks the gate and emits state with the wallet", async () => {
    delete process.env.ORTHEX_DEV_GATE;
    const saved = process.env.ORTHEX_GATE_PUBLIC_KEY;
    const { exportSPKI, generateKeyPair, SignJWT } = await import("jose");
    const { publicKey, privateKey } = await generateKeyPair("ES256", { extractable: true });
    process.env.ORTHEX_GATE_PUBLIC_KEY = await exportSPKI(publicKey);
    try {
      const login = fakeLogin(async () => {
        const token = await new SignJWT({})
          .setProtectedHeader({ alg: "ES256" })
          .setIssuer("orthex-gate")
          .setAudience("orthex-cli")
          .setSubject(WALLET)
          .setIssuedAt()
          .setExpirationTime("1h")
          .sign(privateKey);
        fs.writeFileSync(path.join(home, "auth.json"), JSON.stringify({ token }));
      });
      const core = new OrthexCore({ cwd, modelFactory: () => createFakeModel([[{ text: "x" }]]), loginFn: login.fn });
      await core.init();
      expect(core.state().gate.ok).toBe(false);
      const events = collect(core);
      const states: Array<{ gate: unknown }> = [];
      core.onState((s) => states.push(s));
      core.startLogin();
      await vi.waitFor(() => expect(loginEvents(events)).toHaveLength(1));
      expect(events).toEqual([{ type: "login", status: "waiting", code: "ABCD-EFGH", url: "http://localhost:3000/login?code=ABCD-EFGH" }]);
      expect(core.loginStatus()).toEqual(events[0]);
      // A second start while one runs is ignored.
      core.startLogin();
      expect(login.calls).toHaveLength(1);
      login.approve();
      await vi.waitFor(() => expect(loginEvents(events)).toHaveLength(2));
      expect(events[1]).toEqual({ type: "login", status: "ok", wallet: WALLET });
      expect(core.state().gate).toEqual({ ok: true, wallet: WALLET });
      expect(states.at(-1)!.gate).toEqual({ ok: true, wallet: WALLET });
      expect(core.loginStatus()).toBeNull();
      // Login events are not part of the turn or the session history.
      expect(core.turnEvents()).toEqual([]);
      expect(core.history()).toEqual([]);
    } finally {
      if (saved === undefined) delete process.env.ORTHEX_GATE_PUBLIC_KEY;
      else process.env.ORTHEX_GATE_PUBLIC_KEY = saved;
    }
  });

  it("cancelLogin aborts the running login: failed 'Login cancelled.', and a new login can start", async () => {
    const login = fakeLogin();
    const core = new OrthexCore({ cwd, modelFactory: () => createFakeModel([[{ text: "x" }]]), loginFn: login.fn });
    await core.init();
    const events = collect(core);
    core.startLogin();
    await vi.waitFor(() => expect(loginEvents(events)).toHaveLength(1));
    core.cancelLogin();
    await vi.waitFor(() => expect(loginEvents(events)).toHaveLength(2));
    expect(events[1]).toEqual({ type: "login", status: "failed", reason: "Login cancelled." });
    expect(core.loginStatus()).toEqual(events[1]);
    core.startLogin();
    expect(login.calls).toHaveLength(2);
    core.cancelLogin();
    await vi.waitFor(() => expect(loginEvents(events)).toHaveLength(4));
  });

  it("emits failed (not ok) when the gate does not accept the token the login stored", async () => {
    delete process.env.ORTHEX_DEV_GATE;
    const saved = process.env.ORTHEX_GATE_PUBLIC_KEY;
    const { exportSPKI, generateKeyPair, SignJWT } = await import("jose");
    process.env.ORTHEX_GATE_PUBLIC_KEY = await exportSPKI((await generateKeyPair("ES256", { extractable: true })).publicKey);
    const other = await generateKeyPair("ES256");
    try {
      const login = fakeLogin(async () => {
        const token = await new SignJWT({})
          .setProtectedHeader({ alg: "ES256" })
          .setIssuer("orthex-gate")
          .setAudience("orthex-cli")
          .setSubject(WALLET)
          .setExpirationTime("1h")
          .sign(other.privateKey);
        fs.writeFileSync(path.join(home, "auth.json"), JSON.stringify({ token }));
      });
      const core = new OrthexCore({ cwd, modelFactory: () => createFakeModel([[{ text: "x" }]]), loginFn: login.fn });
      await core.init();
      const events = collect(core);
      core.startLogin();
      await vi.waitFor(() => expect(loginEvents(events)).toHaveLength(1));
      login.approve();
      await vi.waitFor(() => expect(loginEvents(events)).toHaveLength(2));
      expect(events[1]).toEqual({
        type: "login",
        status: "failed",
        reason: "The saved login was not accepted by this Orthex build's gate key. Run orthex login again.",
      });
      expect(core.state().gate).toEqual({ ok: false, reason: "invalid" });
      expect(core.loginStatus()).toEqual(events[1]);
    } finally {
      if (saved === undefined) delete process.env.ORTHEX_GATE_PUBLIC_KEY;
      else process.env.ORTHEX_GATE_PUBLIC_KEY = saved;
    }
  });

  it("survives a throwing listener: nothing escapes and a new login can start", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const login = fakeLogin();
      const core = new OrthexCore({ cwd, modelFactory: () => createFakeModel([[{ text: "x" }]]), loginFn: login.fn });
      await core.init();
      const seen: string[] = [];
      core.onEvent((e) => {
        if (e.type !== "login") return;
        seen.push(e.status);
        if (e.status !== "waiting") throw new Error("listener boom");
      });
      core.startLogin();
      await vi.waitFor(() => expect(seen).toEqual(["waiting"]));
      login.approve();
      await vi.waitFor(() => expect(seen).toEqual(["waiting", "ok"]));
      expect(errors).toHaveBeenCalledWith(expect.stringContaining("listener boom"));
      // The login finished cleanly, so another one can start.
      core.startLogin();
      expect(login.calls).toHaveLength(2);
      core.cancelLogin();
      await vi.waitFor(() => expect(seen).toEqual(["waiting", "ok", "waiting", "failed"]));
    } finally {
      errors.mockRestore();
    }
  });

  it("turns a throwing login function into a failed event", async () => {
    const core = new OrthexCore({
      cwd,
      modelFactory: () => createFakeModel([[{ text: "x" }]]),
      loginFn: async () => {
        throw new Error("boom");
      },
    });
    const events = collect(core);
    core.startLogin();
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events[0]).toMatchObject({ type: "login", status: "failed" });
  });
});
