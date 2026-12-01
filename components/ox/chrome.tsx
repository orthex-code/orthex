"use client";
// Site chrome in the Orthex look: one flat dark navbar, the dark footer, scroll reveals.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { OrthexMark } from "@/components/landing/chrome";
import { BRAND } from "@/lib/landing/content";
import { DotMap } from "./space";
import { Icon } from "./ui";
import { CaChip, XLink } from "./token";
import { WalletButton } from "./wallet";

const LINKS: { href: string; label: string; match: (p: string) => boolean }[] = [
  { href: "/#how", label: "How it works", match: () => false },
  { href: "/#access", label: "Access", match: () => false },
  { href: BRAND.installHref, label: "Install", match: (p) => p.startsWith("/install") },
  { href: BRAND.links.docs, label: "Docs", match: (p) => p.startsWith("/docs") },
];

export function Logo({ sub }: { sub?: string }) {
  return (
    <span className="logo">
      <OrthexMark size={30} />
      <span className="word">
        Orthex
        {sub && <small>{sub}</small>}
      </span>
    </span>
  );
}

function useScrolled() {
  const [s, setS] = useState(false);
  useEffect(() => {
    const on = () => setS(window.scrollY > 24);
    on();
    addEventListener("scroll", on, { passive: true });
    return () => removeEventListener("scroll", on);
  }, []);
  return s;
}

export function SiteNav() {
  const pathname = usePathname() ?? "/";
  const scrolled = useScrolled();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  return (
    <>
      <header className={`site-nav ${scrolled ? "scrolled" : ""}`}>
        <Link href="/" aria-label="Orthex home"><Logo /></Link>
        <nav className="links">
          {LINKS.map((l) => (
            <Link key={l.label} href={l.href} className={`navlink ${l.match(pathname) ? "on" : ""}`}>{l.label}</Link>
          ))}
        </nav>
        <div className="end">
          <XLink label={false} className="icon-btn" />
          <div className="nav-wallet"><WalletButton /></div>
          <Link className="btn white nav-app" href={BRAND.terminalHref}>Open app <span className="arr">→</span></Link>
          <button className={`burger ${open ? "open" : ""}`} aria-label={open ? "Close the menu" : "Open the menu"} onClick={() => setOpen((o) => !o)}>
            <i />
            <i />
          </button>
        </div>
      </header>
      {open && (
        <div className="mobile-menu">
          {LINKS.map((l) => (
            <Link key={l.label} href={l.href}>{l.label}</Link>
          ))}
          <XLink />
          <Link className="btn white" href={BRAND.terminalHref}>Open app <span className="arr">→</span></Link>
        </div>
      )}
    </>
  );
}

export function SiteFooter({ afterCta = false }: { afterCta?: boolean }) {
  const col = (title: string, links: [string, string][]) => (
    <div>
      <h4>{title}</h4>
      {links.map(([t, to]) => (
        <Link key={t} href={to}>{t}</Link>
      ))}
    </div>
  );
  return (
    <footer className={`footer ${afterCta ? "after-cta" : ""}`}>
      <div className="container">
        <div className="grid foot-grid">
          <div className="stack lg" style={{ alignContent: "start" }}>
            <Logo />
            <p style={{ margin: 0, maxWidth: 340 }}>A bring-your-own-key AI coding agent. Your code and your model key stay on your machine; {BRAND.ticker} holders unlock the CLI, the desktop app and MCP.</p>
            <div className="stack" style={{ gap: 10, justifyItems: "start" }}>
              <Link className="chiprow" href={BRAND.terminalHref} style={{ padding: "8px 12px" }}>{Icon.terminal}Web demo · free</Link>
              <Link className="chiprow" href={BRAND.cliHref} style={{ padding: "8px 12px" }}>{Icon.code}npm install -g orthex-code</Link>
              <CaChip dark />
              <XLink />
            </div>
          </div>
          {col("Product", [["Web demo", BRAND.terminalHref], ["Install", BRAND.installHref], ["CLI", "/install#cli"], ["MCP", "/install#mcp"], ["Desktop", "/install#desktop"]])}
          {col("Access", [["Holder login", "/login"], ["Access tiers", "/#access"], [BRAND.ticker, "/#token"]])}
          {col("Docs", [["Whitepaper", BRAND.links.docs], ["How it works", "/#how"], ["FAQ", "/#faq"]])}
        </div>
        <div className="row between wrap" style={{ marginTop: 72, paddingTop: 22, borderTop: "1px solid rgba(241, 239, 230, 0.084)", fontSize: 13.5, position: "relative", zIndex: 1 }}>
          <span>© {new Date().getFullYear()} Orthex. Demo figures on this site are labelled DEMO; Orthex never holds wallet keys and never signs.</span>
          <XLink className="row foot-x" />
        </div>
      </div>
      <div className="lines" aria-hidden />
    </footer>
  );
}

/** Adds `.in` to every `.reveal` the first time it scrolls into view (new ones are picked up too). */
function useReveal() {
  const pathname = usePathname();
  useEffect(() => {
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es) {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    const scan = () => document.querySelectorAll(".reveal:not(.in)").forEach((el) => io.observe(el));
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, [pathname]);
}

/** A marketing page in the Orthex look: navbar, the page, footer. Inner pages open on a dark band. */
export function SitePage({ children, band = false }: { children: ReactNode; band?: boolean }) {
  useReveal();
  return (
    <div className="ox ox-page">
      <div className="layer">
        <SiteNav />
        {band && <div className="top-band" aria-hidden><DotMap seed={9} full /></div>}
        {children}
        {/* The landing ends on the CTA card, which the footer tucks under; inner pages get a plain gap. */}
        <SiteFooter afterCta={!band} />
      </div>
    </div>
  );
}
