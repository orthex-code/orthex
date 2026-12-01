/**
 * A stand-in for the Orthex desktop app, for mcp.test.ts (bundled there with the core from its source). Launched as
 * `electron.exe <bundle> --cwd=<folder>` (a link to node named like the dev exe): it records its pid, argv (script
 * first) and whether ELECTRON_RUN_AS_NODE reached it, then starts a core + server for the folder, registers it as
 * `desktop: true` and stays up until killed. ORTHEX_FAKE_DESKTOP=silent never registers;
 * ORTHEX_FAKE_DESKTOP_DELAY_MS=<n> registers only after n ms.
 */
import fs from "node:fs";
import path from "node:path";
import { loadConfig, orthexHome, OrthexCore, registerInstance, startServer } from "@orthex/core";

const arg = process.argv.slice(2).find((a) => a.startsWith("--cwd="));
fs.writeFileSync(
  path.join(orthexHome(), "fake-desktop.json"),
  JSON.stringify({ pid: process.pid, argv: process.argv.slice(1), runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null }),
);
setInterval(() => {}, 60_000);

async function main(cwd: string): Promise<void> {
  await new Promise((r) => setTimeout(r, Number(process.env.ORTHEX_FAKE_DESKTOP_DELAY_MS ?? 0)));
  const core = new OrthexCore({ cwd, config: loadConfig() });
  await core.init();
  const server = await startServer({ core });
  registerInstance({ cwd, port: server.port, token: server.token, desktop: true });
}

if (process.env.ORTHEX_FAKE_DESKTOP !== "silent" && arg) void main(arg.slice("--cwd=".length));
