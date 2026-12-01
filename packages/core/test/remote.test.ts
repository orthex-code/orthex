import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config";
import { OrthexCore } from "../src/core";
import type { AgentEvent } from "../src/events";
import { createFakeModel, type FakeStep } from "../src/fake-model";
import { registerInstance } from "../src/instances";
import { ConnectError, ensureInstance, OrthexRemote, TurnCollector } from "../src/remote";
import { startServer } from "../src/server";

let home: string;
let cwd: string;
const saved: Record<string, string | undefined> = {};
const closers: Array<() => unknown> = [];

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-rem-"));
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-rem-cwd-"));
  fs.writeFileSync(path.join(cwd, "a.txt"), "v0");
  for (const k of ["ORTHEX_HOME", "ORTHEX_DEV_GATE", "ORTHEX_FAKE_MODEL"]) saved[k] = process.env[k];
  process.env.ORTHEX_HOME = home;
  process.env.ORTHEX_DEV_GATE = "1";
  delete process.env.ORTHEX_FAKE_MODEL;
});

afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of [home, cwd]) fs.rmSync(d, { recursive: true, force: true });
});

async function boot(steps: FakeStep[][]) {
  const core = new OrthexCore({ cwd, config: { ...loadConfig(), mode: "full" }, modelFactory: () => createFakeModel(steps) });
  await core.init();
  const s = await startServer({ core });
  closers.push(async () => {
    core.interrupt();
    await s.close();
  });
  return { core, s };
}

async function remoteOf(s: { port: number; token: string }) {
  const r = await OrthexRemote.connect({ port: s.port, token: s.token });
  closers.push(() => r.close());
  return r;
}

/** Answers every permission request it sees with `a` (a second window, like the user in the app). */
function autoAnswer(r: OrthexRemote, a: "yes" | "no") {
  return r.onEvent((e) => {
    if (e.type === "permission") r.answer(e.id, a);
  });
}

const edit = [{ tool: { name: "edit_file", input: { path: "a.txt", old_string: "v0", new_string: "v1" } } }];
const cmd = [{ tool: { name: "run_command", input: { command: 'node -e "console.log(7)"' } } }];

async function closedPort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = (srv.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  return port;
}

describe("OrthexRemote", () => {
  it("connects and gets the hello state", async () => {
    const { s } = await boot([[{ text: "hi" }]]);
    const r = await remoteOf(s);
    expect(r.state().cwd).toBe(cwd);
    expect(r.state().busy).toBe(false);
  });

  it("rejects a bad token or a closed port with an error that never shows the token", async () => {
    const { s } = await boot([[{ text: "hi" }]]);
    const bad = "f".repeat(64);
    const e1 = await OrthexRemote.connect({ port: s.port, token: bad }).catch((e: Error) => e);
    expect(e1).toBeInstanceOf(Error);
    expect((e1 as Error).message).toMatch(/401/);
    expect((e1 as Error).message).not.toContain(bad);
    const e2 = await OrthexRemote.connect({ port: await closedPort(), token: s.token }).catch((e: Error) => e);
    expect(e2).toBeInstanceOf(Error);
    expect((e2 as Error).message).not.toContain(s.token);
  });

  it("runTask with text only ends done(stop) with the text", async () => {
    const { s } = await boot([[{ text: "hello " }, { text: "there" }]]);
    const r = await remoteOf(s);
    const seen: AgentEvent[] = [];
    const res = await r.runTask("hi", { maxMode: "auto-edit", onEvent: (e) => seen.push(e) });
    expect(res).toEqual({ kind: "done", reason: "stop", text: "hello there", changed: [], commands: [], sessionId: r.state().sessionId });
    expect(seen[0]).toEqual({ type: "user", text: "hi" });
    expect(seen.at(-1)).toEqual({ type: "done", reason: "stop" });
  });

  it("an unanswered command (auto-edit cap) ends waiting; the turn keeps running", async () => {
    const { core, s } = await boot([cmd, [{ text: "ok" }]]);
    const r = await remoteOf(s);
    const res = await r.runTask("run it", { maxMode: "auto-edit", permissionTimeoutMs: 200 });
    expect(res).toEqual({ kind: "waiting", tool: "run_command", summary: 'node -e "console.log(7)"' });
    expect(core.state().busy).toBe(true);
    expect(core.pending()).toHaveLength(1);
  });

  it("an unanswered edit (ask cap) ends waiting with the path; the core stays busy", async () => {
    const { core, s } = await boot([edit, [{ text: "ok" }]]);
    const r = await remoteOf(s);
    const res = await r.runTask("edit it", { maxMode: "ask", permissionTimeoutMs: 200 });
    expect(res).toEqual({ kind: "waiting", tool: "edit_file", summary: "a.txt" });
    expect(core.state().busy).toBe(true);
    expect(fs.readFileSync(path.join(cwd, "a.txt"), "utf8")).toBe("v0");
  });

  it("an edit approved from a second window ends done with the changed path", async () => {
    const write = [{ tool: { name: "write_file", input: { path: "dir/b.txt", content: "x" } } }];
    const { s } = await boot([edit, write, [{ tool: { name: "edit_file", input: { path: "a.txt", old_string: "v1", new_string: "v2" } } }], [{ text: "done" }]]);
    const r = await remoteOf(s);
    const other = await remoteOf(s);
    autoAnswer(other, "yes");
    const res = await r.runTask("edit it", { maxMode: "ask", permissionTimeoutMs: 5000 });
    expect(res).toMatchObject({ kind: "done", reason: "stop", text: "done", changed: ["a.txt", "dir/b.txt"], commands: [] });
    expect(fs.readFileSync(path.join(cwd, "a.txt"), "utf8")).toBe("v2");
  });

  it("a declined edit is not listed as changed", async () => {
    const { s } = await boot([edit, [{ text: "ok" }]]);
    const r = await remoteOf(s);
    const other = await remoteOf(s);
    autoAnswer(other, "no");
    const res = await r.runTask("edit it", { maxMode: "ask", permissionTimeoutMs: 5000 });
    expect(res).toMatchObject({ kind: "done", reason: "stop", changed: [] });
  });

  it("a command approved from a second window is listed with its result", async () => {
    const failing = [{ tool: { name: "run_command", input: { command: 'node -e "process.exit(3)"' } } }];
    const { s } = await boot([cmd, failing, [{ text: "ran" }]]);
    const r = await remoteOf(s);
    const other = await remoteOf(s);
    autoAnswer(other, "yes");
    const res = await r.runTask("run it", { maxMode: "auto-edit", permissionTimeoutMs: 5000 });
    if (res.kind !== "done") throw new Error(JSON.stringify(res));
    expect(res.commands).toHaveLength(2);
    expect(res.commands[0]!.ok).toBe(true);
    expect(res.commands[0]!.summary).toMatch(/^run /);
    expect(res.commands[1]!.ok).toBe(false);
  });

  it("a second task while the core is busy ends busy (another connection or the same one after waiting)", async () => {
    const { s } = await boot([cmd, [{ text: "ok" }]]);
    const r = await remoteOf(s);
    const first = await r.runTask("run it", { maxMode: "auto-edit", permissionTimeoutMs: 100 });
    expect(first.kind).toBe("waiting");
    const other = await remoteOf(s);
    expect(await other.runTask("again", { maxMode: "auto-edit" })).toEqual({ kind: "busy" });
    expect(await r.runTask("again", { maxMode: "auto-edit" })).toEqual({ kind: "busy" });
  });

  it("ignores events of a turn already running when a task is busy", async () => {
    const { s } = await boot([cmd, [{ text: "first turn text" }]]);
    const r = await remoteOf(s);
    const other = await remoteOf(s);
    expect((await r.runTask("run it", { maxMode: "auto-edit", permissionTimeoutMs: 100 })).kind).toBe("waiting");
    const seen: AgentEvent[] = [];
    const busy = other.runTask("again", { maxMode: "auto-edit", onEvent: (e) => seen.push(e) });
    expect(await busy).toEqual({ kind: "busy" });
    expect(seen).toEqual([]);
  });

  it("abort sends an interrupt and ends done(interrupted)", async () => {
    const { core, s } = await boot([cmd, [{ text: "ok" }]]);
    const r = await remoteOf(s);
    const ac = new AbortController();
    const off = r.onEvent((e) => {
      if (e.type === "permission") ac.abort();
    });
    const res = await r.runTask("run it", { maxMode: "auto-edit", signal: ac.signal, permissionTimeoutMs: 5000 });
    off();
    expect(res).toMatchObject({ kind: "done", reason: "interrupted" });
    await vi.waitFor(() => expect(core.state().busy).toBe(false));
  });

  it("an already aborted signal never sends the prompt", async () => {
    const { core, s } = await boot([[{ text: "hi" }]]);
    const r = await remoteOf(s);
    const ac = new AbortController();
    ac.abort();
    const res = await r.runTask("hi", { maxMode: "auto-edit", signal: ac.signal });
    expect(res).toMatchObject({ kind: "done", reason: "interrupted", text: "" });
    expect(core.history()).toEqual([]);
  });

  it("losing the connection mid-task ends error", async () => {
    const { s } = await boot([cmd, [{ text: "ok" }]]);
    const r = await remoteOf(s);
    const off = r.onEvent((e) => {
      if (e.type === "permission") void s.close();
    });
    const res = await r.runTask("run it", { maxMode: "auto-edit", permissionTimeoutMs: 5000 });
    off();
    expect(res).toEqual({ kind: "error", message: "Lost connection to Orthex." });
  });
});

describe("ensureInstance", () => {
  it("removes a stale instance file, starts locally and opens the browser once", async () => {
    const port = await closedPort();
    const unregister = registerInstance({ cwd, port, token: "a".repeat(64), desktop: false });
    closers.push(unregister);
    const file = path.join(home, "instances", `${process.pid}-${port}.json`);
    expect(fs.existsSync(file)).toBe(true);
    const openBrowser = vi.fn();
    let local: Awaited<ReturnType<typeof boot>>["s"] | undefined;
    const startLocal = vi.fn(async () => {
      local = (await boot([[{ text: "hi" }]])).s;
      return local;
    });
    const inst = await ensureInstance({ cwd, openBrowser, startLocal });
    closers.push(() => inst.close());
    expect(fs.existsSync(file)).toBe(false);
    expect(startLocal).toHaveBeenCalledTimes(1);
    expect(openBrowser).toHaveBeenCalledTimes(1);
    expect(openBrowser).toHaveBeenCalledWith(local!.url);
    expect(inst.started).toBe(true);
    expect(inst.url).toBe(local!.url);
    expect(inst.remote.state().cwd).toBe(cwd);
    const res = await inst.remote.runTask("hi", { maxMode: "auto-edit" });
    expect(res).toMatchObject({ kind: "done", reason: "stop", text: "hi" });
    await inst.close();
    // The started local server is closed too.
    await expect(OrthexRemote.connect({ port: local!.port, token: local!.token, timeoutMs: 1000 })).rejects.toThrow();
  });

  it("a registered server that rejects the token (pid reuse) is stale: removed and started locally", async () => {
    const { s: other } = await boot([[{ text: "other" }]]);
    closers.push(registerInstance({ cwd, port: other.port, token: "b".repeat(64), desktop: false }));
    const file = path.join(home, "instances", `${process.pid}-${other.port}.json`);
    const openBrowser = vi.fn();
    const startLocal = vi.fn(async () => (await boot([[{ text: "hi" }]])).s);
    const inst = await ensureInstance({ cwd, openBrowser, startLocal });
    closers.push(() => inst.close());
    expect(fs.existsSync(file)).toBe(false);
    expect(startLocal).toHaveBeenCalledTimes(1);
    expect(openBrowser).toHaveBeenCalledTimes(1);
    expect(inst.started).toBe(true);
  });

  it("a registered server that accepts but never upgrades is kept: no second core, a not-responding error", async () => {
    const sockets = new Set<net.Socket>();
    const hang = net.createServer((sock) => {
      sockets.add(sock);
      sock.on("error", () => {});
    });
    await new Promise<void>((resolve) => hang.listen(0, "127.0.0.1", resolve));
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          for (const sock of sockets) sock.destroy();
          hang.close(() => resolve());
        }),
    );
    const port = (hang.address() as net.AddressInfo).port;
    closers.push(registerInstance({ cwd, port, token: "c".repeat(64), desktop: false }));
    const file = path.join(home, "instances", `${process.pid}-${port}.json`);
    const openBrowser = vi.fn();
    const startLocal = vi.fn();
    const err = await ensureInstance({ cwd, openBrowser, startLocal, connectTimeoutMs: 100, retryTimeoutMs: 150 }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("Orthex for this folder is running but not responding. Try again in a moment.");
    expect((err as Error).message).not.toContain("c".repeat(64));
    expect(fs.existsSync(file)).toBe(true);
    expect(startLocal).not.toHaveBeenCalled();
    expect(openBrowser).not.toHaveBeenCalled();
    expect(sockets.size).toBe(2); // the first attempt and the one retry
  });

  it("classifies connect failures without the token", async () => {
    const { s } = await boot([[{ text: "hi" }]]);
    const bad = "d".repeat(64);
    const rejected = await OrthexRemote.connect({ port: s.port, token: bad }).catch((e: unknown) => e);
    expect(rejected).toBeInstanceOf(ConnectError);
    expect(rejected).toMatchObject({ reason: "rejected", status: 401 });
    const refused = await OrthexRemote.connect({ port: await closedPort(), token: bad }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ reason: "refused", code: "ECONNREFUSED" });
    expect(JSON.stringify(refused) + String(refused)).not.toContain(bad);
  });

  it("starts locally when no instance is registered for the cwd", async () => {
    const openBrowser = vi.fn();
    const startLocal = vi.fn(async () => (await boot([[{ text: "hi" }]])).s);
    const inst = await ensureInstance({ cwd, openBrowser, startLocal });
    closers.push(() => inst.close());
    expect(inst.started).toBe(true);
    expect(openBrowser).toHaveBeenCalledTimes(1);
  });

  it("attaches to a live instance without starting or opening a browser", async () => {
    const { s } = await boot([[{ text: "attached" }]]);
    closers.push(registerInstance({ cwd, port: s.port, token: s.token, desktop: false }));
    const openBrowser = vi.fn();
    const startLocal = vi.fn();
    const inst = await ensureInstance({ cwd, openBrowser, startLocal });
    closers.push(() => inst.close());
    expect(inst.started).toBe(false);
    expect(inst.url).toBe(s.url);
    expect(startLocal).not.toHaveBeenCalled();
    expect(openBrowser).not.toHaveBeenCalled();
    expect(await inst.remote.runTask("hi", { maxMode: "auto-edit" })).toMatchObject({ kind: "done", text: "attached" });
    await inst.close();
    // Closing an attached instance leaves the server running.
    const again = await remoteOf(s);
    expect(again.state().cwd).toBe(cwd);
  });

  it("attaches to the core openDesktop returns, without starting, opening a browser or owning it", async () => {
    const { s } = await boot([[{ text: "desktop" }]]);
    const openBrowser = vi.fn();
    const startLocal = vi.fn();
    const openDesktop = vi.fn(async () => ({ port: s.port, token: s.token }));
    const inst = await ensureInstance({ cwd, openBrowser, startLocal, openDesktop });
    closers.push(() => inst.close());
    expect(openDesktop).toHaveBeenCalledTimes(1);
    expect(inst.started).toBe(false);
    expect(inst.url).toBe(s.url);
    expect(startLocal).not.toHaveBeenCalled();
    expect(openBrowser).not.toHaveBeenCalled();
    expect(await inst.remote.runTask("hi", { maxMode: "auto-edit" })).toMatchObject({ kind: "done", text: "desktop" });
    await inst.close();
    expect((await remoteOf(s)).state().cwd).toBe(cwd);
  });

  it("starts locally when openDesktop returns nothing, and skips it when an instance is attached", async () => {
    const openBrowser = vi.fn();
    const openDesktop = vi.fn(async () => undefined);
    const startLocal = vi.fn(async () => (await boot([[{ text: "hi" }]])).s);
    const inst = await ensureInstance({ cwd, openBrowser, startLocal, openDesktop });
    closers.push(() => inst.close());
    expect(openDesktop).toHaveBeenCalledTimes(1);
    expect(inst.started).toBe(true);

    const { s } = await boot([[{ text: "attached" }]]);
    closers.push(registerInstance({ cwd, port: s.port, token: s.token, desktop: false }));
    const again = vi.fn(async () => undefined);
    const inst2 = await ensureInstance({ cwd, openBrowser, startLocal: vi.fn(), openDesktop: again });
    closers.push(() => inst2.close());
    expect(again).not.toHaveBeenCalled();
    expect(inst2.started).toBe(false);
  });
});

describe("TurnCollector", () => {
  it("collects text, changed files, commands and the last error", () => {
    const t = new TurnCollector();
    for (const e of [
      { type: "text", delta: "hi " },
      { type: "tool_start", id: "1", name: "edit_file", summary: "edit a.ts" },
      { type: "tool_end", id: "1", ok: true, summary: "edit a.ts (+1 −1)" },
      { type: "tool_start", id: "2", name: "write_file", summary: "write b.ts" },
      { type: "tool_end", id: "2", ok: false, summary: "write b.ts failed" },
      { type: "tool_start", id: "3", name: "run_command", summary: "run npm test" },
      { type: "tool_end", id: "3", ok: true, summary: "run npm test (exit 0)" },
      { type: "error", message: "boom" },
      { type: "text", delta: "there" },
    ] as AgentEvent[]) {
      t.feed(e);
    }
    expect(t.text).toBe("hi there");
    expect(t.changed).toEqual(["a.ts"]);
    expect(t.commands).toEqual([{ summary: "run npm test (exit 0)", ok: true }]);
    expect(t.error).toBe("boom");
  });
});
