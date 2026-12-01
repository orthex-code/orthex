import { execFileSync, spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { folderKey, listInstances, type DesktopFile, type InstanceInfo } from "@orthex/core";

/** How long `orthex mcp` waits for the desktop app to open the folder. */
export const DESKTOP_WAIT_MS = 20_000;
const POLL_MS = 250;
/** Set by Electron-based hosts (VS Code, Cursor) for their own node helpers: the app would start as plain node. */
const DROPPED_ENV = ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"];

export type LaunchResult = { ok: true; instance: InstanceInfo } | { ok: false; reason: string };

/** The app to launch: `exe` from desktop.json when it is an absolute path to an existing file, else undefined. */
export function desktopExe(file: DesktopFile | null): string | undefined {
  const exe = file?.exe;
  if (!exe || !path.isAbsolute(exe)) return undefined;
  try {
    return fs.statSync(exe).isFile() ? exe : undefined;
  } catch {
    return undefined;
  }
}

/** desktop.json `args` are for dev runs (`electron <script>`) only; an installed Orthex.exe gets none. */
const isElectronDevExe = (exe: string): boolean => ["electron", "electron.exe"].includes(path.basename(exe).toLowerCase());

/** Kills a process and its children (the app is detached: on POSIX it leads its own process group). */
function killProcessTree(pid: number): void {
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else process.kill(-pid, "SIGKILL");
  } catch {
    // already gone
  }
}

/**
 * Starts the Orthex desktop app for `cwd` (`exe [...dev args] --cwd=<cwd>`, detached, no stdio) and resolves with the
 * app's instance for that folder once it registers. A clean exit is a handoff (a running app took the folder over),
 * so waiting goes on; an exit with an error code fails at once. After `waitMs` an app this call started that is still
 * running is killed, so it cannot register a second core for the folder later.
 *
 * The app gets this process's environment minus DROPPED_ENV: no token is passed, but provider API keys set in the
 * environment do reach it, as they would reach any app started from here (the app gives them priority).
 */
export async function launchDesktop(o: {
  cwd: string;
  desktopFile: DesktopFile | null;
  spawn?: typeof nodeSpawn;
  waitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  killTree?: (pid: number) => void;
}): Promise<LaunchResult> {
  const exe = desktopExe(o.desktopFile);
  if (!exe) return { ok: false, reason: "not installed" };
  const waitMs = o.waitMs ?? DESKTOP_WAIT_MS;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const env = { ...process.env };
  for (const k of DROPPED_ENV) delete env[k];
  const args = [...(isElectronDevExe(exe) ? (o.desktopFile?.args ?? []) : []), `--cwd=${o.cwd}`];

  let failed: string | undefined;
  let exited = false;
  let pid: number | undefined;
  try {
    const child = (o.spawn ?? nodeSpawn)(exe, args, { detached: true, stdio: "ignore", windowsHide: false, env });
    pid = child.pid;
    child.on("error", (err) => (failed ??= `it did not start: ${err.message}`));
    child.on("exit", (code) => {
      exited = true;
      if (code !== 0) failed ??= `it exited with code ${code ?? "unknown"}`;
    });
    child.unref();
  } catch (err) {
    failed = `it did not start: ${err instanceof Error ? err.message : String(err)}`;
  }

  const key = folderKey(o.cwd);
  const deadline = now() + waitMs;
  for (;;) {
    if (failed !== undefined) return { ok: false, reason: failed };
    const instance = listInstances().find((i) => i.desktop === true && folderKey(i.cwd) === key);
    if (instance) return { ok: true, instance };
    if (now() >= deadline) {
      if (!exited && pid !== undefined) (o.killTree ?? killProcessTree)(pid);
      return { ok: false, reason: "desktop did not start in time" };
    }
    await sleep(Math.min(POLL_MS, Math.max(0, deadline - now())));
  }
}
