"use client";

import { useState } from "react";
import type { Hex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { useAccount, useConnect, useSignMessage } from "wagmi";
import Link from "next/link";
import { Logo } from "@/components/ox/chrome";
import { BRAND } from "@/lib/landing/content";

const EXPIRED = "This code expired. Run orthex login again.";
const TRY_ANOTHER = "Run orthex login again to try another wallet.";

/** Same rule as the gate's normalizeCode (packages/gate/src/siwe.ts), kept here so no server code ships to the browser. */
function normalizeCode(input: string): string | null {
  const c = input.replace(/[\s-]/g, "").toUpperCase();
  return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(c) ? `${c.slice(0, 4)}-${c.slice(4)}` : null;
}

/** True when the wallet user said no (EIP-1193 code 4001), anywhere in viem's / wagmi's error chain. */
function isUserRejection(err: unknown): boolean {
  for (let e = err as { code?: unknown; name?: unknown; cause?: unknown } | undefined, i = 0; e && i < 10; i++) {
    if (e.code === 4001 || e.name === "UserRejectedRequestError") return true;
    e = e.cause as typeof e;
  }
  return false;
}

type Status =
  | { kind: "idle" }
  | { kind: "working"; text: string }
  | { kind: "approved" }
  | { kind: "denied"; reason: string }
  | { kind: "expired" }
  /** retry: the code is still pending server-side, so signing again with a fresh nonce can work. */
  | { kind: "error"; text: string; retry: boolean };

type NonceResponse = { nonce: string; domain: string; chainId: number; statement: string };

async function errorText(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : fallback;
}

export function LoginClient({ initialCode }: { initialCode: string }) {
  const [codeInput, setCodeInput] = useState(initialCode);
  const [editable] = useState(() => normalizeCode(initialCode) === null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  /** The SIWE domain the server asked us to sign for (from /nonce), shown so the user can check it. */
  const [domain, setDomain] = useState<string | null>(null);
  const { address, isConnected } = useAccount();
  const { connectAsync, connectors } = useConnect();
  const { signMessageAsync } = useSignMessage();

  const code = normalizeCode(codeInput);
  const busy = status.kind === "working";
  const final = status.kind === "approved" || status.kind === "denied" || status.kind === "expired";

  async function connect() {
    if (!(window as { ethereum?: unknown }).ethereum) {
      setStatus({ kind: "error", text: "No browser wallet found. Install MetaMask or Rabby.", retry: false });
      return;
    }
    setStatus({ kind: "working", text: "Waiting for your wallet..." });
    try {
      await connectAsync({ connector: connectors[0] });
      setStatus({ kind: "idle" });
    } catch (err) {
      setStatus({
        kind: "error",
        text: isUserRejection(err) ? "Connection cancelled." : "Could not connect to your wallet.",
        retry: false,
      });
    }
  }

  async function signIn() {
    if (!address) return;
    if (!code) {
      setStatus({ kind: "error", text: "Enter the 8-character code from your terminal.", retry: false });
      return;
    }
    setStatus({ kind: "working", text: "Getting a sign-in message..." });
    try {
      const nonceRes = await fetch(`/api/device/nonce?code=${encodeURIComponent(code)}`, { cache: "no-store" });
      if (nonceRes.status === 404) return setStatus({ kind: "expired" });
      if (nonceRes.status === 400) {
        return setStatus({ kind: "error", text: "That code is not valid. Check it and try again.", retry: false });
      }
      if (!nonceRes.ok) {
        return setStatus({ kind: "error", text: await errorText(nonceRes, "Something went wrong."), retry: true });
      }
      const { nonce, domain: signDomain, chainId, statement } = (await nonceRes.json()) as NonceResponse;
      setDomain(signDomain);
      const message = createSiweMessage({
        domain: signDomain,
        address,
        statement,
        uri: window.location.origin,
        version: "1",
        chainId,
        nonce,
        issuedAt: new Date(),
      });

      setStatus({ kind: "working", text: "Sign the message in your wallet..." });
      let signature: Hex;
      try {
        signature = await signMessageAsync({ account: address, message });
      } catch (err) {
        return setStatus({
          kind: "error",
          text: isUserRejection(err) ? "Signature cancelled." : "Your wallet could not sign the message.",
          retry: false,
        });
      }

      setStatus({ kind: "working", text: "Checking your wallet..." });
      const verifyRes = await fetch("/api/device/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, message, signature }),
        cache: "no-store",
      });
      const body = (await verifyRes.json().catch(() => null)) as { reason?: unknown; error?: unknown } | null;
      if (verifyRes.status === 200) return setStatus({ kind: "approved" });
      if (verifyRes.status === 403) {
        return setStatus({ kind: "denied", reason: typeof body?.reason === "string" ? body.reason : "Access denied." });
      }
      const text = typeof body?.error === "string" ? body.error : "Something went wrong.";
      setStatus({ kind: "error", text, retry: verifyRes.status === 401 || verifyRes.status === 502 });
    } catch {
      setStatus({ kind: "error", text: "Network error. Check your connection.", retry: true });
    }
  }

  const short = address ? `${address.slice(0, 6)}...${address.slice(-4)}` : "";

  return (
    <div className="ox">
    <main className="admin-gate">
      <div className="admin-gate-card">
        <Logo sub="Holder login" />
        <h1 className="h2" style={{ fontSize: 34 }}>Log in to the Orthex CLI</h1>
        <p className="muted" style={{ margin: 0 }}>Connect the wallet that holds {BRAND.ticker} and sign one message. No transaction, no gas, no approval.</p>

        <div className="notice warn">If you did not run <span className="mono">orthex login</span> yourself, close this page.</div>

        <dl className="kv login-kv">
          <dt>{editable ? <label htmlFor="login-code">Code</label> : "Code"}</dt>
          <dd>
            {editable ? (
              <input
                id="login-code"
                className="input mono"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                maxLength={16}
                placeholder="XXXX-XXXX"
                autoComplete="off"
                spellCheck={false}
                disabled={busy || final}
              />
            ) : (
              <span className="mono login-code">{code}</span>
            )}
          </dd>
          {domain && (
            <>
              <dt>Site</dt>
              <dd className="mono">{domain}</dd>
            </>
          )}
          <dt>Wallet</dt>
          <dd className="mono" title={address}>{isConnected ? short : <span className="muted">not connected</span>}</dd>
        </dl>
        <p className="hint" style={{ margin: 0 }}>Check that this matches the code in your terminal{domain ? " and the site in your address bar" : ""}.</p>

        {!final && (
          <div className="row wrap">
            {!isConnected ? (
              <button type="button" className="btn" onClick={connect} disabled={busy} style={{ width: "100%" }}>
                Connect wallet <span className="arr">→</span>
              </button>
            ) : (
              <button type="button" className="btn" onClick={signIn} disabled={busy} style={{ width: "100%" }}>
                {status.kind === "error" && status.retry ? "Try again" : "Sign in"} <span className="arr">→</span>
              </button>
            )}
          </div>
        )}

        <p role="status" aria-live="polite" style={{ margin: 0, minHeight: 22 }}>
          {status.kind === "working" && <span className="muted">{status.text}</span>}
          {status.kind === "approved" && <span className="notice good" style={{ display: "block" }}>Done. Go back to your terminal.</span>}
          {status.kind === "denied" && (
            <span className="notice bad" style={{ display: "block" }}>
              {status.reason} {TRY_ANOTHER}
            </span>
          )}
          {status.kind === "expired" && <span className="notice bad" style={{ display: "block" }}>{EXPIRED}</span>}
          {status.kind === "error" && <span className="notice bad" style={{ display: "block" }}>{status.text}</span>}
        </p>

        <p className="faint" style={{ margin: 0, fontSize: 13.5 }}>
          Signing is free and sends no transaction. Orthex sees only your wallet address, this message and its signature.
        </p>
        <Link href="/" className="btn link" style={{ width: "fit-content" }}>Back to Orthex</Link>
      </div>
    </main>
    </div>
  );
}
