"use client";
// Line icons and small helpers from the Orthex design system.
import { useState, type ReactNode } from "react";

// ------------------------------------------------------------------ icons (16px line icons)
const P = (d: ReactNode) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
);
export const Icon = {
  grid: P(<><rect x="2" y="2" width="5" height="5" rx="1.2" /><rect x="9" y="2" width="5" height="5" rx="1.2" /><rect x="2" y="9" width="5" height="5" rx="1.2" /><rect x="9" y="9" width="5" height="5" rx="1.2" /></>),
  play: P(<><rect x="2" y="2" width="12" height="12" rx="3" /><path d="M6.5 5.5v5l4-2.5z" /></>),
  list: P(<><path d="M5.5 4h8M5.5 8h8M5.5 12h8" /><circle cx="2.5" cy="4" r=".6" /><circle cx="2.5" cy="8" r=".6" /><circle cx="2.5" cy="12" r=".6" /></>),
  store: P(<><rect x="2" y="3" width="12" height="10" rx="2" /><path d="M2 7h12M6 10h4" /></>),
  dir: P(<><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M5 6h6M5 9h4" /></>),
  code: P(<><path d="m5.5 4.5-3 3.5 3 3.5M10.5 4.5l3 3.5-3 3.5" /></>),
  stake: P(<><ellipse cx="8" cy="4" rx="5.5" ry="2" /><path d="M2.5 4v4c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2V4M2.5 8v4c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2V8" /></>),
  book: P(<><path d="M2.5 3.5c2-1 4-1 5.5 0v10c-1.5-1-3.5-1-5.5 0zM13.5 3.5c-2-1-4-1-5.5 0v10c1.5-1 3.5-1 5.5 0z" /></>),
  help: P(<><circle cx="8" cy="8" r="6" /><path d="M6.3 6.2a1.8 1.8 0 1 1 2.5 1.7c-.5.2-.8.6-.8 1.1v.4M8 11.6v.1" /></>),
  shield: P(<><path d="M8 1.8 13 4v4c0 3-2.2 5.3-5 6.2C5.2 13.3 3 11 3 8V4z" /><path d="m5.8 8 1.5 1.5 3-3" /></>),
  arrow: P(<path d="M3 8h10M9 4l4 4-4 4" />),
  ext: P(<><path d="M9 3h4v4M13 3 7.5 8.5" /><path d="M12 9.5V13H3V4h3.5" /></>),
  copy: P(<><rect x="5" y="5" width="8.5" height="8.5" rx="1.8" /><path d="M11 5V3.8c0-1-.8-1.8-1.8-1.8H3.8C2.8 2 2 2.8 2 3.8v5.4c0 1 .8 1.8 1.8 1.8H5" /></>),
  check: P(<path d="m3 8.5 3 3 7-7" />),
  chev: P(<path d="m4.5 6 3.5 3.5L11.5 6" />),
  wallet: P(<><rect x="2" y="3.5" width="12" height="9.5" rx="2" /><path d="M11 8.3h.1M2 6h9.5" /></>),
  key: P(<><circle cx="5.5" cy="10.5" r="3" /><path d="m7.6 8.4 5.9-5.9M11.5 4.5 13 6" /></>),
  bolt: P(<path d="M8.8 1.8 3.5 9h4l-.8 5.2L12.5 7h-4z" />),
  undo: P(<><path d="M5 3.5 2 6.5l3 3" /><path d="M2 6.5h7a4.5 4.5 0 0 1 0 9H7" /></>),
  terminal: P(<><rect x="1.8" y="2.5" width="12.4" height="11" rx="2" /><path d="m4.5 6.5 2 1.8-2 1.8M8 10.5h3.5" /></>),
  eye: P(<><path d="M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8z" /><circle cx="8" cy="8" r="1.9" /></>),
  plug: P(<><path d="M6 2v3M10 2v3M4.5 5h7v2.5a3.5 3.5 0 0 1-7 0zM8 11v3" /></>),
  monitor: P(<><rect x="1.8" y="2.5" width="12.4" height="8.5" rx="1.8" /><path d="M5.5 14h5M8 11v3" /></>),
  cpu: P(<><rect x="4" y="4" width="8" height="8" rx="1.5" /><path d="M6.5 1.8v2M9.5 1.8v2M6.5 12.2v2M9.5 12.2v2M1.8 6.5h2M1.8 9.5h2M12.2 6.5h2M12.2 9.5h2" /></>),
};

// ------------------------------------------------------------------ brand

export const short = (a?: string | null, n = 4) => (a ? `${a.slice(0, 2 + n)}…${a.slice(-n)}` : "–");

export function Copy({ text, label = "copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="copy"
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      <span style={{ width: 13, height: 13, display: "inline-flex" }}>{done ? Icon.check : Icon.copy}</span>
      {done ? "copied" : label}
    </button>
  );
}

