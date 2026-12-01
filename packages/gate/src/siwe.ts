import { verifyMessage, type Hex, type PublicClient } from "viem";
import { parseSiweMessage, validateSiweMessage } from "viem/siwe";

export type LoginInput = {
  message: string;
  signature: Hex;
  expectedNonce: string;
  expectedDomain: string;
  expectedChainId: number;
  /** Device code, with or without the dash, any case. The statement must contain it as XXXX-XXXX. */
  expectedCode?: string;
  /** Instead of a device code: the exact statement the message must carry (the /admin login). */
  expectedStatement?: string;
  now?: Date;
  /** Used only as a fallback for smart-contract wallets (ERC-1271 / ERC-6492). */
  client?: PublicClient | null;
};

export type LoginResult =
  | { ok: true; address: `0x${string}`; chainId: number }
  | { ok: false; reason: string };

const MAX_MESSAGE_AGE_MS = 10 * 60 * 1000;
const MAX_MESSAGE_LENGTH = 2000;

const CODE_ALPHABET = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
const MAX_CLOCK_SKEW_MS = 60_000;

/** "abcd efgh" / "abcdefgh" / "ABCD-EFGH" -> "ABCD-EFGH". Returns null if it is not 8 characters of the code alphabet. */
export function normalizeCode(code: string): string | null {
  const c = code.replace(/[\s-]/g, "").toUpperCase();
  return CODE_ALPHABET.test(c) ? `${c.slice(0, 4)}-${c.slice(4)}` : null;
}

export async function verifyLogin(input: LoginInput): Promise<LoginResult> {
  const now = input.now ?? new Date();
  if (input.message.length > MAX_MESSAGE_LENGTH) return { ok: false, reason: "Message too long" };

  const parsed = parseSiweMessage(input.message);
  if (!parsed.address || !parsed.nonce || !parsed.domain || !parsed.chainId) {
    return { ok: false, reason: "Malformed sign-in message" };
  }
  if (parsed.chainId !== input.expectedChainId) return { ok: false, reason: "Wrong chain" };
  if (
    !parsed.issuedAt ||
    Number.isNaN(parsed.issuedAt.getTime()) ||
    parsed.issuedAt.getTime() - now.getTime() > MAX_CLOCK_SKEW_MS
  ) {
    return { ok: false, reason: "Sign-in message has an invalid time" };
  }
  if (now.getTime() - parsed.issuedAt.getTime() > MAX_MESSAGE_AGE_MS) {
    return { ok: false, reason: "Sign-in message is too old" };
  }
  const valid = validateSiweMessage({
    message: parsed,
    domain: input.expectedDomain,
    nonce: input.expectedNonce,
    time: now,
  });
  if (!valid) return { ok: false, reason: "Domain, nonce or expiry check failed" };

  if (input.expectedStatement !== undefined) {
    if (parsed.statement !== input.expectedStatement) return { ok: false, reason: "Sign-in message does not match" };
  } else {
    const code = input.expectedCode === undefined ? null : normalizeCode(input.expectedCode);
    if (!code || parsed.statement !== `Log in to Orthex CLI with code ${code}`) {
      return { ok: false, reason: "Sign-in code does not match" };
    }
  }

  const address = parsed.address;
  let sigOk = false;
  try {
    sigOk = await verifyMessage({ address, message: input.message, signature: input.signature });
  } catch {
    sigOk = false;
  }
  if (!sigOk && input.client) {
    try {
      sigOk = await input.client.verifyMessage({ address, message: input.message, signature: input.signature });
    } catch {
      sigOk = false;
    }
  }
  if (!sigOk) return { ok: false, reason: "Invalid signature" };
  return { ok: true, address, chainId: parsed.chainId };
}
