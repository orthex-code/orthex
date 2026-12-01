import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listInstances } from "@orthex/core";
import { FOLDER_IN_USE_TEXT, FolderInUseError, SessionManager, type SessionFactory } from "../src/session";

let tmp: string;
let project: string;
let saved: string | undefined;

beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "orthex-sess-")));
  project = path.join(tmp, "proj");
  fs.mkdirSync(project);
  saved = process.env.ORTHEX_HOME;
  process.env.ORTHEX_HOME = path.join(tmp, "nh");
});

afterEach(() => {
  if (saved === undefined) delete process.env.ORTHEX_HOME;
  else process.env.ORTHEX_HOME = saved;
  fs.rmSync(tmp, { recursive: true, force: true });
});

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

/** A fake core + server: a new port per start; records which folders were closed. */
function fakeFactory() {
  let port = 41000;
  const closed: string[] = [];
  const factory = vi.fn<SessionFactory>(async (cwd) => {
    const p = port++;
    return { port: p, token: `tok${p}`, url: `http://127.0.0.1:${p}/?token=tok${p}`, close: async () => void closed.push(cwd) };
  });
  return { factory, closed };
}

describe("SessionManager", () => {
  it("opens one session per folder, whatever the spelling, and registers it as a desktop instance", async () => {
    const { factory } = fakeFactory();
    const m = new SessionManager(factory);
    const [first, second] = await Promise.all([m.open(project), m.open(project.replace(/\\/g, "/") + "/")]);
    const third = await m.open(path.join(project, "..", "proj"));
    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory).toHaveBeenCalledWith(project);
    expect(second.url).toBe(first.url);
    expect(third.url).toBe(first.url);
    expect(m.list()).toEqual([project]);
    expect(listInstances()).toEqual([{ pid: process.pid, cwd: project, port: 41000, token: "tok41000", desktop: true }]);
    await m.closeAll();
  });

  it("close stops the session and unregisters it; a later open starts a new one", async () => {
    const { factory, closed } = fakeFactory();
    const m = new SessionManager(factory);
    await m.open(project);
    await m.close(project + path.sep);
    expect(closed).toEqual([project]);
    expect(listInstances()).toEqual([]);
    expect(m.list()).toEqual([]);
    const again = await m.open(project);
    expect(again.url).toContain(":41001/");
    await m.closeAll();
  });

  it("closeAll closes every folder", async () => {
    const other = path.join(tmp, "other");
    fs.mkdirSync(other);
    const { factory, closed } = fakeFactory();
    const m = new SessionManager(factory);
    await m.open(project);
    await m.open(other);
    expect(listInstances()).toHaveLength(2);
    await m.closeAll();
    expect(closed.sort()).toEqual([other, project].sort());
    expect(listInstances()).toEqual([]);
    expect(m.list()).toEqual([]);
  });

  it("refuses a folder another live process has open, without starting a core", async () => {
    // Another live process (this test's parent) registered the folder, under another spelling.
    const dir = path.join(process.env.ORTHEX_HOME!, "instances");
    fs.mkdirSync(dir, { recursive: true });
    const other = { pid: process.ppid, cwd: project.replace(/\\/g, "/") + "/", port: 42000, token: "x", desktop: false };
    fs.writeFileSync(path.join(dir, `${process.ppid}-42000.json`), JSON.stringify(other));
    const { factory } = fakeFactory();
    const m = new SessionManager(factory);
    const err = await m.open(project).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FolderInUseError);
    expect((err as Error).message).toBe("This folder is already open in Orthex (another window, the CLI or MCP).");
    expect(FOLDER_IN_USE_TEXT).toBe((err as Error).message);
    expect(factory).not.toHaveBeenCalled();
    expect(m.list()).toEqual([]);
    // Once that process is gone (its file removed), the folder opens.
    fs.rmSync(path.join(dir, `${process.ppid}-42000.json`));
    expect((await m.open(project)).url).toContain("127.0.0.1");
    await m.closeAll();
  });

  it("refuses folders that are missing, and a failed start can be retried", async () => {
    const { factory } = fakeFactory();
    const m = new SessionManager(factory);
    await expect(m.open(path.join(tmp, "missing"))).rejects.toThrow(/existing folder/);
    factory.mockRejectedValueOnce(new Error("port in use"));
    await expect(m.open(project)).rejects.toThrow("port in use");
    expect(m.list()).toEqual([]);
    expect(listInstances()).toEqual([]);
    expect((await m.open(project)).url).toContain("127.0.0.1");
    await m.closeAll();
  });

  it("closeAll waits for a close nobody awaited (a window's closed handler)", async () => {
    const d = deferred();
    const m = new SessionManager(async () => ({ port: 1, token: "t", url: "u", close: () => d.promise }));
    await m.open(project);
    void m.close(project);
    let done = false;
    const all = m.closeAll().then(() => (done = true));
    await tick();
    expect(done).toBe(false);
    d.resolve();
    await all;
    expect(done).toBe(true);
  });

  it("a reopen waits for the folder's close to finish (never two cores at once)", async () => {
    const d = deferred();
    const factory = vi.fn<SessionFactory>(async () => ({ port: 1, token: "t", url: "u", close: () => d.promise }));
    const m = new SessionManager(factory);
    await m.open(project);
    void m.close(project);
    const reopened = m.open(project);
    await tick();
    expect(factory).toHaveBeenCalledTimes(1);
    d.resolve();
    await reopened;
    expect(factory).toHaveBeenCalledTimes(2);
    await m.closeAll();
  });

  it("close during a start stops the session once it is up and unregisters it", async () => {
    const started = deferred();
    const closed = vi.fn(async () => {});
    const m = new SessionManager(async () => {
      await started.promise;
      return { port: 2, token: "t", url: "u2", close: closed };
    });
    const opening = m.open(project);
    const closing = m.close(project);
    started.resolve();
    await expect(opening).resolves.toEqual({ url: "u2" });
    await closing;
    expect(closed).toHaveBeenCalledTimes(1);
    expect(listInstances()).toEqual([]);
    expect(m.list()).toEqual([]);
  });

  it("closeAll during a start waits for it and closes it", async () => {
    const started = deferred();
    const closed = vi.fn(async () => {});
    const m = new SessionManager(async () => {
      await started.promise;
      return { port: 3, token: "t", url: "u3", close: closed };
    });
    void m.open(project);
    const all = m.closeAll();
    started.resolve();
    await all;
    expect(closed).toHaveBeenCalledTimes(1);
    expect(listInstances()).toEqual([]);
    expect(m.list()).toEqual([]);
  });

  it("close of a folder that is not open is a no-op", async () => {
    const m = new SessionManager(fakeFactory().factory);
    await expect(m.close(project)).resolves.toBeUndefined();
  });
});
