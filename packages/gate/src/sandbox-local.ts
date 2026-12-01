/*
 * Development driver for the live web demo: runs `orthex remote-serve` as a child process on this machine, in a
 * temporary copy of the sample project. Refused in production: it is not a sandbox, the agent runs as you.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { SandboxDriver, SandboxSpec, StartedSandbox } from "./sandbox";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

/** Resolves once http://127.0.0.1:port/ answers, or rejects after `timeoutMs`. */
export async function waitForHttp(url: string, timeoutMs: number, isDead: () => boolean = () => false): Promise<void> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (isDead()) throw new Error("The sandbox process ended while starting");
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.status < 500) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > until) throw new Error("The sandbox did not start in time");
    await new Promise((r) => setTimeout(r, 200));
  }
}

export function localSandboxDriver(o: {
  cliPath: string;
  projectDir: string;
  production: boolean;
  /** The gate's public key, so the agent accepts JWTs signed by this (dev) gate key. */
  gatePublicKey?: string;
}): SandboxDriver {
  const running = new Map<string, { child: ChildProcess; dirs: string[] }>();
  const cleanup = (id: string) => {
    const r = running.get(id);
    if (!r) return;
    running.delete(id);
    // On Windows the folder stays locked until the process has exited, so remove it only after the exit.
    const rm = () => {
      for (const d of r.dirs) {
        try {
          fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch {
          /* best effort: it is a temp folder */
        }
      }
    };
    if (r.child.exitCode === null && r.child.signalCode === null) {
      r.child.once("exit", rm);
      r.child.kill();
    } else rm();
  };

  return {
    name: "local",
    async start(spec: SandboxSpec): Promise<StartedSandbox> {
      if (o.production) throw new Error("The local sandbox driver is for development only");
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-live-"));
      const project = path.join(root, "project");
      const home = path.join(root, "home");
      fs.cpSync(o.projectDir, project, { recursive: true });
      fs.mkdirSync(home);
      const port = await freePort();
      const child = spawn(process.execPath, [o.cliPath, "remote-serve"], {
        cwd: project,
        stdio: "ignore",
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          ORTHEX_HOME: home,
          ORTHEX_GATE_TOKEN: spec.gateToken,
          ORTHEX_GATE_PUBLIC_KEY: o.gatePublicKey ?? process.env.ORTHEX_GATE_PUBLIC_KEY,
          ORTHEX_DEV_GATE: process.env.ORTHEX_DEV_GATE,
          ORTHEX_FAKE_MODEL: process.env.ORTHEX_FAKE_MODEL,
          ORTHEX_REMOTE_TOKEN: spec.remoteToken,
          ORTHEX_REMOTE_ORIGIN: spec.origin,
          ORTHEX_REMOTE_PORT: String(port),
          ORTHEX_REMOTE_TTL_MS: String(spec.ttlMs),
        } as unknown as NodeJS.ProcessEnv,
      }) as ChildProcess;
      const id = `local-${port}`;
      running.set(id, { child, dirs: [root] });
      child.once("exit", () => setTimeout(() => cleanup(id), 0));
      try {
        await waitForHttp(`http://127.0.0.1:${port}/`, 20_000, () => child.exitCode !== null);
      } catch (err) {
        cleanup(id);
        throw err;
      }
      return { id, wsUrl: `ws://127.0.0.1:${port}/ws` };
    },
    async kill(id: string) {
      cleanup(id);
    },
  };
}
