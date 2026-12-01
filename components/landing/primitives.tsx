"use client";
// Shared building blocks: reveal, scramble text, headings, pill links,
// container, icons, carousel controls.
import { useEffect, useRef, useState, type ReactNode, type MouseEvent } from "react";
import { buildFrame, countChars, revealStep, TICK_MS } from "@/lib/landing/scramble";
import { prefersReducedMotion, skipsEntranceMotion } from "@/lib/landing/media";
import { scrollToLandingTarget } from "@/lib/landing/events";

/* ------------------------------------------------------------------ */
/* Reveal: shown after 2 rAFs or 400ms, settled 600ms later            */
/* ------------------------------------------------------------------ */
export type RevealState = "shown" | "settled" | undefined;

export function useReveal(): RevealState {
  const [state, setState] = useState<RevealState>(undefined);
  useEffect(() => {
    if (skipsEntranceMotion()) {
      const t = setTimeout(() => setState("settled"), 0);
      return () => clearTimeout(t);
    }
    let settle: ReturnType<typeof setTimeout> | null = null;
    let raf = 0;
    const show = () => {
      setState((s) => (s === undefined ? "shown" : s));
      if (settle === null) settle = setTimeout(() => setState("settled"), 600);
    };
    raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(show);
    });
    const fallback = setTimeout(show, 400);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(fallback);
      if (settle !== null) clearTimeout(settle);
    };
  }, []);
  return state;
}

export function Reveal({ children, className = "" }: { children: ReactNode; className?: string }) {
  const state = useReveal();
  return (
    <div className={`reveal ${className}`} data-reveal={state}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ScrambleLabel: re-scrambles over 420ms on hover/focus of its a/button */
/* ------------------------------------------------------------------ */
export function ScrambleLabel({ text, className = "" }: { text: string; className?: string }) {
  const [frame, setFrame] = useState(text);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;
    const host = (el.closest("a, button") as HTMLElement | null) ?? el;
    const total = text.length;
    const step = revealStep(total, 420);
    let timer: ReturnType<typeof setInterval> | null = null;
    const clear = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const play = () => {
      clear();
      let n = 0;
      setFrame(buildFrame([text], n)[0]);
      timer = setInterval(() => {
        n += step;
        setFrame(buildFrame([text], n)[0]);
        if (n >= total) clear();
      }, TICK_MS);
    };
    host.addEventListener("pointerenter", play);
    host.addEventListener("focusin", play);
    return () => {
      host.removeEventListener("pointerenter", play);
      host.removeEventListener("focusin", play);
      clear();
    };
  }, [text]);
  return (
    <span ref={ref} className={`relative inline-block whitespace-nowrap ${className}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="invisible">
        {text}
      </span>
      <span aria-hidden="true" className="absolute inset-0">
        {frame}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* ScrambleLines: display headings decode 1 char / 38ms when 35% visible */
/* ------------------------------------------------------------------ */
export function ScrambleLines({ lines, durationMs }: { lines: string[]; durationMs?: number }) {
  const joined = lines.join("\n");
  const [frame, setFrame] = useState<string[]>(lines);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const src = joined.split("\n");
    if (skipsEntranceMotion()) return;
    const total = countChars(src);
    const step = revealStep(total, durationMs);
    let timer: ReturnType<typeof setInterval> | null = null;
    const clear = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          clear();
          let n = 0;
          setFrame(buildFrame(src, n));
          timer = setInterval(() => {
            n += step;
            setFrame(buildFrame(src, n));
            if (n >= total) clear();
          }, TICK_MS);
        } else {
          clear();
          setFrame(buildFrame(src, 0));
        }
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clear();
    };
  }, [joined, durationMs]);
  return (
    <>
      <span className="sr-only">{lines.join(" ")}</span>
      <span ref={ref} aria-hidden="true">
        {frame.map((l, i) => (
          <span key={lines[i] ?? i} className="block">
            {l}
          </span>
        ))}
      </span>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Heading variants                                                    */
/* ------------------------------------------------------------------ */
export function Heading({
  lines,
  variant = "section",
  as: Tag = "h2",
  className = "",
}: {
  lines: string[];
  variant?: "display" | "section" | "title";
  as?: "h1" | "h2" | "h3";
  className?: string;
}) {
  if (variant === "display") {
    return (
      <Tag
        className={`text-center font-display text-heading font-black text-ink ${className}`}
        style={{ fontVariationSettings: '"ROND" 100' }}
      >
        <ScrambleLines lines={lines} />
      </Tag>
    );
  }
  const cls = variant === "title" ? "text-title font-medium" : "text-subheading font-normal";
  return (
    <Tag className={`text-center text-ink ${cls} ${className}`}>
      {lines.map((l) => (
        <span key={l} className="block">
          {l}
        </span>
      ))}
    </Tag>
  );
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */
export function Container({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`mx-auto w-full max-w-[calc(var(--container-content)+2*var(--spacing-page-gutter))] px-page-gutter ${className}`}
    >
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Icons                                                               */
/* ------------------------------------------------------------------ */
export function ArrowIcon({ className = "", size = 9 }: { className?: string; size?: number }) {
  return (
    <svg
      className={className}
      width={(size * 8.92359) / 9.36977}
      height={size}
      viewBox="0 0 8.92359 9.36977"
      fill="none"
      aria-hidden="true"
      focusable="false"
      style={{ transform: "rotate(90deg)" }}
    >
      <path d="M4.46252 0.869774V8.86977" stroke="currentColor" strokeWidth="1.20112" />
      <path
        d="M4.4618 0.869775L4.87598 0.434887L4.4618 2.13724e-08L4.04762 0.434887L4.4618 0.869775ZM8.50942 5.11977L8.92359 4.68489L4.87598 0.434887L4.4618 0.869775L4.04762 1.30466L8.09524 5.55466L8.50942 5.11977ZM4.4618 0.869775L4.04762 0.434887L-2.9049e-09 4.68489L0.414178 5.11977L0.828357 5.55466L4.87598 1.30466L4.4618 0.869775Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function SendIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" aria-hidden="true" className={className}>
      <circle cx="14" cy="14" r="14" fill="currentColor" />
      <g
        transform="translate(7 7) scale(0.5833)"
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-on-ink"
      >
        <path d="m5 12 7-7 7 7" />
        <path d="M12 19V5" />
      </g>
    </svg>
  );
}

/** Lucide-style 24px stroke icon. */
export function Lucide({ d, className = "" }: { d: string | readonly string[]; className?: string }) {
  const paths = typeof d === "string" ? [d] : d;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {paths.map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  );
}

export const ICON = {
  plus: ["M5 12h14", "M12 5v14"],
  sketch: "M7 3.5c5-2 7 2.5 3 4C1.5 10 2 15 5 16c5 2 9-10 14-7s.5 13.5-4 12c-5-2.5.5-11 6-2",
  edit: "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M18.4 2.6a1 1 0 0 1 3 3l-9 9a2 2 0 0 1-.9.5l-2.9.8a.5.5 0 0 1-.6-.6l.8-2.9a2 2 0 0 1 .5-.9z",
  search: ["M11 3a8 8 0 1 0 0 16a8 8 0 1 0 0-16", "m21 21-4.3-4.3"],
  sidebar: ["M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M9 3v18"],
  folder:
    "m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",
  terminal: ["m7 11 2-2-2-2M11 13h4", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"],
  expand: "M15 3h6v6M21 3l-7 7M3 21l7-7M9 21H3v-6",
  dots: ["M12 4h.01", "M12 12h.01", "M12 20h.01"],
  chevron: "m9 18 6-6-6-6",
  shield:
    "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
  check: "M20 6 9 17l-5-5",
  lock: ["M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z", "M7 11V7a5 5 0 0 1 10 0v4"],
  branch: ["M6 3v12", "M18 9a3 3 0 1 0 0-6a3 3 0 0 0 0 6z", "M6 21a3 3 0 1 0 0-6a3 3 0 0 0 0 6z", "M18 9a9 9 0 0 1-9 9"],
  wallet: [
    "M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1",
    "M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4",
  ],
  alert: ["M12 9v4", "M12 17h.01", "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"],
  close: ["M18 6 6 18", "m6 6 12 12"],
} as const;

/* ------------------------------------------------------------------ */
/* Links                                                               */
/* ------------------------------------------------------------------ */
/** In-page anchors ("#pricing") go through the loop scroller. */
export function onAnchorClick(e: MouseEvent<HTMLAnchorElement>, href: string) {
  if (!href.startsWith("#") || href.length < 2) return;
  if (!document.querySelector(href)) return;
  e.preventDefault();
  scrollToLandingTarget(href);
}

export function PillLink({
  href,
  label,
  tone = "solid",
  size = "default",
  className = "",
  labelClassName,
}: {
  href: string;
  label: string;
  tone?: "solid" | "quiet" | "invert";
  size?: "default" | "touch";
  className?: string;
  /** Optional classes for the label (e.g. "max-md:sr-only" for an arrow-only button on phones). */
  labelClassName?: string;
}) {
  const toneCls =
    tone === "solid" ? "bg-ink text-on-ink" : tone === "quiet" ? "bg-ink/[0.06] text-ink" : "bg-on-ink text-ink";
  const sizeCls = size === "default" ? "gap-5 px-2.5 py-2" : "h-10 px-4 md:h-auto md:gap-5 md:px-2.5 md:py-2";
  return (
    <a
      href={href}
      onClick={(e) => onAnchorClick(e, href)}
      className={`group interactive-quiet inline-flex items-center rounded-pill text-label ${sizeCls} ${toneCls} ${className}`}
    >
      {labelClassName ? (
        <span className={labelClassName}>
          <ScrambleLabel text={label} />
        </span>
      ) : (
        <ScrambleLabel text={label} />
      )}
      <ArrowIcon
        className={`shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 ${size === "touch" ? "hidden md:block" : ""}`}
      />
    </a>
  );
}

/* ------------------------------------------------------------------ */
/* Carousel controls                                                   */
/* ------------------------------------------------------------------ */
export function CarouselArrow({
  dir,
  onClick,
  label,
}: {
  dir: "prev" | "next";
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label ?? (dir === "prev" ? "Previous slide" : "Next slide")}
      onClick={onClick}
      className={`absolute top-1/2 z-10 flex size-7 -translate-y-1/2 items-center justify-center rounded-full bg-ink text-on-ink transition-colors hover:bg-[#616161] ${
        dir === "prev" ? "left-0 -translate-x-1/2" : "right-0 translate-x-1/2"
      }`}
    >
      <ArrowIcon size={9} className={dir === "prev" ? "-scale-x-100" : ""} />
    </button>
  );
}

export function CarouselDots({
  total,
  active,
  autoplay,
  tick,
  onSelect,
  durationMs = 12000,
}: {
  total: number;
  active: number;
  autoplay: boolean;
  tick: number;
  onSelect: (i: number) => void;
  durationMs?: number;
}) {
  if (total < 2) return null;
  return (
    <div className="flex items-center gap-[3px]">
      {Array.from({ length: total }, (_, i) =>
        i === active ? (
          <button
            key={i}
            type="button"
            aria-label={`Slide ${i + 1}`}
            aria-current="true"
            onClick={() => onSelect(i)}
            className="relative block h-1.5 w-[25px] overflow-hidden rounded-full bg-[#d3d3d3]"
          >
            <span
              key={`${tick}-${autoplay ? 1 : 0}`}
              className="carousel-progress absolute inset-y-0 left-0 rounded-full bg-ink"
              style={
                autoplay ? { animation: `carousel-progress ${durationMs}ms linear forwards` } : { width: "100%" }
              }
            />
          </button>
        ) : (
          <button
            key={i}
            type="button"
            aria-label={`Slide ${i + 1}`}
            aria-current="false"
            onClick={() => onSelect(i)}
            className="block size-1.5 rounded-full bg-[#d3d3d3] transition-colors hover:bg-ink"
          />
        ),
      )}
    </div>
  );
}

/** Small "DEMO" tag used on every mock that shows numbers. */
export function DemoTag({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-[4px] border border-warning/30 bg-warning/10 px-[0.45em] py-[0.15em] font-semibold tracking-[0.08em] text-warning ${className}`}
    >
      DEMO
    </span>
  );
}
