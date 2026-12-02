"use client";
// /admin: the owner signs in with their wallet and sets the $ORTHEX contract address. The server decides who is an
// admin (ORTHEX_ADMIN_WALLETS); this page only signs and calls /api/admin/*.
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { useAccount, useConnect, useSignMessage } from "wagmi";
import Link from "next/link";
import { Logo } from "@/components/ox/chrome";
import { Icon } from "@/components/ox/ui";
import { BRAND } from "@/lib/landing/content";


type View = {
  wallet: string;
  settings: { contractAddress?: string; xUrl?: string; updatedAt?: string; updatedBy?: string };
  rule: string;
  chainId: number;
  envContract: string | null;
};

type Status = { kind: "idle" | "working" | "ok" | "error"; text?: string };

async function errorText(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : fallback;
}

function isUserRejection(err: unknown): boolean {
  for (let e = err as { code?: unknown; name?: unknown; cause?: unknown } | undefined, i = 0; e && i < 10; i++) {
    if (e.code === 4001 || e.name === "UserRejectedRequestError") return true;
    e = e.cause as typeof e;
  }
  return false;
}

export function AdminClient() {
  const { address, isConnected } = useAccount();
  const { connectAsync, connectors } = useConnect();
  const { signMessageAsync } = useSignMessage();
  const [view, setView] = useState<View | null>(null);
  const [input, setInput] = useState("");
  const [xInput, setXInput] = useState("");
  const handleOf = (u?: string) => (u ? `@${u.split("/").pop()}` : "");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const busy = status.kind === "working";

  // A session cookie from earlier in the hour still works.
  useEffect(() => {
    fetch("/api/admin/settings", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<View>) : null))
      .then((v) => {
        if (v) {
          setView(v);
          setInput(v.settings.contractAddress ?? "");
          setXInput(handleOf(v.settings.xUrl));
        }
      })
      .catch(() => {});
  }, []);

  async function connect() {
    if (!(window as { ethereum?: unknown }).ethereum) {
      return setStatus({ kind: "error", text: "No browser wallet found. Install MetaMask or Rabby." });
    }
    setStatus({ kind: "working", text: "Waiting for your wallet..." });
    try {
      await connectAsync({ connector: connectors[0] });
      setStatus({ kind: "idle" });
    } catch (err) {
      setStatus({ kind: "error", text: isUserRejection(err) ? "Connection cancelled." : "Could not connect to your wallet." });
    }
  }

  async function signIn() {
    if (!address) return;
    setStatus({ kind: "working", text: "Getting a sign-in message..." });
    try {
      const nRes = await fetch("/api/admin/nonce", { cache: "no-store" });
      if (!nRes.ok) return setStatus({ kind: "error", text: await errorText(nRes, "Admin sign-in is not available.") });
      const n = (await nRes.json()) as { nonce: string; domain: string; chainId: number; statement: string };
      const message = createSiweMessage({
        domain: n.domain,
        address,
        statement: n.statement,
        uri: window.location.origin,
        version: "1",
        chainId: n.chainId,
        nonce: n.nonce,
        issuedAt: new Date(),
      });
      setStatus({ kind: "working", text: "Sign the message in your wallet (no gas)..." });
      let signature: Hex;
      try {
        signature = await signMessageAsync({ account: address, message });
      } catch (err) {
        return setStatus({ kind: "error", text: isUserRejection(err) ? "Signature cancelled." : "Your wallet could not sign." });
      }
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, signature }),
        cache: "no-store",
      });
      if (!res.ok) return setStatus({ kind: "error", text: await errorText(res, "Sign-in failed.") });
      const v = (await res.json()) as View;
      setView(v);
      setInput(v.settings.contractAddress ?? "");
      setXInput(handleOf(v.settings.xUrl));
      setStatus({ kind: "idle" });
    } catch {
      setStatus({ kind: "error", text: "Network error. Check your connection." });
    }
  }

  /** Sends one change: the contract address or the X account. */
  async function put(change: { contractAddress?: string | null; xUrl?: string | null }, done: string) {
    setStatus({ kind: "working", text: "Saving..." });
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
        cache: "no-store",
      });
      if (res.status === 401) {
        setView(null);
        return setStatus({ kind: "error", text: "Your admin session ended. Sign in again." });
      }
      if (!res.ok) return setStatus({ kind: "error", text: await errorText(res, "Could not save.") });
      const v = (await res.json()) as View;
      setView(v);
      setInput(v.settings.contractAddress ?? "");
      setXInput(handleOf(v.settings.xUrl));
      setStatus({ kind: "ok", text: done });
    } catch {
      setStatus({ kind: "error", text: "Network error. Check your connection." });
    }
  }

  const save = (clear = false) =>
    put({ contractAddress: clear ? null : input.trim() }, clear ? "CA removed. The site shows 'Soon'." : "Saved. The gate and the site use it now.");
  const saveX = (clear = false) =>
    put({ xUrl: clear ? null : xInput.trim() }, clear ? "X account removed from the site." : "Saved. The X link shows on the site within seconds.");

  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => {});
    setView(null);
    setStatus({ kind: "idle" });
  }

  const short = address ? `${address.slice(0, 6)}...${address.slice(-4)}` : "";
  const current = view?.settings.contractAddress ?? null;
  const changed = view !== null && input.trim().toLowerCase() !== (current ?? "");

  const statusLine = (
    <p role="status" aria-live="polite" style={{ margin: 0, minHeight: 22 }}>
      {status.kind === "working" && <span className="muted">{status.text}</span>}
      {status.kind === "ok" && <span className="notice good" style={{ display: "block" }}>{status.text}</span>}
      {status.kind === "error" && <span className="notice bad" style={{ display: "block" }}>{status.text}</span>}
    </p>
  );

  if (!view) {
    return (
      <div className="ox">
        <main className="admin-gate">
          <div className="admin-gate-card">
            <Logo sub="Operator console" />
            <h1 className="h2" style={{ fontSize: 34 }}>Sign in to the console</h1>
            <p className="muted" style={{ margin: 0 }}>
              Only admin wallets can sign in. Your wallet signs a one-time message: no transaction, no gas. From here you set the {BRAND.ticker} contract address the site and the holder gate use.
            </p>
            <dl className="kv login-kv">
              <dt>Wallet</dt>
              <dd className="mono" title={address}>{isConnected ? short : <span className="muted">not connected</span>}</dd>
            </dl>
            {!isConnected ? (
              <button type="button" className="btn" onClick={connect} disabled={busy} style={{ width: "100%" }}>Connect the admin wallet <span className="arr">→</span></button>
            ) : (
              <button type="button" className="btn" onClick={signIn} disabled={busy} style={{ width: "100%" }}>Sign in with this wallet <span className="arr">→</span></button>
            )}
            {statusLine}
            <Link href="/" className="btn link" style={{ width: "fit-content" }}>Back to the site</Link>
          </div>
        </main>
      </div>
    );
  }

  const now = current ?? view.envContract;
  return (
    <div className="ox">
      <div className="app admin">
        <aside className="side">
          <Link href="/"><Logo sub="Operator console" /></Link>
          <nav>
            <a className="item on" href="#token">{Icon.bolt}<span>Token, CA &amp; X</span></a>
          </nav>
          <div className="foot">
            <Link href="/" className="item">{Icon.play}<span>Open the site</span></Link>
            <div className="item" style={{ cursor: "default" }}>{Icon.key}<span>Signed in <span className="mono">{`${view.wallet.slice(0, 6)}…${view.wallet.slice(-4)}`}</span></span></div>
            <button type="button" className="item" onClick={signOut} disabled={busy}>{Icon.undo}<span>Sign out</span></button>
          </div>
        </aside>
        <div className="main">
          <header className="topbar">
            <span className="crumb">Operator / <b>Token, CA &amp; X</b></span>
            <span className="pill">chain {view.chainId}</span>
          </header>
          <div className="content">
            <div className="page" id="token">
              <div className="page-head">
                <h1 className="h1">Token, CA &amp; X</h1>
                <p className="lead">The {BRAND.ticker} contract address (checked by the holder gate at every login, {view.rule}) and the X account shown on the site. Saving updates every open page within seconds, with no redeploy.</p>
              </div>
              <div className="admin-token">
                <div className="card grid" style={{ gap: 16 }}>
                  <label className="field">
                    <span>Token contract address (CA)</span>
                    <input
                      id="contract"
                      className="input mono"
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      maxLength={64}
                      placeholder="0x… (empty: the site shows “Soon”)"
                      autoComplete="off"
                      spellCheck={false}
                      disabled={busy}
                    />
                  </label>
                  <p className="hint" style={{ margin: 0 }}>The gate checks balances on this contract from the next login. Check the address twice: a wrong one locks holders out.</p>
                  <div className="row wrap">
                    <button type="button" className="btn" onClick={() => save()} disabled={busy || !changed || !input.trim()}>Save and publish</button>
                    {current && <button type="button" className="btn ghost" onClick={() => save(true)} disabled={busy}>Remove CA</button>}
                  </div>
                  <hr className="sep" />
                  <label className="field">
                    <span>X account</span>
                    <input
                      id="x-account"
                      className="input"
                      value={xInput}
                      onChange={(e) => setXInput(e.target.value)}
                      maxLength={200}
                      placeholder="@orthex or https://x.com/orthex (empty: no X link)"
                      autoComplete="off"
                      spellCheck={false}
                      disabled={busy}
                    />
                  </label>
                  <div className="row wrap">
                    <button type="button" className="btn" onClick={() => saveX()} disabled={busy || !xInput.trim() || xInput.trim() === handleOf(view.settings.xUrl)}>Save X account</button>
                    {view.settings.xUrl && <button type="button" className="btn ghost" onClick={() => saveX(true)} disabled={busy}>Remove X</button>}
                  </div>
                  {statusLine}
                </div>
                <div className="card grid" style={{ gap: 16 }}>
                  <div className="eyebrow">Live on the site</div>
                  <div className="grid" style={{ gap: 6 }}>
                    <span className="label">CA</span>
                    {now ? <span className="mono" style={{ wordBreak: "break-all", fontSize: 13.5 }}>{now}{!current && " (env)"}</span> : <span className="muted">Not set. The site shows “CA Soon”.</span>}
                  </div>
                  <div className="grid" style={{ gap: 6 }}>
                    <span className="label">X account</span>
                    {view.settings.xUrl ? <a href={view.settings.xUrl} target="_blank" rel="noreferrer" className="blue">{handleOf(view.settings.xUrl)}</a> : <span className="muted">Not set. No X link on the site.</span>}
                  </div>
                  <div className="grid" style={{ gap: 6 }}>
                    <span className="label">Holder rule</span>
                    <span>{view.rule}</span>
                  </div>
                  {view.settings.updatedAt && (
                    <span className="muted" style={{ fontSize: 13 }}>
                      Last change {new Date(view.settings.updatedAt).toLocaleString()} by <span className="mono">{view.settings.updatedBy?.slice(0, 6)}…{view.settings.updatedBy?.slice(-4)}</span>.
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
          <footer className="statusbar">
            <span><span className="dot" />Robinhood Chain · {view.chainId}</span>
            <span>{view.rule}</span>
          </footer>
        </div>
      </div>
    </div>
  );
}
