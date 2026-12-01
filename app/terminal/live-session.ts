/*
 * Live web demo, browser side (docs/design/specs/2026-11-21-browser-live-agent-design.md).
 * The device-code login runs entirely in this page (start -> nonce -> sign -> verify -> poll) and returns the gate
 * JWT, which the browser agent checks before every turn. The JWT lives only in memory; the model key never passes
 * through here (the tab calls the provider itself).
 */
import { createSiweMessage } from "viem/siwe";

export class LiveError extends Error {
  constructor(
    message: string,
    /** True when the holder can simply try again. */
    readonly retry = true,
  ) {
    super(message);
    this.name = "LiveError";
  }
}

async function json<T>(res: Response): Promise<T & { error?: string; reason?: string }> {
  return ((await res.json().catch(() => ({}))) ?? {}) as T & { error?: string; reason?: string };
}

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    cache: "no-store",
  });

/** Wallet login in this page; returns the gate JWT. `sign` asks the wallet to sign the SIWE message. */
export async function walletLogin(o: {
  address: `0x${string}`;
  sign: (message: string) => Promise<`0x${string}`>;
  onStep: (text: string) => void;
}): Promise<string> {
  o.onStep("Getting a sign-in message...");
  const startRes = await post("/api/device/start", {});
  const start = await json<{ code: string; pollToken: string }>(startRes);
  if (!startRes.ok) throw new LiveError(start.error ?? "Login is not available right now.");

  const nonceRes = await fetch(`/api/device/nonce?code=${encodeURIComponent(start.code)}`, { cache: "no-store" });
  const nonce = await json<{ nonce: string; domain: string; chainId: number; statement: string }>(nonceRes);
  if (!nonceRes.ok) throw new LiveError(nonce.error ?? "Could not get a sign-in message.");

  const message = createSiweMessage({
    domain: nonce.domain,
    address: o.address,
    statement: nonce.statement,
    uri: window.location.origin,
    version: "1",
    chainId: nonce.chainId,
    nonce: nonce.nonce,
    issuedAt: new Date(),
  });
  o.onStep("Sign the message in your wallet (no gas)...");
  const signature = await o.sign(message);

  o.onStep("Checking your wallet...");
  const verifyRes = await post("/api/device/verify", { code: start.code, message, signature });
  const verify = await json<{ status?: string }>(verifyRes);
  if (verifyRes.status === 403) throw new LiveError(verify.reason ?? "This wallet does not hold enough $ORTHEX.", false);
  if (!verifyRes.ok) throw new LiveError(verify.error ?? "Sign-in failed.");

  const pollRes = await post("/api/device/poll", { pollToken: start.pollToken });
  const poll = await json<{ status: string; token?: string }>(pollRes);
  if (poll.status !== "approved" || !poll.token) throw new LiveError("Sign-in expired. Try again.");
  return poll.token;
}

export function isUserRejection(err: unknown): boolean {
  for (let e = err as { code?: unknown; name?: unknown; cause?: unknown } | undefined, i = 0; e && i < 10; i++) {
    if (e.code === 4001 || e.name === "UserRejectedRequestError") return true;
    e = e.cause as typeof e;
  }
  return false;
}
