import fs from "node:fs";
import path from "node:path";
import { folderKey } from "./folders";
import { orthexHome } from "./paths";

export interface InstanceInfo {
  pid: number;
  cwd: string;
  port: number;
  token: string;
  desktop: boolean;
}

const instancesDir = (): string => path.join(orthexHome(), "instances");

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** One file per registration: a process may run several cores (e.g. `orthex mcp` serving two folders). */
const instanceFile = (pid: number, port: number): string => path.join(instancesDir(), `${pid}-${port}.json`);

/** Write `instances/<pid>-<port>.json` for this process; the returned fn removes only that file (idempotent). */
export function registerInstance(i: Omit<InstanceInfo, "pid">): () => void {
  const file = instanceFile(process.pid, i.port);
  // The file holds the per-launch server token: keep it private to the user (no-op on win32).
  fs.mkdirSync(instancesDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, ...i }), { mode: 0o600 });
  return () => {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // already gone or unremovable: nothing more to do
    }
  };
}

/** Live instances; entries with a dead pid are deleted, corrupt files are ignored. */
export function listInstances(): InstanceInfo[] {
  let files: string[];
  try {
    files = fs.readdirSync(instancesDir()).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: InstanceInfo[] = [];
  for (const f of files) {
    const file = path.join(instancesDir(), f);
    let info: InstanceInfo;
    try {
      const v = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown> | null;
      if (
        typeof v !== "object" ||
        v === null ||
        typeof v.pid !== "number" ||
        typeof v.cwd !== "string" ||
        typeof v.port !== "number" ||
        typeof v.token !== "string"
      ) {
        continue;
      }
      info = v as unknown as InstanceInfo;
    } catch {
      continue;
    }
    if (!pidAlive(info.pid)) {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        // best effort cleanup
      }
      continue;
    }
    out.push(info);
  }
  return out;
}

export function findInstance(cwd: string): InstanceInfo | undefined {
  const k = folderKey(cwd);
  return listInstances().find((i) => folderKey(i.cwd) === k);
}

/**
 * Deletes the file of one instance (a stale entry whose server no longer answers), never another core's file of the
 * same pid. An old-style `<pid>.json` is removed only when it describes that same port. No-op when missing.
 */
export function removeInstance(i: Pick<InstanceInfo, "pid" | "port">): void {
  if (!Number.isInteger(i.pid) || i.pid <= 0 || !Number.isInteger(i.port)) return;
  const rm = (file: string): void => {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // best effort cleanup
    }
  };
  rm(instanceFile(i.pid, i.port));
  const legacy = path.join(instancesDir(), `${i.pid}.json`);
  try {
    const v = JSON.parse(fs.readFileSync(legacy, "utf8")) as { port?: unknown } | null;
    if (v?.port === i.port) rm(legacy);
  } catch {
    // missing or unreadable: nothing to remove
  }
}
