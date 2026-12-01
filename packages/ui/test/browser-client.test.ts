import type { AgentEvent, CoreState } from "@orthex/core";
import { describe, expect, it, vi } from "vitest";
import { BrowserClient, LIVE_KEY_NOTE, type LiveAgent } from "../src/browser-client";

function fakeAgent() {
  let state: CoreState = {
    cwd: "/project",
    provider: "anthropic",
    model: "m",
    keySet: false,
    gate: { ok: true, wallet: "0xabc" },
    mode: "ask",
    view: "code",
    busy: false,
    turnMaxMode: null,
    sessionId: "AB12",
  };
  const events = new Set<(e: AgentEvent) => void>();
  const states = new Set<(s: CoreState) => void>();
  const set = (patch: Partial<CoreState>) => {
    state = { ...state, ...patch };
    for (const fn of states) fn(state);
  };
  const agent: LiveAgent & { fire(e: AgentEvent): void } = {
    init: vi.fn(async () => {}),
    state: () => state,
    onEvent: (fn) => (events.add(fn), () => events.delete(fn)),
    onState: (fn) => (states.add(fn), () => states.delete(fn)),
    prompt: vi.fn(async () => {}),
    answerPermission: vi.fn(() => true),
    interrupt: vi.fn(),
    setView: vi.fn((v) => set({ view: v })),
    setMode: vi.fn((m) => set({ mode: m })),
    setModel: vi.fn((provider, model) => set({ provider, model })),
    setKey: vi.fn(() => set({ keySet: true })),
    clear: vi.fn(),
    loadFiles: vi.fn(),
    changed: () => ["src/a.js"],
    patch: () => "--- a/src/a.js\n",
    fire: (e) => {
      for (const fn of events) fn(e);
    },
  };
  return agent;
}

describe("BrowserClient", () => {
  it("takes keys and says where they go", () => {
    const c = new BrowserClient(fakeAgent());
    expect(c.acceptsKeys).toBe(true);
    expect(c.keyNote).toBe(LIVE_KEY_NOTE);
  });

  it("connect() inits the agent, resets the screen, then sends the state", async () => {
    const agent = fakeAgent();
    const c = new BrowserClient(agent);
    const seen: string[] = [];
    c.onReset(() => seen.push("reset"));
    c.onState((s) => seen.push(`state ${s.cwd}`));
    await c.connect();
    expect(agent.init).toHaveBeenCalled();
    expect(seen).toEqual(["reset", "state /project"]);
  });

  it("passes prompts, answers and settings through, and relays events and state", async () => {
    const agent = fakeAgent();
    const c = new BrowserClient(agent);
    await c.connect();
    const events: AgentEvent[] = [];
    c.onEvent((e) => events.push(e));
    c.prompt("fix it");
    expect(agent.prompt).toHaveBeenCalledWith("fix it");
    agent.fire({ type: "text", delta: "ok" });
    expect(events).toEqual([{ type: "text", delta: "ok" }]);
    c.answer("p1", "yes");
    expect(agent.answerPermission).toHaveBeenCalledWith("p1", "yes");
    c.set({ provider: "openrouter", model: "x/y", mode: "auto-edit", view: "review" });
    c.setKey("openrouter", "sk-or-123");
    expect(c.state()).toMatchObject({ provider: "openrouter", model: "x/y", mode: "auto-edit", view: "review", keySet: true });
  });

  it("turns a refused prompt into an error only: the running turn (and its open permission) keeps going", async () => {
    const agent = fakeAgent();
    agent.prompt = vi.fn(() => Promise.reject(new Error("Orthex is busy with another turn")));
    const c = new BrowserClient(agent);
    const events: AgentEvent[] = [];
    c.onEvent((e) => events.push(e));
    c.prompt("again");
    await vi.waitFor(() => expect(events.length).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(events).toEqual([{ type: "error", message: "Orthex is busy with another turn" }]);
    c.login();
    expect(events[1]).toEqual({ type: "login", status: "failed", reason: "You are already signed in for this live session." });
  });

  it("clears with a reset, and hands out the files' changes", async () => {
    const agent = fakeAgent();
    const c = new BrowserClient(agent);
    const resets = vi.fn();
    c.onReset(resets);
    c.clear();
    expect(agent.clear).toHaveBeenCalled();
    expect(resets).toHaveBeenCalled();
    expect(c.changed()).toEqual(["src/a.js"]);
    expect(c.patch()).toBe("--- a/src/a.js\n");
    c.loadFiles({ "a.txt": "1" });
    expect(agent.loadFiles).toHaveBeenCalledWith({ "a.txt": "1" });
    expect(await c.sessions()).toEqual([]);
  });
});
