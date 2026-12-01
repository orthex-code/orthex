import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PermissionMode } from "@orthex/core";

export const FULL_MODE_WARNING = "WARNING: permission mode is FULL — edits and commands run without asking.";
export const HOME_DIR_WARNING =
  "WARNING: Orthex is running in your home folder, so the agent can reach everything in it. Start it in a project folder instead.";

function real(p: string): string {
  let r: string;
  try {
    r = fs.realpathSync.native(path.resolve(p));
  } catch {
    r = path.resolve(p);
  }
  return process.platform === "win32" ? r.toLowerCase() : r;
}

/** Lines printed on stderr when `orthex` or `orthex -p` starts (spec §5.2: full mode warns on start). */
export function startupWarnings(cwd: string, mode: PermissionMode, home: string = os.homedir()): string[] {
  const out: string[] = [];
  if (mode === "full") out.push(FULL_MODE_WARNING);
  if (real(cwd) === real(home)) out.push(HOME_DIR_WARNING);
  return out;
}
