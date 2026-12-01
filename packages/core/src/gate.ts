import fs from "node:fs";
import path from "node:path";
import { ORTHEX_GATE_PUBLIC_KEY } from "./gate-public-key";
import { verifyGateToken as verifyWith, type TokenCheck } from "./gate-verify";

export type { TokenCheck };
import { orthexHome } from "./paths";

export { ORTHEX_GATE_PUBLIC_KEY };

/** ORTHEX_GATE_PUBLIC_KEY in the environment overrides the bundled key (escaped "\n" sequences are accepted). */
function activePublicKey(): string {
  const fromEnv = process.env.ORTHEX_GATE_PUBLIC_KEY;
  return fromEnv ? fromEnv.replace(/\\n/g, "\n") : ORTHEX_GATE_PUBLIC_KEY;
}

export type GateResult =
  | { ok: true; wallet: string; dev?: true }
  | { ok: false; reason: "login_required" | "expired" | "invalid" };

/** ORTHEX_GATE_TOKEN (set by the live web demo broker inside a sandbox) wins over the stored auth.json. */
function readToken(): string | undefined {
  const fromEnv = process.env.ORTHEX_GATE_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(orthexHome(), "auth.json"), "utf8")) as { token?: unknown };
    return typeof parsed.token === "string" && parsed.token ? parsed.token : undefined;
  } catch {
    return undefined;
  }
}

/** Verifies a gate token against the active public key (ORTHEX_GATE_PUBLIC_KEY override, else the bundled key). */
export function verifyGateToken(token: string, now: number = Date.now(), publicKeyPem: string = activePublicKey()): Promise<TokenCheck> {
  return verifyWith(token, now, publicKeyPem);
}

export async function checkGate(now: number = Date.now(), publicKeyPem: string = activePublicKey()): Promise<GateResult> {
  if (process.env.ORTHEX_DEV_GATE === "1") return { ok: true, wallet: "DEV", dev: true };
  const token = readToken();
  if (!token) return { ok: false, reason: "login_required" };
  return verifyGateToken(token, now, publicKeyPem);
}
