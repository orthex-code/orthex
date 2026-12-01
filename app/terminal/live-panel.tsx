// Client-only: loaded with next/dynamic from the "use client" page, only when GO LIVE is pressed (wagmi is heavy).
import { useState } from "react";
import { useAccount, useConnect, useSignMessage } from "wagmi";
import { WalletProviders } from "../login/wallet";
import { isUserRejection, LiveError, walletLogin } from "./live-session";

type Status = { kind: "idle" } | { kind: "working"; text: string } | { kind: "error"; text: string; retry: boolean };

const btn =
  "cursor-pointer border-0 bg-[#d97757] px-[14px] py-[8px] font-[inherit] text-black disabled:cursor-default disabled:opacity-50";
const ghost = "cursor-pointer border border-[#d97757]/60 bg-transparent px-[14px] py-[8px] font-[inherit] text-[#d97757]";

function Dialog({ onLive, onClose }: { onLive: (jwt: string) => void; onClose: () => void }) {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const { address, isConnected } = useAccount();
  const { connectAsync, connectors } = useConnect();
  const { signMessageAsync } = useSignMessage();
  const busy = status.kind === "working";
  const step = (text: string) => setStatus({ kind: "working", text });

  async function connect() {
    if (!(window as { ethereum?: unknown }).ethereum) {
      return setStatus({ kind: "error", text: "No browser wallet found. Install MetaMask or Rabby.", retry: false });
    }
    step("Waiting for your wallet...");
    try {
      await connectAsync({ connector: connectors[0] });
      setStatus({ kind: "idle" });
    } catch (err) {
      setStatus({ kind: "error", text: isUserRejection(err) ? "Connection cancelled." : "Could not connect to your wallet.", retry: true });
    }
  }

  async function goLive() {
    if (!address) return;
    try {
      onLive(await walletLogin({ address, sign: (message) => signMessageAsync({ account: address, message }), onStep: step }));
    } catch (err) {
      if (isUserRejection(err)) return setStatus({ kind: "error", text: "Signature cancelled.", retry: true });
      if (err instanceof LiveError) return setStatus({ kind: "error", text: err.message, retry: err.retry });
      setStatus({ kind: "error", text: "Network error. Check your connection.", retry: true });
    }
  }

  const short = address ? `${address.slice(0, 6)}...${address.slice(-4)}` : "";
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-title"
      className="fixed inset-0 z-30 grid place-items-center bg-[#1f1e1d]/80 p-[16px]"
    >
      <div className="flex w-full max-w-[560px] flex-col gap-[14px] border border-[#d97757]/70 bg-[#1f1e1d] p-[20px] text-[18px] leading-[1.35]">
        <h2 id="live-title" className="m-0 text-[24px] tracking-[0.08em]">
          GO LIVE / HOLDERS
        </h2>
        <p className="m-0">
          Runs the real Orthex agent in this tab, on a sample project or a folder you open. Sign in with a wallet that
          holds $ORTHEX (a signature, no gas).
        </p>
        <p className="m-0 opacity-80">
          Your key goes only to your provider and is gone when you close the tab. It can read and edit files but cannot
          run commands: use the CLI or desktop app for that.
        </p>
        {status.kind !== "idle" && (
          <p role="status" className={`m-0 ${status.kind === "error" ? "text-[#ff8466]" : ""}`}>
            {status.kind === "working" ? `> ${status.text}` : status.text}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-[10px]">
          {!isConnected ? (
            <button type="button" className={btn} onClick={connect} disabled={busy}>
              CONNECT WALLET ↵
            </button>
          ) : (
            <button
              type="button"
              className={btn}
              onClick={goLive}
              disabled={busy || (status.kind === "error" && !status.retry)}
            >
              SIGN IN AND GO LIVE ↵
            </button>
          )}
          <button type="button" className={ghost} onClick={onClose} disabled={busy}>
            CANCEL
          </button>
          {short && <span className="opacity-70">{short}</span>}
        </div>
      </div>
    </div>
  );
}

export default function LivePanel(props: { onLive: (jwt: string) => void; onClose: () => void }) {
  return (
    <WalletProviders>
      <Dialog {...props} />
    </WalletProviders>
  );
}
