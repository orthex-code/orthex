import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * One spelling per folder: resolved, symlinks and 8.3 short names expanded (when the folder exists), and
 * lower-cased on Windows. `C:/x/proj`, `C:\x\proj\` and `C:\x\a\..\proj` all give the same key.
 */
export function folderKey(p: string): string {
  let r = path.resolve(p);
  try {
    r = fs.realpathSync.native(r);
  } catch {
    // a missing folder keeps its resolved spelling
  }
  return process.platform === "win32" ? r.toLowerCase() : r;
}

/**
 * The folder's one canonical spelling (resolved, real path), or undefined when `p` is not an absolute path to an
 * existing folder. Win32 device paths (`\\?\`, `\\.\`) are refused; UNC shares are fine.
 */
export function resolveCwd(p: string): string | undefined {
  if (!path.isAbsolute(p) || /^[\\/]{2}[?.][\\/]/.test(p)) return undefined;
  try {
    const real = fs.realpathSync.native(path.resolve(p));
    return fs.statSync(real).isDirectory() ? real : undefined;
  } catch {
    return undefined;
  }
}

/**
 * True when the canonical folder `cwd` is the user's home folder or a filesystem root (`C:\`, `/`, a UNC share
 * root): no place to start a core in. `home` defaults to os.homedir() (HOME, or USERPROFILE on Windows).
 */
export function isHomeOrRoot(cwd: string, home: string = os.homedir()): boolean {
  if (path.parse(cwd).root === cwd) return true;
  const h = resolveCwd(home);
  return h !== undefined && folderKey(h) === folderKey(cwd);
}
