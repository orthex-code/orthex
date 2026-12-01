import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import { OrthexCore } from "../src/core";
import { createFakeModel, type FakeStep } from "../src/fake-model";
import { startServer } from "../src/server";

let home: string;
let cwd: string;
let ui: string;
const saved: Record<string, string | undefined> = {};
const closers: Array<() => Promise<void>> = [];

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-srv-"));
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-srv-cwd-"));
  ui = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-srv-ui-"));
  fs.writeFileSync(path.join(ui, "index.html"), "<h1>ui</h1>");
  fs.writeFileSync(path.join(ui, "app.js"), "1");
  fs.writeFileSync(path.join(cwd, "a.txt"), "old");
  for (const k of ["ORTHEX_HOME", "ORTHEX_DEV_GATE", "ORTHEX_FAKE_MODEL"]) saved[k] = process.env[k];
  process.env.ORTHEX_HOME = home;
  process.env.ORTHEX_DEV_GATE = "1";
  delete process.env.ORTHEX_FAKE_MODEL;
});

afterEach(async () => {
  for (const c of closers.splice(0)) await c();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of [home, cwd, ui]) fs.rmSync(d, { recursive: true, force: true });
});

async function boot(steps: FakeStep[][] = [[{ text: "hi" }]], withUi = true) {
  const core = new OrthexCore({ cwd, modelFactory: () => createFakeModel(steps) });
  await core.init();
  const s = await startServer({ core, ...(withUi && { uiDir: ui }) });
  closers.push(() => s.close());
  return { core, s };
}

function req(port: number, p: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; type?: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: p, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, type: res.headers["content-type"], headers: res.headers }));
    });
    r.on("error", reject);
    r.end();
  });
}

type Msg = { type: string; [k: string]: unknown };
function connect(port: number, token: string | undefined, origin: string | null = `http://127.0.0.1:${port}`, host?: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws${token ? `?token=${token}` : ""}`, {
    headers: { ...(origin && { origin }), ...(host && { host }) },
  });
  const msgs: Msg[] = [];
  const waiters: Array<() => void> = [];
  ws.on("message", (d) => {
    msgs.push(JSON.parse(String(d)));
    for (const w of waiters.splice(0)) w();
  });
  const until = (pred: (m: Msg[]) => boolean) =>
    new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timeout: " + JSON.stringify(msgs))), 5000);
      const check = () => {
        if (pred(msgs)) {
          clearTimeout(t);
          resolve();
        } else waiters.push(check);
      };
      check();
    });
  const open = new Promise<void>((resolve, reject) => {
    ws.on("open", () => resolve());
    ws.on("error", reject);
    ws.on("unexpected-response", (_r, res) => reject(new Error(`status ${res.statusCode}`)));
  });
  open.catch(() => undefined);
  return { ws, msgs, until, open };
}

const isEv = (t: string) => (m: Msg[]) => m.some((x) => x.type === "event" && (x.event as { type: string }).type === t);

describe("server", () => {
  it("API needs the token", async () => {
    const { s } = await boot();
    expect((await req(s.port, "/api/state")).status).toBe(401);
    expect((await req(s.port, "/api/state?token=" + "0".repeat(64))).status).toBe(401);
    expect((await req(s.port, "/api/state?token=short")).status).toBe(401);
    const ok = await req(s.port, "/api/state", { "x-orthex-token": s.token });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body).cwd).toBe(cwd);
    expect((await req(s.port, `/api/state?token=${s.token}`)).status).toBe(200);
    expect(s.url).toBe(`http://127.0.0.1:${s.port}/?token=${s.token}`);
  });

  it("rejects a foreign Host header on static and API", async () => {
    const { s } = await boot();
    expect((await req(s.port, "/", { host: "evil.com" })).status).toBe(403);
    expect((await req(s.port, "/api/state", { host: "evil.com", "x-orthex-token": s.token })).status).toBe(403);
    expect((await req(s.port, "/", { host: `localhost:${s.port}` })).status).toBe(200);
  });

  it("serves static files with types, confines paths, and falls back without a uiDir", async () => {
    const { s } = await boot();
    const idx = await req(s.port, "/");
    expect(idx.status).toBe(200);
    expect(idx.body).toBe("<h1>ui</h1>");
    expect(idx.type).toMatch(/text\/html/);
    expect((await req(s.port, "/app.js")).type).toMatch(/javascript/);
    expect((await req(s.port, "/missing.css")).status).toBe(404);
    const secret = fs.readFileSync(path.join(cwd, "a.txt"), "utf8");
    const dir = encodeURIComponent(path.basename(cwd));
    for (const p of [`/..%2f${dir}%2fa.txt`, `/%2e%2e/${dir}/a.txt`, `/..%5c${dir}%5ca.txt`, `/..%2f..%2fetc/passwd`]) {
      const r = await req(s.port, p);
      expect(r.status, p).toBe(404);
      expect(r.body).not.toBe(secret);
    }
    expect(idx.headers["referrer-policy"]).toBe("no-referrer");
    expect(idx.headers["content-security-policy"]).toBe("frame-ancestors 'none'; frame-src 'none'");
    const b = await boot(undefined, false);
    const r = await req(b.s.port, "/");
    expect(r.body).toContain("Orthex UI not built");
    expect(r.type).toMatch(/text\/plain/);
  });

  it("rejects WS without a token, with a bad token, and with a foreign or missing Origin", async () => {
    const { s } = await boot();
    await expect(connect(s.port, undefined).open).rejects.toThrow(/401/);
    await expect(connect(s.port, "f".repeat(64)).open).rejects.toThrow(/401/);
    await expect(connect(s.port, s.token, "http://evil.com").open).rejects.toThrow(/403/);
    await expect(connect(s.port, s.token, null).open).rejects.toThrow(/403/);
    await expect(connect(s.port, s.token, undefined, "evil.com").open).rejects.toThrow(/403/);
  });

  it("sends hello first, runs a prompt, and never echoes keys", async () => {
    const { s } = await boot();
    const c = connect(s.port, s.token);
    await c.open;
    await c.until((m) => m.length >= 1);
    expect(c.msgs[0]).toMatchObject({ type: "hello", turn: [], pending: [], history: [] });
    c.ws.send(JSON.stringify({ type: "prompt", text: "yo" }));
    await c.until(isEv("done"));
    const evs = c.msgs.filter((m) => m.type === "event").map((m) => (m.event as { type: string }).type);
    expect(evs).toEqual(["user", "text", "done"]);
    c.ws.send(JSON.stringify({ type: "setKey", provider: "openai", key: "sk-test-secret" }));
    c.ws.send(JSON.stringify({ type: "sessions" }));
    await c.until((m) => m.some((x) => x.type === "sessions"));
    expect(JSON.stringify(c.msgs)).not.toContain("sk-test-secret");
    c.ws.close();
  });

  it("a prompt with maxMode caps the turn; an invalid maxMode is an error and the socket stays open", async () => {
    const core = new OrthexCore({
      cwd,
      config: { ...loadConfig(), mode: "full" },
      modelFactory: () => createFakeModel([[{ tool: { name: "run_command", input: { command: 'node -e "1"' } } }], [{ text: "ok" }]]),
    });
    await core.init();
    const s = await startServer({ core });
    closers.push(() => s.close());
    const c = connect(s.port, s.token);
    await c.open;
    c.ws.send(JSON.stringify({ type: "prompt", text: "x", maxMode: "bogus" }));
    await c.until((m) => m.some((x) => x.type === "error"));
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    expect(core.state().busy).toBe(false);
    c.ws.send(JSON.stringify({ type: "prompt", text: "x", maxMode: "auto-edit" }));
    await c.until(isEv("permission"));
    expect(core.state().turnMaxMode).toBe("auto-edit");
    const perm = c.msgs.find((x) => x.type === "event" && (x.event as { type: string }).type === "permission") as unknown as { event: { id: string } };
    c.ws.send(JSON.stringify({ type: "permission", id: perm.event.id, answer: "no" }));
    await c.until(isEv("done"));
    c.ws.close();
  });

  it("reconnect mid-turn: hello carries the turn and pending, and answering completes it", async () => {
    const { s } = await boot([
      [{ tool: { name: "edit_file", input: { path: "a.txt", old_string: "old", new_string: "new" } } }],
      [{ text: "done" }],
    ]);
    const a = connect(s.port, s.token);
    await a.open;
    a.ws.send(JSON.stringify({ type: "prompt", text: "edit" }));
    await a.until(isEv("permission"));
    a.ws.close();
    const b = connect(s.port, s.token);
    await b.open;
    await b.until((m) => m.length >= 1);
    const hello = b.msgs[0] as unknown as { turn: Array<{ type: string }>; pending: Array<{ id: string }>; state: { busy: boolean } };
    expect(hello.state.busy).toBe(true);
    expect(hello.turn.map((e) => e.type)).toEqual(expect.arrayContaining(["tool_start", "permission"]));
    expect(hello.pending).toHaveLength(1);
    b.ws.send(JSON.stringify({ type: "permission", id: hello.pending[0].id, answer: "yes" }));
    await b.until(isEv("done"));
    expect(fs.readFileSync(path.join(cwd, "a.txt"), "utf8")).toBe("new");
    b.ws.close();
  });

  it("bad JSON, unknown type and core errors give error messages and keep the socket open", async () => {
    const { s } = await boot();
    const c = connect(s.port, s.token);
    await c.open;
    c.ws.send("not json{");
    c.ws.send(JSON.stringify({ type: "bogus" }));
    c.ws.send(JSON.stringify({ type: "resume", id: "nope" }));
    c.ws.send(JSON.stringify({ type: "set", mode: "nonsense" }));
    await c.until((m) => m.filter((x) => x.type === "error").length >= 4);
    expect(c.msgs.filter((x) => x.type === "error").map((x) => x.message)).toContain("Unknown session");
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    c.ws.close();
  });

  it("broadcasts state changes to all sockets", async () => {
    const { s } = await boot();
    const a = connect(s.port, s.token);
    const b = connect(s.port, s.token);
    await Promise.all([a.open, b.open]);
    a.ws.send(JSON.stringify({ type: "set", view: "read" }));
    await b.until((m) => m.some((x) => x.type === "state" && (x.state as { view: string }).view === "read"));
    a.ws.close();
    b.ws.close();
  });

  it("login: a WS login starts the core's login, events are broadcast, hello carries the status, loginCancel cancels", async () => {
    const loginFn = async (o: { signal?: AbortSignal; onCode: (c: { code: string; url: string; expiresIn: number }) => void }) => {
      o.onCode({ code: "ABCD-EFGH", url: "http://localhost:3000/login?code=ABCD-EFGH", expiresIn: 600 });
      await new Promise<void>((r) => o.signal?.addEventListener("abort", () => r(), { once: true }));
      return { ok: false as const, reason: "Login cancelled." };
    };
    const core = new OrthexCore({ cwd, modelFactory: () => createFakeModel([[{ text: "hi" }]]), loginFn });
    await core.init();
    const s = await startServer({ core, uiDir: ui });
    closers.push(() => s.close());
    const a = connect(s.port, s.token);
    const b = connect(s.port, s.token);
    await Promise.all([a.open, b.open]);
    await a.until((m) => m.length >= 1);
    expect(a.msgs[0]).toMatchObject({ type: "hello", login: null });
    a.ws.send(JSON.stringify({ type: "login" }));
    const waiting = { type: "login", status: "waiting", code: "ABCD-EFGH", url: "http://localhost:3000/login?code=ABCD-EFGH" };
    await b.until((m) => m.some((x) => x.type === "event" && JSON.stringify(x.event) === JSON.stringify(waiting)));
    const c = connect(s.port, s.token);
    await c.open;
    await c.until((m) => m.length >= 1);
    expect(c.msgs[0]).toMatchObject({ type: "hello", login: waiting, turn: [], history: [] });
    a.ws.send(JSON.stringify({ type: "loginCancel" }));
    await b.until((m) => m.some((x) => x.type === "event" && (x.event as { status?: string }).status === "failed"));
    expect(core.loginStatus()).toEqual({ type: "login", status: "failed", reason: "Login cancelled." });
    for (const x of [a, b, c]) x.ws.close();
  });

  it("close() frees the port", async () => {
    const { s } = await boot();
    const c = connect(s.port, s.token);
    await c.open;
    await s.close();
    await new Promise<void>((resolve, reject) => {
      const srv = net.createServer();
      srv.once("error", reject);
      srv.listen(s.port, "127.0.0.1", () => srv.close(() => resolve()));
    });
  });
});

describe("remote mode (live demo sandbox)", () => {
  const TOKEN = "r".repeat(64);
  const ORIGIN = "https://orthex.example";

  async function bootRemote(onSockets?: (n: number) => void) {
    const core = new OrthexCore({ cwd, modelFactory: () => createFakeModel([[{ text: "hi" }]]) });
    await core.init();
    const s = await startServer({ core, remote: { token: TOKEN, origin: ORIGIN, onSockets } });
    closers.push(() => s.close());
    return s;
  }

  function open(port: number, headers: Record<string, string>, token = TOKEN): Promise<{ ws?: WebSocket; status?: number; first?: unknown }> {
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`, { headers });
      ws.on("unexpected-response", (_req, res) => resolve({ status: res.statusCode }));
      ws.on("message", (d) => resolve({ ws, first: JSON.parse(String(d)) }));
      ws.on("error", () => {});
    });
  }

  it("refuses a short token or a bad origin", async () => {
    const core = new OrthexCore({ cwd, modelFactory: () => createFakeModel([]) });
    await expect(startServer({ core, remote: { token: "short", origin: ORIGIN } })).rejects.toThrow(/token/);
    await expect(startServer({ core, remote: { token: TOKEN, origin: "*" } })).rejects.toThrow(/origin/);
  });

  it("accepts any Host but only the configured Origin and token", async () => {
    const counts: number[] = [];
    const s = await bootRemote((n) => counts.push(n));
    const ok = await open(s.port, { host: "3000-abc.e2b.app", origin: ORIGIN });
    expect((ok.first as { type: string }).type).toBe("hello");
    expect((await open(s.port, { host: "3000-abc.e2b.app", origin: "https://evil.example" })).status).toBe(403);
    expect((await open(s.port, { host: "3000-abc.e2b.app", origin: ORIGIN }, "x".repeat(64))).status).toBe(401);
    ok.ws!.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(counts).toEqual([1, 0]);
  });

  it("refuses wallet login messages", async () => {
    const s = await bootRemote();
    const { ws } = await open(s.port, { host: "x", origin: ORIGIN });
    const reply = new Promise((r) => ws!.once("message", (d) => r(JSON.parse(String(d)))));
    ws!.send(JSON.stringify({ type: "login" }));
    expect(await reply).toEqual({ type: "error", message: "Wallet login is done on the website for the live demo" });
    ws!.close();
  });
});
