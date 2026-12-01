/*
 * E2B driver for the live web demo: one Firecracker microVM per holder, from the template built from
 * infra/sandbox (orthex-code installed, the sample project in /home/user/project). E2B's timeoutMs is the hard stop;
 * `orthex remote-serve` also exits on its own at the TTL or when no browser is connected.
 */
import type { SandboxDriver, SandboxSpec, StartedSandbox } from "./sandbox";
import { waitForHttp } from "./sandbox-local";

const PORT = 3000;
const PROJECT_DIR = "/home/user/project";

export function e2bSandboxDriver(o: { apiKey: string; template: string }): SandboxDriver {
  const sdk = () => import("e2b");
  return {
    name: "e2b",
    async start(spec: SandboxSpec): Promise<StartedSandbox> {
      const { Sandbox } = await sdk();
      const sbx = await Sandbox.create(o.template, {
        apiKey: o.apiKey,
        // A minute of slack after the agent's own time limit, then E2B kills the VM.
        timeoutMs: spec.ttlMs + 60_000,
        metadata: { app: "orthex-live", wallet: spec.wallet },
      });
      try {
        await sbx.commands.run("orthex remote-serve", {
          background: true,
          cwd: PROJECT_DIR,
          envs: {
            ORTHEX_GATE_TOKEN: spec.gateToken,
            ORTHEX_REMOTE_TOKEN: spec.remoteToken,
            ORTHEX_REMOTE_ORIGIN: spec.origin,
            ORTHEX_REMOTE_PORT: String(PORT),
            ORTHEX_REMOTE_TTL_MS: String(spec.ttlMs),
          },
        });
        const host = sbx.getHost(PORT);
        await waitForHttp(`https://${host}/`, 30_000);
        return { id: sbx.sandboxId, wsUrl: `wss://${host}/ws` };
      } catch (err) {
        await sbx.kill().catch(() => {});
        throw err;
      }
    },
    async kill(id: string) {
      const { Sandbox } = await sdk();
      await Sandbox.kill(id, { apiKey: o.apiKey });
    },
  };
}
