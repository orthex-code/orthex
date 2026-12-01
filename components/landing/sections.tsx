"use client";
// Smaller sections: hero, works-with marquee, example answers, access tiers,
// usage, CTA, ASCII ring and footer.
import { useEffect, useId, useRef } from "react";
import {
  ACCESS_BUTTON,
  ACCESS_FOOTNOTE,
  ACCESS_TIERS,
  ACCESS_TITLE,
  AGENT_ANSWERS,
  ANSWERS_LABEL,
  BRAND,
  COOKIE,
  CTA,
  FOOTER,
  HERO,
  USAGE,
  WORKS_WITH,
  WORKS_WITH_LABEL,
} from "@/lib/landing/content";
import { ASCII_RING_WORDS, mountAsciiRing } from "@/lib/landing/ascii-ring";
import { useSlideshow } from "@/lib/landing/slideshow";
import { Composer, ContractChip, OrthexMark } from "./chrome";
import { CarouselDots, Container, DemoTag, Heading, PillLink, Reveal, ScrambleLabel, onAnchorClick } from "./primitives";

/* ================================================================== */
/* Hero                                                                */
/* ================================================================== */
/** Links that leave the site open in a new tab. */
const external = (href: string) => (/^https?:/.test(href) ? { target: "_blank", rel: "noopener noreferrer" } : {});

export function Hero() {
  return (
    <Container className="flex flex-col items-center gap-5.75">
      <div className="flex w-full flex-col items-center gap-5 text-center">
        <Reveal className="w-full">
          <Heading lines={HERO.lines} variant="display" as="h1" className="w-full" />
        </Reveal>
        <Reveal>
          <p className="max-w-copy text-body text-ink-muted">{HERO.body}</p>
        </Reveal>
      </div>
      <Reveal className="w-full max-w-media">
        <Composer variant="hero" />
      </Reveal>
      <Reveal>
        <ContractChip />
      </Reveal>
    </Container>
  );
}

/* ================================================================== */
/* Works-with marquee (plain text chips, no logos)                     */
/* ================================================================== */
export function WorksWithMarquee() {
  const items = [...WORKS_WITH, ...WORKS_WITH, ...WORKS_WITH];
  return (
    <div className="flex flex-col items-center gap-[56px]">
      <Container>
        <p className="text-center text-body text-ink">{WORKS_WITH_LABEL}</p>
      </Container>
      <div className="mx-auto w-full overflow-hidden min-[1920px]:max-w-content min-[1920px]:fade-sides">
        <ul
          className="logo-marquee flex w-max items-center opacity-80"
          style={{ ["--logo-marquee-shift" as string]: "-33.3333%", ["--logo-marquee-duration" as string]: "37.8444s" }}
          aria-label={`Works with: ${WORKS_WITH.join(", ")}`}
        >
          {items.map((c, i) => (
            <li key={`${c}-${i}`} className="shrink-0" style={{ marginRight: 20 }} aria-hidden={i >= WORKS_WITH.length}>
              <span className="flex h-[37px] min-w-[111px] items-center justify-center rounded-pill border border-ink/25 px-4 text-caption font-semibold tracking-[0.2em] whitespace-nowrap text-ink">
                {c}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* ================================================================== */
/* Example agent answers (replaces testimonials; no people)            */
/* ================================================================== */
export function AgentAnswers() {
  const show = useSlideshow(AGENT_ANSWERS.length, "answers");
  return (
    <Container className="flex flex-col items-center gap-10">
      <Reveal className="grid w-full">
        {AGENT_ANSWERS.map((a, i) => {
          const active = i === show.active;
          return (
            <figure
              key={a.asked}
              aria-hidden={!active}
              className={`col-start-1 row-start-1 flex flex-col items-center gap-10 ${active ? "cards-swap" : "invisible"}`}
            >
              <h2 className="max-w-media text-center text-subheading font-normal text-ink">{a.quote}</h2>
              <figcaption className="flex flex-col items-center gap-2.5 text-center">
                <span className="surface-plate flex size-12 items-center justify-center rounded-full text-ink">
                  <OrthexMark size={24} />
                </span>
                <span className="flex items-center gap-1.5 text-body text-ink">
                  {ANSWERS_LABEL}
                  <DemoTag className="text-[9px]" />
                </span>
                <span className="text-body text-ink-muted">{a.asked}</span>
              </figcaption>
            </figure>
          );
        })}
      </Reveal>
      <CarouselDots total={AGENT_ANSWERS.length} active={show.active} autoplay={show.autoplay} tick={show.tick} onSelect={show.select} />
    </Container>
  );
}

/* ================================================================== */
/* Access tiers (replaces pricing)                                     */
/* ================================================================== */
export function AccessTiers() {
  return (
    <Container className="flex flex-col items-center gap-grid">
      <Heading lines={[ACCESS_TITLE]} variant="display" />
      <Reveal className="w-full">
        <div className="grid gap-gutter md:grid-cols-3">
          {ACCESS_TIERS.map((t) => (
            <div key={t.name} className="surface-plate relative flex h-full min-h-[220px] min-w-0 flex-col gap-5 rounded-card p-4 md:min-h-[300px]">
              <div className="flex flex-col gap-1.5">
                <h3 className="text-subheading text-ink">{t.name}</h3>
                <p className="mt-[5px] text-body text-ink-muted">{t.body}</p>
              </div>
              <div className="flex flex-col gap-5 lg:mt-auto">
                <div className="flex flex-col gap-2.5">
                  <p className="flex flex-wrap items-baseline gap-1">
                    <span className="text-subheading text-ink">{t.price}</span>
                    <span className="text-body text-ink-faint">{t.unit}</span>
                  </p>
                  <p className="text-body text-ink-muted">{t.usage}</p>
                </div>
                <div className="flex flex-col items-start gap-1.5">
                  <PillLink href={t.href} label={t.cta} tone="quiet" />
                  {t.note && <p className="text-label text-ink-muted">{t.note}</p>}
                </div>
              </div>
            </div>
          ))}
        </div>
        <p className="mx-auto mt-5 max-w-[520px] text-center text-body text-balance text-ink-muted">{ACCESS_FOOTNOTE}</p>
        <div className="mt-5 flex justify-center">
          <PillLink href={BRAND.links.docs} label={ACCESS_BUTTON} />
        </div>
      </Reveal>
    </Container>
  );
}

/* ================================================================== */
/* Usage (agent allowance)                                             */
/* ================================================================== */
export function Usage() {
  return (
    <Container className="flex flex-col items-center gap-grid">
      <div className="flex flex-col items-center gap-5 text-center">
        <Heading lines={USAGE.title} />
        <p className="max-w-copy text-body text-ink-muted">{USAGE.body}</p>
      </div>
      <Reveal className="flex w-full max-w-media flex-col items-center gap-5">
        <div className="surface-plate w-full rounded-card p-4">
          <div className="flex flex-col divide-y divide-ink/10">
            {USAGE.rows.map((r) => (
              <div key={r.label} className="flex flex-col gap-2.5 py-4 first:pt-0 last:pb-0">
                <div className="flex items-start justify-between gap-4">
                  <span className="text-body text-ink">{r.label}</span>
                  <span className="shrink-0 text-subheading text-ink">
                    {r.price}
                    {r.star && <span className="align-super text-label text-ink-muted">*</span>}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-pill bg-ink/10">
                  {r.bar !== null && <span className="block h-full rounded-pill bg-ink" style={{ width: `max(4px, ${r.bar}%)` }} />}
                </div>
                <div className="flex justify-between gap-4 text-body text-ink-muted">
                  <span>{r.left}</span>
                  <span className="text-right">{r.right}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
        <p className="-mt-3 text-center text-label leading-snug text-balance text-ink-muted">{USAGE.footnote}</p>
        <PillLink href={BRAND.links.docs} label={USAGE.button} />
      </Reveal>
    </Container>
  );
}

/* ================================================================== */
/* CTA                                                                 */
/* ================================================================== */
export function Cta() {
  return (
    <Container className="flex flex-col items-center gap-[25px]">
      <Heading lines={CTA.lines} variant="display" />
      <PillLink href={BRAND.terminalHref} label={CTA.button} />
    </Container>
  );
}

/* ================================================================== */
/* ASCII ring dot field                                                */
/* ================================================================== */
export function AsciiRing() {
  const ref = useRef<HTMLCanvasElement>(null);
  const id = useId();
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    return mountAsciiRing(canvas, ASCII_RING_WORDS, id);
  }, [id]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="mx-auto block"
      style={{ width: "100%", height: "calc(max(360px, 48vw) / var(--ui-scale))" }}
    />
  );
}

/* ================================================================== */
/* Footer                                                              */
/* ================================================================== */
function SocialIcon({ name }: { name: "x" | "docs" }) {
  if (name === "x")
    return (
      <svg width="18" height="17" viewBox="0 0 17.76 16.24" fill="currentColor" aria-hidden="true">
        <path d="M13.97 0h2.73l-5.98 6.89 6.99 9.35h-5.48L7.93 10.56 3.01 16.24H.29l6.34-7.37L-.06 0h5.61l3.88 5.19L13.97 0Zm-.95 14.62h1.51L4.76 1.56H3.14l9.88 13.06Z" />
      </svg>
    );
  return (
    <svg width="18" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z" />
      <path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z" />
    </svg>
  );
}

export function Footer() {
  const socials = [
    { name: "x" as const, label: `${BRAND.name} on X`, href: BRAND.links.x },
    { name: "docs" as const, label: `${BRAND.name} docs`, href: BRAND.links.docs },
  ];
  return (
    <footer data-site-footer className="pb-14">
      <Container className="flex flex-col items-center gap-[62px]">
        <ul className="flex items-center gap-[22px]">
          {socials.map((s) => (
            <li key={s.name}>
              <a href={s.href} aria-label={s.label} className="interactive-quiet flex text-ink" {...external(s.href)}>
                <SocialIcon name={s.name} />
              </a>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap justify-center gap-x-1 gap-y-8">
          {FOOTER.columns.map((col, ci) => (
            <ul key={ci} className="flex w-[136px] flex-col items-center gap-[13px] text-body text-ink">
              {col.map((l) => (
                <li key={l.label}>
                  {l.href ? (
                    <a href={l.href} onClick={(e) => onAnchorClick(e, l.href!)} className="interactive-quiet" {...external(l.href)}>
                      <ScrambleLabel text={l.label} />
                    </a>
                  ) : (
                    <button
                      type="button"
                      className="interactive-quiet"
                      onClick={() => {
                        try {
                          localStorage.removeItem(COOKIE.storageKey);
                        } catch {
                          /* ignore */
                        }
                        window.dispatchEvent(new Event(COOKIE.settingsEvent));
                      }}
                    >
                      <ScrambleLabel text={l.label} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ))}
        </div>
        <div className="flex max-w-media flex-col items-center gap-2.5 text-center text-body text-ink-muted">
          <p>{FOOTER.demoNote}</p>
          <p className="mt-2.5">{FOOTER.copyright}</p>
        </div>
      </Container>
    </footer>
  );
}
