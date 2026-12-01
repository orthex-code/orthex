import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BrowserAgent, OLLAMA_IN_BROWSER } from "../src/browser/agent";
import type { AgentEvent } from "../src/events";
import { createFakeModel, type FakeStep } from "../src/fake-model";

let privateKey: CryptoKey;
let publicKeyPem: string;
let otherKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair("ES256");
  privateKey = pair.privateKey;
  publicKeyPem = await exportSPKI(pair.publicKey);
  otherKey = (await generateKeyPair("ES256")).privateKey;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const pass = (key = privateKey, exp: string | number = "1h") =>
  new SignJWT({}).setProtectedHeader({ alg: "ES256" }).setIssuer("orthex-gate").setAudience("orthex-cli").setSubject("0xabc").setExpirationTime(exp).sign(key);

async function setup(o: { steps?: FakeStep[][]; key?: boolean; jwt?: string } = {}) {
  const factory = vi.fn(() => createFakeModel(o.steps ?? [[{ text: "hi" }]]));
  const agent = new BrowserAgent({
    pass: o.jwt ?? (await pass()),
    publicKeyPem,
    files: { "src/date.js": "return y % 4 === 0;\n" },
    modelFactory: factory,
  });
  await agent.init();
  const events: AgentEvent[] = [];
  agent.onEvent((e) => events.push(e));
  if (o.key !== false) agent.setKey("anthropic", "sk-test-key-123456");
  return { agent, events, factory };
}

const done = (events: AgentEvent[]) => events.find((e) => e.type === "done");

describe("BrowserAgent", () => {
  it("starts in /project with the CLI defaults and the wallet from the pass", async () => {
    const { agent } = await setup({ key: false });
    expect(agent.state()).toMatchObject({
      cwd: "/project",
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      keySet: false,
      mode: "ask",
      view: "code",
      busy: false,
      gate: { ok: true, wallet: "0xabc" },
    });
  });

  it("asks before an edit, applies it on yes, and patch() shows it", async () => {
    const { agent, events } = await setup({
      steps: [[{ tool: { name: "edit_file", input: { path: "src/date.js", old_string: "% 4", new_string: "% 400" } } }], [{ text: "fixed" }]],
    });
    const turn = agent.prompt("fix it");
    await vi.waitFor(() => expect(events.some((e) => e.type === "permission")).toBe(true));
    const req = events.find((e) => e.type === "permission") as Extract<AgentEvent, { type: "permission" }>;
    agent.answerPermission(req.id, "yes");
    await turn;
    expect(done(events)).toEqual({ type: "done", reason: "stop" });
    expect(agent.changed()).toEqual(["src/date.js"]);
    expect(agent.patch()).toContain("+return y % 400 === 0;");
  });

  it("needs a key before calling the model", async () => {
    const { agent, events, factory } = await setup({ key: false });
    await agent.prompt("hi");
    expect(events).toContainEqual({ type: "error", message: "No API key for anthropic. Paste one with /key." });
    expect(done(events)).toEqual({ type: "done", reason: "error" });
    expect(factory).not.toHaveBeenCalled();
  });

  it("refuses Ollama in the browser", async () => {
    const { agent, events, factory } = await setup();
    agent.setModel("ollama", "llama3");
    agent.setKey("ollama", "x");
    await agent.prompt("hi");
    expect(events).toContainEqual({ type: "error", message: OLLAMA_IN_BROWSER });
    expect(done(events)).toEqual({ type: "done", reason: "error" });
    expect(factory).not.toHaveBeenCalled();
  });

  it("locks on an expired pass or one signed by another key", async () => {
    for (const jwt of [await pass(privateKey, Math.floor(Date.now() / 1000) - 60), await pass(otherKey)]) {
      const { agent, events, factory } = await setup({ jwt });
      expect(agent.state().gate.ok).toBe(false);
      await agent.prompt("hi");
      expect(done(events)).toEqual({ type: "done", reason: "locked" });
      expect(factory).not.toHaveBeenCalled();
    }
  });

  it("ends the turn as interrupted while a permission is open", async () => {
    const { agent, events } = await setup({
      steps: [[{ tool: { name: "write_file", input: { path: "a.txt", content: "x" } } }], [{ text: "ok" }]],
    });
    const turn = agent.prompt("write");
    await vi.waitFor(() => expect(events.some((e) => e.type === "permission")).toBe(true));
    agent.interrupt();
    await turn;
    expect(done(events)).toEqual({ type: "done", reason: "interrupted" });
    expect(agent.changed()).toEqual([]);
  });

  it("keeps the key in memory only", async () => {
    const storage = { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    const { agent } = await setup();
    expect(agent.state().keySet).toBe(true);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("loads a folder as the new baseline", async () => {
    const { agent } = await setup();
    agent.loadFiles({ "a.txt": "1" });
    expect(agent.changed()).toEqual([]);
    expect(agent.patch()).toBe("");
  });
});
