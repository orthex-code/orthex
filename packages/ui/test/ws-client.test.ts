import { describe, expect, it } from "vitest";
import type { AgentEvent, CoreState } from "@orthex/core";
import { WsClient, wsUrlFromLocation } from "../src/client";

class FakeSocket {
  readyState = 1;
  sent: unknown[] = [];
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  deliver(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

const state = (over: Partial<CoreState> = {}): CoreState => ({
  cwd: "/w",
  provider: "anthropic",
  model: "m",
  keySet: true,
  gate: { ok: true, dev: true },
  mode: "ask",
  view: "code",
  busy: false,
  sessionId: "s1",
  ...over,
});

async function connected() {
  const socket = new FakeSocket();
  const client = new WsClient("ws://x/ws?token=t", () => socket as unknown as WebSocket);
  const log: string[] = [];
  client.onReset(() => log.push("reset"));
  client.onState((s) => log.push(`state:${s.sessionId}`));
  client.onEvent((e) => log.push(e.type === "error" ? `error:${e.message}` : e.type));
  const ready = client.connect();
  socket.deliver({ type: "hello", state: state(), history: [{ type: "user", text: "a" }], turn: [], pending: [] });
  await ready;
  return { socket, client, log };
}

describe("WsClient", () => {
  it("builds the socket URL from the page location and its ?token=", () => {
    expect(wsUrlFromLocation({ protocol: "http:", host: "127.0.0.1:4100", search: "?token=ab12" })).toBe(
      "ws://127.0.0.1:4100/ws?token=ab12",
    );
  });

  it("resolves connect on hello and replays its history", async () => {
    const { client, log } = await connected();
    expect(client.state()?.sessionId).toBe("s1");
    expect(log).toEqual(["reset", "state:s1", "user"]);
  });

  it("resolves connect only after the first hello's state is applied", async () => {
    const socket = new FakeSocket();
    const client = new WsClient("ws://x/ws?token=t", () => socket as unknown as WebSocket);
    let resolved = false;
    const ready = client.connect().then(() => {
      resolved = true;
      return client.state();
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
    expect(client.state()).toBeNull();
    socket.deliver({ type: "hello", state: state({ keySet: false }), history: [], turn: [], pending: [] });
    expect(await ready).toMatchObject({ keySet: false, sessionId: "s1" });
  });

  it("treats a repeated hello as a full reset and replays history, turn and pending", async () => {
    const { socket, log } = await connected();
    log.length = 0;
    const pending: AgentEvent = { type: "permission", id: "p1", tool: "run_command", detail: { kind: "command", command: "ls" } };
    socket.deliver({
      type: "hello",
      state: state({ sessionId: "s2", busy: true }),
      history: [{ type: "user", text: "b" }],
      turn: [{ type: "text", delta: "hi" }],
      pending: [pending],
    });
    expect(log).toEqual(["reset", "state:s2", "user", "text", "permission"]);
  });

  it("replays the login status a hello carries, after its history", async () => {
    const { socket, log } = await connected();
    log.length = 0;
    const login: AgentEvent = { type: "login", status: "waiting", code: "ABCD-EFGH", url: "http://localhost:3000/login?code=ABCD-EFGH" };
    socket.deliver({ type: "hello", state: state(), history: [{ type: "user", text: "b" }], turn: [], pending: [], login });
    expect(log).toEqual(["reset", "state:s1", "user", "login"]);
    log.length = 0;
    socket.deliver({ type: "hello", state: state(), history: [], turn: [], pending: [], login: null });
    expect(log).toEqual(["reset", "state:s1"]);
  });

  it("sends login and loginCancel", async () => {
    const { socket, client } = await connected();
    client.login();
    client.cancelLogin();
    expect(socket.sent).toEqual([{ type: "login" }, { type: "loginCancel" }]);
  });

  it("surfaces server errors as error events", async () => {
    const { socket, log } = await connected();
    socket.deliver({ type: "error", message: "Invalid set message" });
    expect(log.at(-1)).toBe("error:Invalid set message");
  });

  it("sends the protocol messages and refuses a provider without a model", async () => {
    const { socket, client, log } = await connected();
    client.prompt("hi");
    client.answer("p1", "always");
    client.interrupt();
    client.set({ view: "review" });
    client.set({ provider: "openai", model: "gpt-5" });
    client.set({ provider: "openai" });
    client.setKey("openai", "sk-test");
    client.resume("id1");
    client.clear();
    expect(socket.sent).toEqual([
      { type: "prompt", text: "hi" },
      { type: "permission", id: "p1", answer: "always" },
      { type: "interrupt" },
      { type: "set", view: "review" },
      { type: "set", provider: "openai", model: "gpt-5" },
      { type: "setKey", provider: "openai", key: "sk-test" },
      { type: "resume", id: "id1" },
      { type: "clear" },
    ]);
    expect(log.at(-1)).toBe("error:Provider and model must be set together.");
  });

  it("resolves sessions() on the next sessions message", async () => {
    const { socket, client } = await connected();
    const list = client.sessions();
    expect(socket.sent.at(-1)).toEqual({ type: "sessions" });
    socket.deliver({ type: "sessions", list: [{ id: "1", cwd: "/w", created: "c", title: "t" }] });
    expect(await list).toEqual([{ id: "1", cwd: "/w", created: "c", title: "t" }]);
  });

  it("reports a lost connection", async () => {
    const { socket, client, log } = await connected();
    const list = client.sessions();
    socket.onclose?.();
    await expect(list).rejects.toThrow("Disconnected");
    expect(log.at(-1)).toMatch(/^error:Disconnected from orthex/);
    client.prompt("x");
    expect(log.at(-1)).toBe("error:Not connected to orthex.");
  });
});

describe("WsClient.close", () => {
  it("closes the socket without reporting a disconnect", async () => {
    const socket = new FakeSocket() as FakeSocket & { closed?: boolean; close(): void };
    socket.close = () => {
      socket.closed = true;
      socket.onclose?.();
    };
    const client = new WsClient("ws://x/ws?token=t", () => socket as unknown as WebSocket);
    const log: string[] = [];
    client.onEvent((e) => log.push(e.type));
    const ready = client.connect();
    socket.deliver({ type: "hello", state: state(), history: [], turn: [], pending: [] });
    await ready;
    const list = client.sessions();
    client.close();
    expect(socket.closed).toBe(true);
    await expect(list).rejects.toThrow("Closed");
    expect(log).toEqual([]);
  });
});
