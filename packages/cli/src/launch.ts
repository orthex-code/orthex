import { findInstance, loadConfig, OrthexCore, registerInstance, startServer, type OrthexConfig } from "@orthex/core";
import open from "open";
import type { Command } from "./args";
import { startupWarnings } from "./warnings";

async function openBrowser(url: string, out: NodeJS.WritableStream): Promise<void> {
  try {
    await open(url);
  } catch {
    out.write("Could not open a browser. Open the address above yourself.\n");
  }
}

/** Unregisters still running local instances on any exit path; one process listener however many start. */
const atExit = new Set<() => void>();
process.on("exit", () => {
  for (const fn of atExit) fn();
});

export interface LocalOrthex {
  core: OrthexCore;
  port: number;
  /** The per-launch server token; `url` carries it too. Never print either where an MCP client or log sees it. */
  token: string;
  url: string;
  /** Unregisters the instance, interrupts the core and closes the server (idempotent). */
  close(): Promise<void>;
}

/**
 * Starts a core and its local server for `cwd` and registers the instance (desktop: false). Prints nothing:
 * callers choose where notices go (stdout for `orthex`, stderr for `orthex mcp`).
 */
export async function startLocal(o: { cwd: string; config: OrthexConfig; uiDir: string; port?: number }): Promise<LocalOrthex> {
  const core = new OrthexCore({ cwd: o.cwd, config: o.config });
  await core.init();
  const server = await startServer({ core, uiDir: o.uiDir, port: o.port });
  const unregister = registerInstance({ cwd: o.cwd, port: server.port, token: server.token, desktop: false });
  // Also on any other exit path (an uncaught error, process.exit elsewhere).
  atExit.add(unregister);
  let closing: Promise<void> | undefined;
  return {
    core,
    port: server.port,
    token: server.token,
    url: server.url,
    close: () => {
      closing ??= (async () => {
        unregister();
        atExit.delete(unregister);
        core.interrupt();
        await server.close();
      })();
      return closing;
    },
  };
}

/**
 * `orthex`: one local server per folder. A second launch in the same folder opens the running one and exits 0;
 * otherwise the server runs until SIGINT/SIGTERM, which unregisters the instance and closes it.
 */
export async function runUi(
  cmd: Extract<Command, { cmd: "ui" }>,
  io: { cwd: string; uiDir: string; stdout: NodeJS.WriteStream; stderr?: NodeJS.WritableStream },
): Promise<number | "running"> {
  const { cwd, stdout } = io;
  const existing = findInstance(cwd);
  if (existing) {
    const url = `http://127.0.0.1:${existing.port}/?token=${existing.token}`;
    stdout.write(`Orthex is already running in this folder: ${url}\n`);
    const ignored = (["mode", "provider", "model", "port"] as const).filter((k) => cmd[k] !== undefined);
    if (ignored.length) {
      stdout.write(`Ignored ${ignored.map((k) => `--${k}`).join(", ")}: they apply only when a new instance starts.\n`);
    }
    if (cmd.open) await openBrowser(url, stdout);
    return 0;
  }

  const base = loadConfig();
  const config = {
    ...base,
    ...(cmd.mode && { mode: cmd.mode }),
    ...(cmd.provider && { provider: cmd.provider }),
    ...(cmd.model && { model: cmd.model }),
  };
  const local = await startLocal({ cwd, config, uiDir: io.uiDir, port: cmd.port });

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void local.close().finally(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("SIGHUP", stop);
  // Windows: Ctrl+Break.
  if (process.platform === "win32") process.on("SIGBREAK", stop);

  if (local.core.state().gate.dev) stdout.write("DEV GATE\n");
  for (const w of startupWarnings(cwd, local.core.state().mode)) (io.stderr ?? process.stderr).write(w + "\n");
  stdout.write(`Orthex running at ${local.url}\nCtrl+C to stop\n`);
  if (cmd.open) await openBrowser(local.url, stdout);
  return "running";
}
