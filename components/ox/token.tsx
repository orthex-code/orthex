"use client";
// $ORTHEX contract address chip and X link, in the Orthex look. The address is the one set in /admin
// (or ORTHEX_TOKEN_ADDRESS), read from /api/site and refreshed every few seconds, so a CA posted in
// /admin shows on every open page without a reload.
import { useEffect, useState } from "react";
import { BRAND } from "@/lib/landing/content";
import { Icon, short } from "./ui";

export function XIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78Zm-1.08 16.2h1.7L7.4 4.7H5.58Z" />
    </svg>
  );
}

type Site = { contractAddress: string | null; xUrl?: string | null; minHold: string; chainId: number };
let current: Site | null = null;
const subs = new Set<(s: Site) => void>();
let timer: ReturnType<typeof setInterval> | null = null;

async function refresh() {
  try {
    const r = await fetch("/api/site", { cache: "no-store" });
    if (!r.ok) return;
    const s = (await r.json()) as Site;
    current = s;
    subs.forEach((f) => f(s));
  } catch {
    /* offline: keep the last value */
  }
}

/** Public site info (contract address, access rule), shared by every component and kept fresh. */
export function useSite(): Site | null {
  const [s, setS] = useState<Site | null>(current);
  useEffect(() => {
    subs.add(setS);
    if (!current) void refresh();
    if (!timer) {
      timer = setInterval(() => void refresh(), 5_000);
      addEventListener("focus", () => void refresh());
    }
    return () => void subs.delete(setS);
  }, []);
  return s;
}

/** "CA 0x12…abcd [copy]", or "CA Soon" until the address is set in /admin. */
export function CaChip({ dark = false }: { dark?: boolean }) {
  const ca = useSite()?.contractAddress ?? null;
  const [done, setDone] = useState(false);
  if (!ca) {
    return (
      <span className={`ca-chip soon ${dark ? "dark" : ""}`} title={`${BRAND.ticker} contract address: coming soon`}>
        <b>CA</b>
        <span>Soon</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`ca-chip ${dark ? "dark" : ""}`}
      title={`Copy the ${BRAND.ticker} contract address: ${ca}`}
      onClick={() => {
        void navigator.clipboard.writeText(ca).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        });
      }}
    >
      <b>CA</b>
      <span className="mono">{short(ca, 6)}</span>
      <i>{done ? Icon.check : Icon.copy}</i>
    </button>
  );
}

/** The project's X account as set in /admin; nothing at all until one is set. */
export function XLink({ label = true, className = "x-link", soon = false }: { label?: boolean; className?: string; soon?: boolean }) {
  const url = useSite()?.xUrl ?? null;
  if (!url) {
    // `soon`: hold the X spot next to the CA chip until the account is set in /admin.
    return soon ? (
      <span className={`${className} soon`} title="Orthex on X: coming soon">
        <XIcon />
        {label && <span>Soon</span>}
      </span>
    ) : null;
  }
  const handle = `@${url.replace(/\/+$/, "").split("/").pop()}`;
  return (
    <a className={className} href={url} target="_blank" rel="noreferrer" aria-label={`Orthex on X (${handle})`} title={`Orthex on X (${handle})`}>
      <XIcon />
      {label && <span>{handle}</span>}
    </a>
  );
}

export const GITHUB_URL = "https://github.com/orthex-code/orthex";

export function GitHubIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}

/** The project's public GitHub repository (code and desktop releases). */
export function GitHubLink({ label = true, className = "x-link" }: { label?: boolean; className?: string }) {
  return (
    <a className={className} href={GITHUB_URL} target="_blank" rel="noreferrer" aria-label="Orthex on GitHub" title="Orthex on GitHub (orthex-code/orthex)">
      <GitHubIcon />
      {label && <span>GitHub</span>}
    </a>
  );
}
