"use client";
// Header, hero/docked composer, floating composer and cookie banner.
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BRAND, COOKIE, HERO, NAV, PLACEHOLDERS } from "@/lib/landing/content";
import { BREAKPOINT_LOOP_SCROLL } from "@/lib/landing/events";
import { prefersReducedMotion } from "@/lib/landing/media";
import { Container, ICON, Lucide, PillLink, ScrambleLabel, SendIcon, onAnchorClick, useReveal } from "./primitives";

/* ================================================================== */
/* Logo                                                                */
/* ================================================================== */
/**
 * The Orthex mark: a wheel of four pieces split by an X, each with a rounded V notch from the rim, in the hero's
 * terracotta gradient. Same geometry as app/icon.svg and public/images/landing/orthex-mark.svg (64 grid, which add a
 * charcoal tile). Built as a mask: the disc ∩ four offset circles, minus the X gap and the notches.
 */
const MARK_PIECES: [number, number][] = [[32.0, 9.8], [54.2, 32.0], [32.0, 54.2], [9.8, 32.0]];
const MARK_NOTCHES = ["M25.33 8.00L30.15 19.57A2.0 2.0 0 0 0 33.85 19.57L38.67 8.00Z", "M56.00 25.33L44.43 30.15A2.0 2.0 0 0 0 44.43 33.85L56.00 38.67Z", "M38.67 56.00L33.85 44.43A2.0 2.0 0 0 0 30.15 44.43L25.33 56.00Z", "M8.00 38.67L19.57 33.85A2.0 2.0 0 0 0 19.57 30.15L8.00 25.33Z"];

export function OrthexMark({ size = 18, className = "" }: { size?: number; className?: string }) {
  const id = `ox${useId().replace(/:/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="10 10 44 44" fill="none" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id={`${id}g`} x1="12" y1="12" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#e08a66" />
          <stop offset="1" stopColor="#b4552d" />
        </linearGradient>
        <clipPath id={`${id}c`}>
          <circle cx="32" cy="32" r="20.0" />
        </clipPath>
        <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
          <rect width="64" height="64" fill="#000" />
          <g fill="#fff" clipPath={`url(#${id}c)`}>
            {MARK_PIECES.map(([cx, cy]) => (
              <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={16.5} />
            ))}
          </g>
          <g fill="#000">
            <rect x="31.15" y="4" width="1.70" height="56" transform="rotate(45 32 32)" />
            <rect x="31.15" y="4" width="1.70" height="56" transform="rotate(-45 32 32)" />
            {MARK_NOTCHES.map((d) => (
              <path key={d} d={d} />
            ))}
          </g>
        </mask>
      </defs>
      <rect width="64" height="64" fill={`url(#${id}g)`} mask={`url(#${id}m)`} />
    </svg>
  );
}

/** The contract address in the hero: click to copy (only once it is set in /admin). */
export function ContractChip() {
  const [address, setAddress] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/site", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { contractAddress?: string | null } | null) => alive && setAddress(s?.contractAddress ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const copy = async () => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard refused: the address stays selectable */
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      disabled={!address}
      aria-label={address ? `Copy the ${BRAND.ticker} contract address ${address}` : `${BRAND.ticker} contract address: ${BRAND.contractPending}`}
      className="interactive-quiet flex max-w-full flex-wrap items-center justify-center gap-x-2 rounded-pill border border-ink/25 px-4 py-2 text-label text-ink-muted enabled:cursor-pointer"
    >
      <span className="font-semibold tracking-[0.2em] text-ink">CA</span>
      {address ? (
        <>
          {/* Phones show the ends; the whole address is copied either way. */}
          <span className="font-mono text-ink sm:hidden">{`${address.slice(0, 6)}…${address.slice(-4)}`}</span>
          <span className="hidden font-mono break-all text-ink sm:inline">{address}</span>
        </>
      ) : (
        <span className="font-mono text-ink">{BRAND.contractPending}</span>
      )}
      {address && <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>}
    </button>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-[5px] text-ink">
      {!compact && <OrthexMark size={19} />}
      <span
        className="font-display text-[20px] leading-none font-black tracking-[-0.01em]"
        style={{ fontVariationSettings: '"ROND" 100' }}
      >
        {BRAND.name}
      </span>
    </span>
  );
}

/* ================================================================== */
/* Header                                                              */
/* ================================================================== */
export function Header() {
  const reveal = useReveal();
  const [open, setOpen] = useState(false);
  return (
    <div className="reveal fixed inset-x-0 top-0 z-50" data-reveal={reveal}>
      <header className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-[15px] px-page-gutter py-5 md:flex md:justify-between">
        {/* mobile menu */}
        <div className="relative size-10 justify-self-start md:hidden">
          <div
            className={`surface-plate absolute top-0 left-0 grid overflow-hidden rounded-card text-ink transition-[width,grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${
              open ? "w-[136px] grid-rows-[auto_1fr]" : "w-10 grid-rows-[auto_0fr]"
            }`}
          >
            <button
              type="button"
              aria-label={open ? "Close menu" : "Menu"}
              aria-expanded={open}
              aria-controls="site-menu"
              onClick={() => setOpen((v) => !v)}
              className="interactive-quiet flex size-10 items-center justify-center"
            >
              {open ? (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                  <path d="M2.5 2.5L11.5 11.5M11.5 2.5L2.5 11.5" stroke="currentColor" strokeWidth="1.2" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                  <path d="M1.5 3.5H12.5M1.5 7H12.5M1.5 10.5H12.5" stroke="currentColor" strokeWidth="1.2" />
                </svg>
              )}
            </button>
            <div className="min-h-0 overflow-hidden" inert={!open}>
              <nav
                id="site-menu"
                className={`flex flex-col pb-[22px] text-label transition-[opacity,filter] duration-200 ease-out motion-reduce:transition-none ${
                  open ? "opacity-100 blur-0" : "opacity-0 blur-[3px]"
                }`}
              >
                {NAV.mobile.map((l) => (
                  <a
                    key={l.label}
                    href={l.href}
                    onClick={(e) => {
                      setOpen(false);
                      onAnchorClick(e, l.href);
                    }}
                    className="interactive-quiet px-3.5 py-3.75"
                    {...(/^https?:/.test(l.href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                  >
                    <ScrambleLabel text={l.label} />
                  </a>
                ))}
              </nav>
            </div>
          </div>
        </div>

        <Link aria-label={BRAND.name} className="justify-self-center md:justify-self-auto" href="/">
          <span className="md:hidden">
            <Logo compact />
          </span>
          <span className="hidden md:block">
            <Logo />
          </span>
        </Link>

        <div className="flex items-center justify-self-end gap-[15px]">
          <nav className="hidden items-center gap-1.5 text-label text-ink md:flex">
            {NAV.pills.map((l) => (
              <a
                key={l.label}
                href={l.href}
                onClick={(e) => onAnchorClick(e, l.href)}
                className="surface-plate interactive-quiet rounded-pill px-2.5 py-2"
              >
                <ScrambleLabel text={l.label} />
              </a>
            ))}
          </nav>
          <span className="md:hidden">
            <PillLink href={NAV.cta.href} label={NAV.cta.mobileLabel} size="touch" />
          </span>
          <span className="hidden md:block">
            <PillLink href={NAV.cta.href} label={NAV.cta.label} size="touch" />
          </span>
        </div>
      </header>
    </div>
  );
}

/* ================================================================== */
/* Composer                                                            */
/* ================================================================== */
function usePlaceholderCycle() {
  const [index, setIndex] = useState(0);
  return {
    text: PLACEHOLDERS[index % PLACEHOLDERS.length],
    index,
    advance: () => setIndex((i) => (i + 1) % PLACEHOLDERS.length),
  };
}

function goToTerminal(router: ReturnType<typeof useRouter>, prompt: string) {
  const q = prompt.trim();
  // scroll: false: both pages are fixed full-screen layers, so there is nothing for the router to scroll.
  router.push(q ? `${BRAND.terminalHref}?q=${encodeURIComponent(q)}` : BRAND.terminalHref, { scroll: false });
}

function Menu({
  label,
  title,
  items,
  value,
  onSelect,
  align = "left",
  badge,
  className = "",
}: {
  label: string;
  title: string;
  items: { value: string; hint: string }[];
  value: string;
  onSelect: (v: string) => void;
  align?: "left" | "right";
  badge?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative inline-flex">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${title}: ${value}`}
        title={title}
        onClick={() => setOpen((v) => !v)}
        className={`interactive-tint flex h-8 shrink-0 items-center whitespace-nowrap rounded-full px-1 text-caption text-ink md:h-7 md:px-2 ${className}`}
      >
        <span className="max-w-[132px] truncate">{label}</span>
      </button>
      {open && (
        <div
          role="menu"
          className={`surface-plate absolute top-[calc(100%+4px)] z-20 flex w-[200px] flex-col gap-0.5 rounded-[14px] p-1 text-left shadow-[0_8px_24px_rgba(0,0,0,0.08)] ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {items.map((it) => (
            <button
              key={it.value}
              type="button"
              role="menuitemradio"
              aria-checked={it.value === value}
              onClick={() => {
                onSelect(it.value);
                setOpen(false);
              }}
              className="interactive-tint flex flex-col items-start gap-1 rounded-[10px] px-2.5 py-2 text-left"
            >
              <span className="flex w-full items-center gap-1.5 text-caption text-ink">
                {it.value}
                {it.value === value && <Lucide d={ICON.check} className="ml-auto size-3" />}
              </span>
              <span className="text-[9px] leading-[1.2] text-ink-muted">{it.hint}</span>
            </button>
          ))}
          {badge && (
            <span className="m-1 self-start rounded-full border border-warning/25 bg-warning/8 px-1.5 py-0.5 text-[8px] font-semibold text-warning">
              {badge}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function Composer({ variant }: { variant: "hero" | "docked" }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [permission, setPermission] = useState(HERO.permission);
  const [model, setModel] = useState(HERO.model);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const ph = usePlaceholderCycle();
  const reduced = useRef(false);

  useEffect(() => {
    reduced.current = prefersReducedMotion();
  }, []);

  // auto-grow from a 28px minimum (32 on touch) up to max-h-45
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const min = window.matchMedia("(pointer: coarse)").matches ? 32 : 28;
    ta.style.height = "0px";
    ta.style.height = `${Math.max(min, ta.scrollHeight)}px`;
    ta.style.overflow = ta.scrollHeight > 180 ? "auto" : "hidden";
  }, [value]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!value.trim()) return;
    goToTerminal(router, value);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  const empty = value.trim().length === 0;

  return (
    <form data-composer={variant} className="flex w-full flex-col" onSubmit={submit}>
      <div
        onClick={() => taRef.current?.focus()}
        className="surface-plate relative flex cursor-text flex-col overflow-hidden rounded-[24px] py-[7px] pr-[7px] pl-4 md:py-[9px] md:pr-[9px] md:pl-5"
      >
        <div className="flex min-w-0 items-end gap-3">
          <div className="relative min-w-0 flex-1">
            <textarea
              ref={taRef}
              aria-label={HERO.inputLabel}
              maxLength={2500}
              rows={1}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={onKeyDown}
              className="scrollbar-quiet block max-h-45 w-full resize-none overflow-hidden bg-transparent py-1.5 text-body text-ink outline-none"
              style={{ height: 28 }}
            />
            {empty && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden py-1.5 text-body text-ink-muted"
              >
                <span key={ph.index} className="hero-placeholder block truncate" onAnimationEnd={ph.advance}>
                  {ph.text}
                </span>
              </span>
            )}
          </div>
          <button
            type="submit"
            aria-label="Send to the terminal"
            aria-disabled={empty}
            tabIndex={empty ? -1 : 0}
            className={`interactive-quiet flex shrink-0 text-ink ${empty ? "pointer-events-none opacity-30" : ""}`}
          >
            <SendIcon className="size-8 md:size-7" />
          </button>
        </div>
      </div>

      {variant === "hero" && (
        <div className="mt-1.5 flex w-full min-w-0 items-center gap-0.5 pr-1 pl-1.5 md:gap-1 md:pl-3">
          <div className="flex shrink-0 items-center gap-0.5 md:gap-1">
            <a
              href={BRAND.terminalHref}
              aria-label="Start a new session"
              title="Start a new session"
              className="interactive-tint flex size-8 shrink-0 items-center justify-center rounded-full text-ink-muted md:size-7 [&_svg]:size-3.5"
            >
              <Lucide d={ICON.plus} />
            </a>
            <a
              href={BRAND.terminalHref}
              aria-label="Switch view: READ, CODE or REVIEW"
              title="Switch view: READ, CODE or REVIEW"
              className="interactive-tint flex size-8 shrink-0 items-center justify-center rounded-full text-ink-muted md:size-7 [&_svg]:size-3.5"
            >
              <Lucide d={ICON.sketch} />
            </a>
            <span className="flex min-w-0 items-center pl-1.5">
              <Menu
                label={permission}
                title="Permission mode"
                value={permission}
                onSelect={setPermission}
                items={HERO.permissions}
              />
            </span>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            <Menu
              label={model}
              title="Model provider"
              value={model}
              onSelect={setModel}
              align="right"
              badge={HERO.modelBadge}
              className="min-w-0"
              items={HERO.models}
            />
            <span className="flex items-center px-1.5">
              <span
                role="img"
                aria-label="Your key, your bill: nothing used yet"
                title="Your key, your bill: nothing used yet"
                className="flex size-8 shrink-0 items-center justify-center text-ink-faint md:size-7"
              >
                <svg viewBox="0 0 16 16" className="size-4 -rotate-90 overflow-visible" aria-hidden="true">
                  <circle cx="8" cy="8" r="7.125" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.75" />
                </svg>
              </span>
            </span>
          </div>
        </div>
      )}
    </form>
  );
}

/* ================================================================== */
/* Floating composer: shown when no hero composer is on screen         */
/* ================================================================== */
export function FloatingComposer() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const heroVisible = new Set<Element>();
    const footerVisible = new Set<Element>();
    // hero composers the observer is watching, and those it has reported at least once
    const heroObserved = new Set<Element>();
    const heroReported = new Set<Element>();
    const update = () => {
      // Only decide once a hero composer exists and every watched one has reported its real state.
      // Until then the bar stays hidden, so a cold load never flashes it in.
      let settled = heroReported.size > 0;
      heroObserved.forEach((el) => {
        if (!heroReported.has(el)) settled = false;
      });
      const narrow = window.innerWidth < BREAKPOINT_LOOP_SCROLL;
      setShown(settled && heroVisible.size === 0 && !(narrow && footerVisible.size > 0));
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const hero = (e.target as HTMLElement).dataset.composer === "hero";
        if (hero) heroReported.add(e.target);
        const set = hero ? heroVisible : footerVisible;
        if (e.isIntersecting) set.add(e.target);
        else set.delete(e.target);
      }
      update();
    });
    const observed = new Set<Element>();
    const scan = () => {
      let changed = false;
      document.querySelectorAll('[data-composer="hero"], [data-site-footer]').forEach((el) => {
        if (observed.has(el)) return;
        observed.add(el);
        if ((el as HTMLElement).dataset.composer === "hero") heroObserved.add(el);
        io.observe(el);
        changed = true;
      });
      observed.forEach((el) => {
        if (!el.isConnected) {
          io.unobserve(el);
          observed.delete(el);
          heroObserved.delete(el);
          heroReported.delete(el);
          heroVisible.delete(el);
          footerVisible.delete(el);
          changed = true;
        }
      });
      if (changed) update();
    };
    scan();
    // Pick up composers mounted later (the loop scroller renders its copies after this effect).
    let raf = 0;
    const mo = new MutationObserver(() => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        scan();
      });
    });
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      window.removeEventListener("resize", update);
      io.disconnect();
    };
  }, []);
  return (
    <div
      inert={!shown}
      className={`pointer-events-none fixed inset-x-0 bottom-page-gutter z-40 transition-[translate] duration-300 ease-out ${
        shown ? "translate-y-0" : "translate-y-[calc(100%+var(--spacing-page-gutter))]"
      }`}
    >
      <Container>
        <div className="pointer-events-auto mx-auto w-full max-w-media">
          <Composer variant="docked" />
        </div>
      </Container>
    </div>
  );
}

/* ================================================================== */
/* Cookie banner                                                       */
/* ================================================================== */
export function CookieBanner() {
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(COOKIE.storageKey);
    } catch {
      stored = null;
    }
    if (stored) return;
    setMounted(true);
    const t = setTimeout(() => setVisible(true), 50);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const reopen = () => {
      setMounted(true);
      setTimeout(() => setVisible(true), 20);
    };
    window.addEventListener(COOKIE.settingsEvent, reopen);
    return () => window.removeEventListener(COOKIE.settingsEvent, reopen);
  }, []);

  const choose = (v: "accepted" | "declined") => {
    try {
      localStorage.setItem(COOKIE.storageKey, v);
    } catch {
      /* storage blocked: just hide */
    }
    setVisible(false);
    setTimeout(() => setMounted(false), 300);
  };

  if (!mounted) return null;
  return (
    <div
      role="dialog"
      aria-label="Cookie consent"
      className={`consent-in surface-plate fixed right-page-gutter bottom-page-gutter z-[60] flex w-[min(320px,calc(100vw-2*var(--spacing-page-gutter)))] flex-col gap-3.5 rounded-card p-4 text-body ${
        visible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0"
      }`}
    >
      <p className="text-ink">{COOKIE.text}</p>
      <div className="flex items-center gap-3">
        <a href="#privacy" className="interactive-quiet text-ink-muted underline underline-offset-2">
          {COOKIE.policy}
        </a>
        <button type="button" onClick={() => choose("declined")} className="interactive-quiet ml-auto text-ink underline underline-offset-2">
          {COOKIE.decline}
        </button>
        <button type="button" onClick={() => choose("accepted")} className="interactive-quiet text-ink underline underline-offset-2">
          {COOKIE.accept}
        </button>
      </div>
    </div>
  );
}
