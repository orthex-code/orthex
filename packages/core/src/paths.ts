import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function orthexHome(): string {
  return process.env.ORTHEX_HOME ?? path.join(os.homedir(), ".orthex");
}

export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceError";
  }
}

const isWin = process.platform === "win32";
const norm = (p: string): string => (isWin ? p.toLowerCase() : p);

/** Real path of the deepest existing ancestor, with the non-existing tail re-appended. */
function realpathLoose(abs: string): string {
  let current = abs;
  const tail: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(current), ...tail.reverse());
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
      const parent = path.dirname(current);
      if (parent === current) return abs;
      try {
        fs.lstatSync(current);
        // The name exists but realpath failed: a dangling symlink. Refuse it.
        throw new WorkspaceError(`Dangling symlink in path: ${current}`);
      } catch (e) {
        if (e instanceof WorkspaceError) throw e;
      }
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(norm(root), norm(target));
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

/** Orthex's own folder (config with API keys, wallet session, transcripts): never open to the file tools. */
export class ProtectedPathError extends WorkspaceError {
  constructor(p: string) {
    super(`Protected path (Orthex's own settings and keys): ${p}`);
    this.name = "ProtectedPathError";
  }
}

/** True when `real` (a real path) is inside realpath(orthexHome()). */
export function isProtectedPath(real: string): boolean {
  return isInside(realpathLoose(path.resolve(orthexHome())), real);
}

export function resolveInWorkspace(root: string, p: string): string {
  if (isWin && /^[\\/]{2}/.test(p)) throw new WorkspaceError(`Path outside workspace: ${p}`);
  const realRoot = realpathLoose(path.resolve(root));
  const real = realpathLoose(path.resolve(root, p));
  if (!isInside(realRoot, real)) throw new WorkspaceError(`Path outside workspace: ${p}`);
  // A workspace that contains ~/.orthex (orthex started in the home folder) must not expose the key store.
  if (isProtectedPath(real)) throw new ProtectedPathError(p);
  return real;
}

export function toWorkspaceRelative(root: string, abs: string): string {
  return path.relative(realpathLoose(path.resolve(root)), realpathLoose(path.resolve(abs))).split(path.sep).join("/");
}
