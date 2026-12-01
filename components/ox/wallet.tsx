"use client";
// Navbar wallet button: connects the browser wallet (OKX, MetaMask, Rabby, ...) through window.ethereum and shows
// the address. It only reads the address: no signature, no transaction. The holder check happens at /login.
import { useEffect, useState } from "react";
import { Icon, short } from "./ui";

type Eip1193 = {
  request(a: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(ev: string, fn: (...a: unknown[]) => void): void;
  removeListener?(ev: string, fn: (...a: unknown[]) => void): void;
};
const KEY = "orthex.wallet";
const eth = () => (typeof window === "undefined" ? undefined : (window as unknown as { ethereum?: Eip1193 }).ethereum);

/** Deterministic dithered avatar from the address, in the site's terracotta. */
function Glyph({ seed, size = 18 }: { seed: string; size?: number }) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const cells: boolean[] = [];
  for (let i = 0; i < 64; i++) {
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    cells.push((h & 0xff) > 120);
  }
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" style={{ borderRadius: size / 2, background: "#3a2a22", flex: "none" }} shapeRendering="crispEdges" aria-hidden>
      {cells.map((on, i) => (on ? <rect key={i} x={i % 8} y={Math.floor(i / 8)} width="1" height="1" fill="#d97757" /> : null))}
    </svg>
  );
}

export function WalletButton() {
  const [address, setAddress] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    const w = eth();
    if (!w) return;
    // Reconnect silently only when the visitor connected before (eth_accounts never opens a prompt).
    if (localStorage.getItem(KEY) === "1") {
      void w.request({ method: "eth_accounts" }).then((a) => setAddress((a as string[])[0] ?? null)).catch(() => {});
    }
    const on = (a: unknown) => {
      const next = (a as string[])[0] ?? null;
      setAddress(next);
      if (!next) localStorage.removeItem(KEY);
    };
    w.on?.("accountsChanged", on);
    return () => w.removeListener?.("accountsChanged", on);
  }, []);

  const connect = async () => {
    const w = eth();
    if (!w) {
      setMsg("No browser wallet found. Install OKX Wallet, MetaMask or Rabby.");
      setTimeout(() => setMsg(null), 3500);
      return;
    }
    try {
      const a = (await w.request({ method: "eth_requestAccounts" })) as string[];
      if (a[0]) {
        setAddress(a[0]);
        localStorage.setItem(KEY, "1");
      }
    } catch {
      /* the visitor closed the wallet prompt */
    }
  };

  if (!address) {
    return (
      <div style={{ position: "relative" }}>
        <button type="button" className="btn sm" onClick={() => void connect()}>Connect wallet</button>
        {msg && <div className="menu wallet-msg">{msg}</div>}
      </div>
    );
  }
  return (
    <div style={{ position: "relative" }}>
      <button type="button" className="btn ghost sm" onClick={() => setOpen((o) => !o)}>
        <Glyph seed={address.toLowerCase()} />
        <span className="mono">{short(address)}</span>
      </button>
      {open && (
        <div className="menu" style={{ right: 0, left: "auto", transform: "none", top: 48, minWidth: 260 }} onMouseLeave={() => setOpen(false)}>
          <div style={{ padding: "8px 12px" }}>
            <div className="eyebrow" style={{ color: "#b7b5a9" }}>Connected wallet</div>
            <div className="mono" style={{ fontSize: 12, marginTop: 4, overflowWrap: "anywhere", color: "#fff" }}>{address}</div>
          </div>
          <a onClick={() => void navigator.clipboard.writeText(address)} style={{ cursor: "pointer", gridTemplateColumns: "20px 1fr" }}><span style={{ width: 14, display: "inline-flex" }}>{Icon.copy}</span><b>Copy address</b></a>
          <a href="/login" style={{ gridTemplateColumns: "20px 1fr" }}><span style={{ width: 14, display: "inline-flex" }}>{Icon.key}</span><b>Holder login for the CLI</b></a>
          <a onClick={() => { localStorage.removeItem(KEY); setAddress(null); setOpen(false); }} style={{ cursor: "pointer", gridTemplateColumns: "20px 1fr" }}><span style={{ width: 14, display: "inline-flex" }}>{Icon.undo}</span><b>Disconnect</b></a>
        </div>
      )}
    </div>
  );
}
