/**
 * Gate pass (JWT) verification with no Node imports, shared by the CLI's gate.ts and the browser agent.
 * ES256, iss "orthex-gate", aud "orthex-cli", a current exp and a non-empty string sub.
 */
import { errors, importSPKI, jwtVerify } from "jose";
import { ORTHEX_GATE_PUBLIC_KEY } from "./gate-public-key";

export type TokenCheck = { ok: true; wallet: string } | { ok: false; reason: "expired" | "invalid" };

const ISSUER = "orthex-gate";
const AUDIENCE = "orthex-cli";

export async function verifyGateToken(token: string, now: number = Date.now(), publicKeyPem: string = ORTHEX_GATE_PUBLIC_KEY): Promise<TokenCheck> {
  try {
    const key = await importSPKI(publicKeyPem, "ES256");
    const { payload } = await jwtVerify(token, key, { algorithms: ["ES256"], currentDate: new Date(now), requiredClaims: ["exp"], issuer: ISSUER, audience: AUDIENCE });
    if (typeof payload.sub !== "string" || !payload.sub) return { ok: false, reason: "invalid" };
    return { ok: true, wallet: payload.sub };
  } catch (err) {
    return { ok: false, reason: err instanceof errors.JWTExpired ? "expired" : "invalid" };
  }
}
