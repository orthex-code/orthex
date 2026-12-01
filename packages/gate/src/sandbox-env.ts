import path from "node:path";
import { chainFromSettings, currentTokenAddress } from "./handlers";
import { createSandboxHandlers, DEFAULT_SANDBOX_LIMITS, publicKeyFromPrivate, type SandboxDriver, type SandboxHandlers } from "./sandbox";
import { e2bSandboxDriver } from "./sandbox-e2b";
import { localSandboxDriver } from "./sandbox-local";
import { readSettings } from "./settings";

let singleton: SandboxHandlers | undefined;

function count(raw: string | undefined, fallback: number): number {
  const n = Number(raw?.trim());
  return raw && Number.isInteger(n) && n > 0 && n < 10_000 ? n : fallback;
}

/**
 * Module singleton for /api/sandbox, from process.env:
 *   ORTHEX_SANDBOX_DRIVER  e2b | local (unset: the live demo is off)
 *   E2B_API_KEY, ORTHEX_SANDBOX_TEMPLATE (default orthex-live)      for e2b
 *   ORTHEX_SANDBOX_CLI, ORTHEX_SANDBOX_PROJECT                       for local (dev only)
 *   ORTHEX_SANDBOX_MAX (20), ORTHEX_SANDBOX_DAILY (6)
 */
export function sandboxHandlersFromEnv(env: NodeJS.ProcessEnv = process.env): SandboxHandlers {
  if (singleton) return singleton;
  let settings;
  try {
    settings = readSettings(env);
  } catch {
    singleton = createSandboxHandlers({ settings: readSettings({} as NodeJS.ProcessEnv), driver: null, balanceReader: null });
    return singleton;
  }
  let driver: SandboxDriver | null = null;
  const kind = env.ORTHEX_SANDBOX_DRIVER?.trim();
  if (kind === "e2b" && env.E2B_API_KEY?.trim()) {
    driver = e2bSandboxDriver({ apiKey: env.E2B_API_KEY.trim(), template: env.ORTHEX_SANDBOX_TEMPLATE?.trim() || "orthex-live" });
  } else if (kind === "local" && !settings.production) {
    const root = process.cwd();
    driver = localSandboxDriver({
      cliPath: env.ORTHEX_SANDBOX_CLI?.trim() || path.join(root, "packages/cli/dist/cli.js"),
      projectDir: env.ORTHEX_SANDBOX_PROJECT?.trim() || path.join(root, "infra/sandbox/sample-project"),
      production: settings.production,
      gatePublicKey: settings.privateKeyPem ? publicKeyFromPrivate(settings.privateKeyPem) : undefined,
    });
  } else if (kind) {
    console.warn(`[orthex-sandbox] ORTHEX_SANDBOX_DRIVER=${kind} is not usable here; the live demo is off.`);
  }
  singleton = createSandboxHandlers({
    settings,
    driver,
    ...(({ balanceReader, priceReader }) => ({ balanceReader, priceReader }))(
      chainFromSettings(settings, currentTokenAddress(settings)),
    ),
    limits: {
      maxLive: count(env.ORTHEX_SANDBOX_MAX, DEFAULT_SANDBOX_LIMITS.maxLive),
      perWalletDaily: count(env.ORTHEX_SANDBOX_DAILY, DEFAULT_SANDBOX_LIMITS.perWalletDaily),
    },
  });
  return singleton;
}
