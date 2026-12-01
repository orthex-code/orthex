/**
 * Electron smoke test: the built app (dist/main.js) in a real Electron, driven through Playwright's `_electron`.
 * Run it with `npm run test:e2e -w orthex-desktop` (builds first; needs a display). `npm test` never runs it.
 * It skips, saying why in the suite name, when dist/main.js is missing or ORTHEX_SKIP_E2E=1 (CI without a display).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { _electron, type ElectronApplication, type Page } from "playwright-core";

const require = createRequire(import.meta.url);
/**
 * The Electron binary: the `electron` package's main export. Required in beforeAll, since requiring it downloads the
 * binary on first use (electron 45 has no install script), and a skipped suite must not.
 */
let electronExe: string;
const mainJs = fileURLToPath(new URL("../dist/main.js", import.meta.url));

/** What the tests touch in the page. The callbacks run there (globalThis is window); this tsconfig has no DOM lib. */
interface PageGlobals {
  __orthex?: { status: { ready: boolean; transcript?: string[] } };
  open(url: string): unknown;
  location: { href: string };
  navigator: { permissions: { query(d: { name: string }): Promise<{ state: string }> } };
  document: {
    createElement(tag: "iframe"): { src: string };
    body: { appendChild(n: unknown): unknown };
    querySelectorAll(sel: string): Iterable<{ remove(): void }>;
  };
  AudioContext: new () => { resume(): Promise<void>; close(): Promise<void>; state: string };
}

const FAKE_ANSWER = "hello from the fake model";

let tmp: string;
let project: string;
let home: string;
let externalLog: string;
let env: Record<string, string>;
let args: string[];
let app: ElectronApplication | undefined;
/** The launched process (Playwright's handle) and the Electron main process's own pid. */
let proc: ChildProcess | undefined;
let mainPid: number;
/** Set once the app has exited by itself: its pids may be reused afterwards, so they are never killed then. */
let exited = false;
let page: Page;
let serverUrl: string;
const spawned: ChildProcess[] = [];

/** Kills a process and everything it started (Electron's GPU, renderer and utility processes). */
function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  else {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const instanceFiles = (): Array<Record<string, unknown>> => {
  const dir = path.join(home, "instances");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Record<string, unknown>);
};

const windowCount = (): Promise<number> => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

const loggedExternal = (): string[] =>
  fs.existsSync(externalLog) ? fs.readFileSync(externalLog, "utf8").split("\n").filter(Boolean) : [];

async function until(check: () => boolean | Promise<boolean>, what: string, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** Why the suite is skipped, or null to run it. */
const skipReason =
  process.env.ORTHEX_SKIP_E2E === "1"
    ? "ORTHEX_SKIP_E2E=1"
    : fs.existsSync(mainJs)
      ? null
      : "dist/main.js is missing; run `npm run test:e2e -w orthex-desktop` (it builds first)";

describe.skipIf(skipReason !== null)(skipReason ? `desktop app (Electron) [skipped: ${skipReason}]` : "desktop app (Electron)", () => {
  beforeAll(async () => {
    electronExe = require("electron") as string;
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "orthex-e2e-")));
    project = path.join(tmp, "proj");
    home = path.join(tmp, "home");
    externalLog = path.join(tmp, "external.log");
    fs.mkdirSync(project);
    const fakeModel = path.join(tmp, "fake-model.json");
    fs.writeFileSync(fakeModel, JSON.stringify([[{ text: FAKE_ANSWER }]]));

    const base: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      // No real keys or provider settings, and Electron must run as Electron.
      if (v === undefined || /_API_KEY$|^ORTHEX_|^ELECTRON_RUN_AS_NODE$/.test(k)) continue;
      base[k] = v;
    }
    env = {
      ...base,
      ORTHEX_HOME: home,
      ORTHEX_DEV_GATE: "1",
      ORTHEX_FAKE_MODEL: fakeModel,
      ORTHEX_DESKTOP_TEST_EXTERNAL_LOG: externalLog,
    };
    // Own user data dir: the single-instance lock and Chromium's profile stay inside the temp folder.
    args = [mainJs, `--cwd=${project}`, `--user-data-dir=${path.join(tmp, "user-data")}`];
    app = await _electron.launch({ executablePath: electronExe, args, env, timeout: 60_000 });
    proc = app.process();
    mainPid = await app.evaluate(() => process.pid);
    page = await app.firstWindow();
  });

  afterAll(async () => {
    try {
      if (app && proc?.exitCode === null) await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))]);
    } catch {
      // killed below
    }
    if (!exited) {
      killTree(proc?.pid);
      killTree(mainPid);
    }
    for (const c of spawned) killTree(c.pid);
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("opens the folder's local server URL", async () => {
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]+$/, { timeout: 30_000 });
    serverUrl = page.url();
    expect(serverUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]{64}$/);
    expect(await windowCount()).toBe(1);
  });

  it("boots the CRT", async () => {
    await page.waitForFunction(
      () => (globalThis as unknown as PageGlobals).__orthex?.status.ready === true,
      undefined,
      { timeout: 30_000 },
    );
  });

  it("answers a prompt with the fake model", async () => {
    const input = page.locator("#terminal-input");
    await input.fill("say hello", { force: true });
    await input.press("Enter");
    await page.waitForFunction(
      (answer) =>
        ((globalThis as unknown as PageGlobals).__orthex?.status.transcript ?? [])
          .join("\n")
          .includes(answer),
      FAKE_ANSWER,
      { timeout: 30_000 },
    );
  });

  it("plays audio with every permission request denied", async () => {
    // The CRT's sound is Web Audio, which needs no permission. After the key press above, autoplay allows it.
    const state = await page.evaluate(async () => {
      const ctx = new (globalThis as unknown as PageGlobals).AudioContext();
      await ctx.resume();
      const s = ctx.state;
      await ctx.close();
      return s;
    });
    expect(state).toBe("running");
  });

  it("answers every permission check with denied", async () => {
    const states = await page.evaluate(async () => {
      const nav = (globalThis as unknown as PageGlobals).navigator;
      return Promise.all(
        ["notifications", "geolocation", "camera"].map(async (name) => (await nav.permissions.query({ name })).state),
      );
    });
    expect(states).toEqual(["denied", "denied", "denied"]);
  });

  it("loads no off-origin frame (CSP frame-src 'none', subframe navigation blocked)", async () => {
    await page.evaluate(() => {
      const doc = (globalThis as unknown as PageGlobals).document;
      const f = doc.createElement("iframe");
      f.src = "https://example.com/";
      doc.body.appendChild(f);
    });
    await new Promise((r) => setTimeout(r, 1500));
    expect(page.frames().filter((f) => f.url().startsWith("https://example.com"))).toEqual([]);
    expect(page.url()).toBe(serverUrl);
    await page.evaluate(() => {
      for (const f of (globalThis as unknown as PageGlobals).document.querySelectorAll("iframe")) f.remove();
    });
  });

  it("registers a desktop instance for the folder", () => {
    const list = instanceFiles();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ desktop: true, cwd: project, pid: mainPid });
  });

  it("hands window.open to the browser for allowed URLs only, never opening a window", async () => {
    const opened = await page.evaluate(() =>
      ["file:///C:/Windows/win.ini", "http://evil.example/", "javascript:alert(1)", "https://example.com/login?code=X"].map(
        (u) => (globalThis as unknown as PageGlobals).open(u),
      ),
    );
    expect(opened).toEqual([null, null, null, null]);
    await until(() => loggedExternal().length > 0, "the openExternal test log");
    // Give a wrongly allowed URL time to show up too.
    await new Promise((r) => setTimeout(r, 500));
    expect(loggedExternal()).toEqual(["https://example.com/login?code=X"]);
    expect(await windowCount()).toBe(1);
    expect(app!.windows()).toHaveLength(1);
  });

  it("blocks navigation away from the server origin", async () => {
    await page.evaluate(() => {
      (globalThis as unknown as PageGlobals).location.href = "https://example.com/";
    });
    await new Promise((r) => setTimeout(r, 1500));
    expect(page.url()).toBe(serverUrl);
    expect(await page.evaluate(() => typeof (globalThis as unknown as PageGlobals).__orthex)).toBe("object");
    // A blocked navigation is not an external open either.
    expect(loggedExternal()).toEqual(["https://example.com/login?code=X"]);
  });

  it("a second launch for the same folder keeps one window and one instance", async () => {
    const second = spawn(electronExe, args, { env, stdio: "ignore" });
    spawned.push(second);
    const code = await new Promise<number | null>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("the second launch did not exit")), 30_000);
      second.on("exit", (c) => {
        clearTimeout(t);
        resolve(c);
      });
    });
    expect(code).toBe(0);
    expect(await windowCount()).toBe(1);
    expect(instanceFiles()).toHaveLength(1);
  });

  it("closing the app removes the instance file", async () => {
    await app!.close();
    await until(() => proc!.exitCode !== null, "the app to exit");
    await until(() => !alive(mainPid), "the Electron main process to exit");
    exited = true;
    expect(instanceFiles()).toEqual([]);
  });
});
