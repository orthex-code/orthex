import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerInstance, type DesktopFile } from "@orthex/core";
import { desktopExe, launchDesktop } from "../src/desktop-launch";

let home: string;
let project: string;
let exe: string;
const savedHome = process.env.ORTHEX_HOME;
const unregister: (() => void)[] = [];

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-dl-home-"));
  project = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-dl-proj-"));
  exe = path.join(home, "Orthex.exe");
  fs.writeFileSync(exe, "");
  process.env.ORTHEX_HOME = home;
});

afterEach(() => {
  for (const u of unregister.splice(0)) u();
  if (savedHome === undefined) delete process.env.ORTHEX_HOME;
  else process.env.ORTHEX_HOME = savedHome;
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(project, { recursive: true, force: true });
});

const file = (over: Partial<DesktopFile> = {}): DesktopFile => ({ exe, version: "0.1.0", lastFolder: null, ...over });

type Call = { cmd: string; args: string[]; opts: Record<string, unknown>; unref: number };

/** A spawn that records its call and runs `then` with the fake child. */
function fakeSpawn(then: (child: EventEmitter) => void = () => {}): { spawn: typeof spawn; calls: Call[] } {
  const calls: Call[] = [];
  const fn = ((cmd: string, args: string[], opts: Record<string, unknown>) => {
    const call: Call = { cmd, args, opts, unref: 0 };
    calls.push(call);
    const child = Object.assign(new EventEmitter(), { pid: 4242, unref: () => void call.unref++ });
    then(child);
    return child;
  }) as unknown as typeof spawn;
  return { spawn: fn, calls };
}

/** now/sleep that advance a fake clock instead of waiting. */
function fakeClock(): { now: () => number; sleep: (ms: number) => Promise<void>; slept: () => number } {
  let t = 1_000;
  const start = t;
  return { now: () => t, sleep: async (ms) => void (t += ms), slept: () => t - start };
}

const register = (cwd: string, port: number, desktop: boolean): void => {
  unregister.push(registerInstance({ cwd, port, token: "tok", desktop }));
};

describe("desktopExe", () => {
  it("is the exe when it is an absolute path to an existing file", () => {
    expect(desktopExe(file())).toBe(exe);
  });

  it("is undefined for no file, a missing exe, a relative exe or a folder", () => {
    expect(desktopExe(null)).toBeUndefined();
    expect(desktopExe(file({ exe: path.join(home, "gone.exe") }))).toBeUndefined();
    expect(desktopExe(file({ exe: "Orthex.exe" }))).toBeUndefined();
    expect(desktopExe(file({ exe: home }))).toBeUndefined();
    expect(desktopExe(file({ exe: "" }))).toBeUndefined();
  });
});

describe("launchDesktop", () => {
  const savedEnv = { ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE, NODE_OPTIONS: process.env.NODE_OPTIONS };
  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("spawns the exe detached for the folder and resolves with the desktop instance once it registers", async () => {
    const { spawn, calls } = fakeSpawn(() => {
      setTimeout(() => register(project, 41001, true), 300);
    });
    const r = await launchDesktop({ cwd: project, desktopFile: file(), spawn });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.instance).toMatchObject({ pid: process.pid, port: 41001, desktop: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.cmd).toBe(exe);
    expect(calls[0]!.args).toEqual([`--cwd=${project}`]);
    expect(calls[0]!.opts).toMatchObject({ detached: true, stdio: "ignore", windowsHide: false });
    expect(calls[0]!.unref).toBe(1);
  });

  it("passes the environment without ELECTRON_RUN_AS_NODE and NODE_OPTIONS", async () => {
    process.env.ELECTRON_RUN_AS_NODE = "1";
    process.env.NODE_OPTIONS = "--inspect";
    const { spawn, calls } = fakeSpawn(() => register(project, 41006, true));
    expect((await launchDesktop({ cwd: project, desktopFile: file(), spawn })).ok).toBe(true);
    const env = calls[0]!.opts.env as Record<string, string | undefined>;
    expect(env).toBeDefined();
    expect("ELECTRON_RUN_AS_NODE" in env).toBe(false);
    expect("NODE_OPTIONS" in env).toBe(false);
    expect(env.ORTHEX_HOME).toBe(home);
    // The parent's own environment is untouched.
    expect(process.env.ELECTRON_RUN_AS_NODE).toBe("1");
  });

  it("passes desktop.json args only to an Electron dev exe", async () => {
    const electron = path.join(home, "electron.exe");
    fs.writeFileSync(electron, "");
    const { spawn, calls } = fakeSpawn(() => register(project, 41002, true));
    await launchDesktop({ cwd: project, desktopFile: file({ exe: electron, args: ["C:/repo/dist/main.js"] }), spawn });
    expect(calls[0]!.args).toEqual(["C:/repo/dist/main.js", `--cwd=${project}`]);
    await launchDesktop({ cwd: project, desktopFile: file({ args: ["--inspect", "evil.js"] }), spawn });
    expect(calls[1]!.args).toEqual([`--cwd=${project}`]);
  });

  it("matches the folder under another spelling", async () => {
    const { spawn } = fakeSpawn(() => register(project.replace(/\\/g, "/") + "/", 41003, true));
    const r = await launchDesktop({ cwd: project, desktopFile: file(), spawn });
    expect(r.ok).toBe(true);
  });

  it("gives up after waitMs and kills the app it started when no desktop instance for the folder registers", async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-dl-other-"));
    try {
      // Neither a non-desktop core for this folder nor a desktop for another folder counts.
      const { spawn, calls } = fakeSpawn(() => {
        register(project, 41004, false);
        register(other, 41005, true);
      });
      const clock = fakeClock();
      const killed: number[] = [];
      const r = await launchDesktop({
        cwd: project,
        desktopFile: file(),
        spawn,
        waitMs: 5000,
        now: clock.now,
        sleep: clock.sleep,
        killTree: (pid) => void killed.push(pid),
      });
      expect(r).toEqual({ ok: false, reason: "desktop did not start in time" });
      expect(calls).toHaveLength(1);
      expect(killed).toEqual([4242]);
      expect(clock.slept()).toBeGreaterThanOrEqual(5000);
      expect(clock.slept()).toBeLessThan(5500);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it("waits 20 s by default", async () => {
    const { spawn } = fakeSpawn();
    const clock = fakeClock();
    const r = await launchDesktop({ cwd: project, desktopFile: file(), spawn, now: clock.now, sleep: clock.sleep, killTree: () => {} });
    expect(r).toEqual({ ok: false, reason: "desktop did not start in time" });
    expect(clock.slept()).toBeGreaterThanOrEqual(20_000);
  });

  it("keeps waiting after a clean exit (a running app took the folder over) and kills nothing", async () => {
    const { spawn } = fakeSpawn((child) => {
      setTimeout(() => child.emit("exit", 0, null), 5);
      setTimeout(() => register(project, 41007, true), 200);
    });
    const killed: number[] = [];
    const r = await launchDesktop({ cwd: project, desktopFile: file(), spawn, killTree: (pid) => void killed.push(pid) });
    expect(r.ok).toBe(true);

    const { spawn: spawn2 } = fakeSpawn((child) => setTimeout(() => child.emit("exit", 0, null), 5));
    const r2 = await launchDesktop({ cwd: path.join(home), desktopFile: file(), spawn: spawn2, waitMs: 300, killTree: (pid) => void killed.push(pid) });
    expect(r2).toEqual({ ok: false, reason: "desktop did not start in time" });
    expect(killed).toEqual([]);
  });

  it("fails at once when the app exits with an error code", async () => {
    const { spawn } = fakeSpawn((child) => setTimeout(() => child.emit("exit", 3, null), 10));
    const clock = fakeClock();
    const r = await launchDesktop({
      cwd: project,
      desktopFile: file(),
      spawn,
      now: clock.now,
      sleep: async (ms) => {
        await clock.sleep(ms);
        await new Promise((res) => setTimeout(res, 5));
      },
      killTree: () => {
        throw new Error("must not kill an exited app");
      },
    });
    expect(r).toEqual({ ok: false, reason: "it exited with code 3" });
  });

  it("does not spawn when the exe is missing or not absolute", async () => {
    const { spawn, calls } = fakeSpawn();
    for (const f of [null, file({ exe: path.join(home, "gone.exe") }), file({ exe: "Orthex.exe" })]) {
      expect(await launchDesktop({ cwd: project, desktopFile: f, spawn })).toEqual({ ok: false, reason: "not installed" });
    }
    expect(calls).toEqual([]);
  });

  it("fails at once when the process cannot start", async () => {
    const { spawn } = fakeSpawn((child) => {
      setTimeout(() => child.emit("error", Object.assign(new Error("spawn EACCES"), { code: "EACCES" })), 10);
    });
    const clock = fakeClock();
    // Real time for the error, fake time for the deadline: the error must win long before it.
    const r = await launchDesktop({
      cwd: project,
      desktopFile: file(),
      spawn,
      now: clock.now,
      sleep: async (ms) => {
        await clock.sleep(ms);
        await new Promise((res) => setTimeout(res, 5));
      },
    });
    expect(r).toEqual({ ok: false, reason: "it did not start: spawn EACCES" });
  });

  it("fails when spawn throws", async () => {
    const spawn = (() => {
      throw new Error("bad exe");
    }) as unknown as typeof import("node:child_process").spawn;
    expect(await launchDesktop({ cwd: project, desktopFile: file(), spawn })).toEqual({ ok: false, reason: "it did not start: bad exe" });
  });
});

