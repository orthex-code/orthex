import fs from "node:fs";
import path from "node:path";
import { orthexHome } from "./paths";

/**
 * `~/.orthex/desktop.json`, written by the desktop app: how a launcher (`orthex mcp`) starts it, and the last folder
 * it opened. `args` is only written by dev runs, where `exe` is electron.exe and needs the script:
 * `[<abs dist/main.js>]`. A launcher runs `exe ...args --cwd=<folder>`, passing `args` only when `exe` is named
 * electron / electron.exe (never to an installed Orthex.exe).
 *
 * Trust: the file lives in the user's own Orthex folder (private to the user) and names a program to run. Whoever can
 * write it can already run programs as that user, so it is trusted like the user's shell profile; launchers still
 * require `exe` to be an absolute path to an existing file.
 */
export interface DesktopFile {
  exe: string;
  version: string;
  lastFolder: string | null;
  args?: string[];
}

export const desktopFilePath = (): string => path.join(orthexHome(), "desktop.json");

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** The file, or null when it is missing, unreadable or of the wrong shape. */
export function readDesktopFile(): DesktopFile | null {
  let v: Record<string, unknown> | null;
  try {
    v = JSON.parse(fs.readFileSync(desktopFilePath(), "utf8")) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (
    typeof v !== "object" ||
    v === null ||
    typeof v.exe !== "string" ||
    typeof v.version !== "string" ||
    !(typeof v.lastFolder === "string" || v.lastFolder === null) ||
    !(v.args === undefined || isStringArray(v.args))
  ) {
    return null;
  }
  return {
    exe: v.exe,
    version: v.version,
    lastFolder: v.lastFolder,
    ...(v.args !== undefined && { args: v.args }),
  };
}

/**
 * Merges `partial` into the file (a missing or corrupt file starts empty) and writes it atomically. A key set to
 * undefined is removed. Returns what was written.
 */
export function writeDesktopFile(partial: Partial<DesktopFile>): DesktopFile {
  const next: DesktopFile = { exe: "", version: "", lastFolder: null, ...readDesktopFile(), ...partial };
  if (next.args === undefined) delete next.args;
  const file = desktopFilePath();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  return next;
}
