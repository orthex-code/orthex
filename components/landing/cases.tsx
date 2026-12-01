"use client";
// Use-case tabs with a horizontal card reel and isometric line-art scenes.
import { useEffect, useState } from "react";
import { CASE_TABS, CASES_TITLE, type CaseScene } from "@/lib/landing/content";
import { useSlideshow } from "@/lib/landing/slideshow";
import { CarouselArrow, CarouselDots, Container, Heading, Reveal } from "./primitives";
import { useSlideDrag } from "./showcase";

/* ------------------------------------------------------------------ */
/* Isometric scene                                                     */
/* ------------------------------------------------------------------ */
const C30 = 0.866;

function rhombus(cx: number, cy: number, s: number) {
  return `M${cx},${cy - s / 2} L${cx + s * C30},${cy} L${cx},${cy + s / 2} L${cx - s * C30},${cy} Z`;
}

/** A flat plate with a little thickness. */
function Plate({ cx, cy, s, t = 4, fill = "#fff", stroke = "#000" }: { cx: number; cy: number; s: number; t?: number; fill?: string; stroke?: string }) {
  const w = s * C30;
  return (
    <g stroke={stroke} strokeWidth="1" strokeLinejoin="round">
      <path d={`M${cx - w},${cy} L${cx},${cy + s / 2} L${cx},${cy + s / 2 + t} L${cx - w},${cy + t} Z`} fill={fill} />
      <path d={`M${cx + w},${cy} L${cx},${cy + s / 2} L${cx},${cy + s / 2 + t} L${cx + w},${cy + t} Z`} fill={fill} />
      <path d={rhombus(cx, cy, s)} fill={fill} />
    </g>
  );
}

function SourceNode({ cx, cy, kind }: { cx: number; cy: number; kind: CaseScene["kind"] }) {
  const s = 40;
  if (kind === "stack") {
    return (
      <g>
        {[18, 9, 0].map((dy) => (
          <g key={dy}>
            <Plate cx={cx} cy={cy + dy} s={s} t={3} />
            <path d={`M${cx - 14},${cy + dy - 2} L${cx + 2},${cy + dy + 7}`} stroke="#000" strokeWidth="0.8" />
            <path d={`M${cx - 6},${cy + dy - 6} L${cx + 10},${cy + dy + 3}`} stroke="#000" strokeWidth="0.8" />
          </g>
        ))}
      </g>
    );
  }
  if (kind === "grid") {
    return (
      <g>
        <Plate cx={cx} cy={cy + 6} s={s} t={4} />
        {[
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ].map(([a, b], i) => (
          <path key={i} d={rhombus(cx + (a * s * C30) / 4, cy + 6 + (b * s) / 4, s / 2.6)} fill={i === 2 ? "#000" : "#fff"} stroke="#000" strokeWidth="0.9" />
        ))}
      </g>
    );
  }
  if (kind === "list") {
    return (
      <g>
        <Plate cx={cx} cy={cy + 6} s={s} t={4} />
        {[-8, -2, 4].map((o) => (
          <path key={o} d={`M${cx - 18 + o * 0.9},${cy + 6 + o * 0.5 - 4} L${cx + o * 0.9 + 2},${cy + 6 + o * 0.5 + 6}`} stroke="#000" strokeWidth="1.4" strokeLinecap="round" />
        ))}
        <circle cx={cx - 22} cy={cy - 2} r="1.8" fill="#000" />
      </g>
    );
  }
  return (
    <g>
      <Plate cx={cx} cy={cy + 6} s={s} t={4} />
      {[
        [-14, 10],
        [-5, 16],
        [4, 8],
        [13, 20],
      ].map(([dx, h]) => (
        <path key={dx} d={`M${cx + dx},${cy + 6 + dx * 0.2} l0,${-h} l5,2.5 l0,${h} Z`} fill="#000" stroke="#000" strokeWidth="0.6" />
      ))}
    </g>
  );
}

function ResultNode({ cx, cy, kind }: { cx: number; cy: number; kind: CaseScene["kind"] }) {
  const s = 54;
  if (kind === "stack" || kind === "chart") {
    // a solid black block
    const w = s * C30 * 0.75;
    const h = s * 0.375;
    const t = 14;
    return (
      <g stroke="#000" strokeLinejoin="round">
        <path d={`M${cx - w},${cy} L${cx},${cy + h} L${cx},${cy + h + t} L${cx - w},${cy + t} Z`} fill="#fff" />
        <path d={`M${cx + w},${cy} L${cx},${cy + h} L${cx},${cy + h + t} L${cx + w},${cy + t} Z`} fill="#fff" />
        <path d={`M${cx},${cy - h} L${cx + w},${cy} L${cx},${cy + h} L${cx - w},${cy} Z`} fill="#000" />
      </g>
    );
  }
  return (
    <g>
      <Plate cx={cx} cy={cy} s={s} t={5} />
      {[
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ].map(([a, b], i) => (
        <path key={i} d={rhombus(cx + (a * s * C30) / 4, cy + (b * s) / 4, s / 2.5)} fill={i === 2 ? "#000" : "#fff"} stroke="#000" strokeWidth="0.9" />
      ))}
    </g>
  );
}

export function IsoScene({ scene }: { scene: CaseScene }) {
  const two = scene.from.length > 1;
  const sources = two
    ? [
        { x: 72, y: 66 },
        { x: 208, y: 66 },
      ]
    : [{ x: 92, y: 62 }];
  const result = two ? { x: 140, y: 150 } : { x: 186, y: 150 };
  const id = `iso-fade-${scene.to.replace(/\W/g, "")}-${scene.from.join("").replace(/\W/g, "")}`;
  return (
    <svg
      viewBox="0 0 300 300"
      className="h-auto w-full"
      style={{ aspectRatio: "300 / 300" }}
      role="img"
      aria-label={`${scene.from.join(" and ")} to ${scene.to}`}
      fontFamily="inherit"
    >
      <defs>
        <radialGradient id={`${id}-g`} cx="50%" cy="55%" r="55%">
          <stop offset="0%" stopColor="#fff" />
          <stop offset="100%" stopColor="#000" />
        </radialGradient>
        <mask id={id}>
          <rect width="280" height="220" fill={`url(#${id}-g)`} />
        </mask>
      </defs>
      {/* the drawing is authored in a 236x196 box at (22,14); scale it up to the original's square 300 scene */}
      <g transform="translate(0 26) scale(1.2712) translate(-22 -14)">
      {/* background iso grid */}
      <g mask={`url(#${id})`} stroke="#000" strokeOpacity="0.16" strokeWidth="0.6" strokeDasharray="2 3">
        {Array.from({ length: 14 }, (_, i) => (
          <g key={i}>
            <path d={`M${-60 + i * 30},${0} l${200 * C30},${100}`} />
            <path d={`M${340 - i * 30},${0} l${-200 * C30},${100}`} />
            <path d={`M${-60 + i * 30},${110} l${120 * C30},${60}`} />
            <path d={`M${340 - i * 30},${110} l${-120 * C30},${60}`} />
          </g>
        ))}
      </g>
      {/* connectors */}
      {sources.map((s, i) => (
        <g key={i}>
          <ellipse cx={s.x} cy={s.y + 34} rx="5" ry="2.6" fill="#fff" stroke="#000" strokeWidth="0.9" />
          <path d={`M${s.x},${s.y + 34} L${result.x},${result.y - 14}`} stroke="#000" strokeWidth="1" strokeDasharray="2 3" />
          <path className="cable-flow" d={`M${s.x},${s.y + 34} L${result.x},${result.y - 14}`} stroke="#000" strokeWidth="2.2" strokeLinecap="round" fill="none" />
          <path d={`M${s.x},${s.y + 18} L${s.x},${s.y + 34}`} stroke="#000" strokeWidth="0.9" />
        </g>
      ))}
      {sources.map((s, i) => (
        <SourceNode key={`n${i}`} cx={s.x} cy={s.y} kind={scene.kind} />
      ))}
      <ResultNode cx={result.x} cy={result.y} kind={scene.kind} />
      {/* labels */}
      {sources.map((s, i) => (
        <text key={`l${i}`} x={s.x} y={s.y - 30} textAnchor="middle" fontSize="14" fill="#000">
          {scene.from[i]}
        </text>
      ))}
      <text x={result.x} y={result.y + 54} textAnchor="middle" fontSize="14" fill="#000">
        {scene.to}
      </text>
      </g>
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Section                                                             */
/* ------------------------------------------------------------------ */
function usePerView() {
  const [perView, setPerView] = useState(3);
  useEffect(() => {
    const update = () => setPerView(window.innerWidth >= 712 ? 3 : window.innerWidth >= 486 ? 2 : 1);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return perView;
}

function CasesReel({ tabIndex }: { tabIndex: number }) {
  const cards = CASE_TABS[tabIndex].cards;
  const perView = usePerView();
  const pages = Math.max(1, cards.length - perView + 1);
  const show = useSlideshow(pages, `cases-${tabIndex}`);
  const drag = useSlideDrag((d) => {
    if (d > 0 && show.active < pages - 1) show.next();
    if (d < 0 && show.active > 0) show.prev();
  });
  return (
    <div className="cards-swap flex w-full flex-col items-center gap-[21px]" role="tabpanel" aria-label={CASE_TABS[tabIndex].label}>
      <div className="relative w-full">
        <div
          {...drag}
          className="cases-reel fade-sides cursor-grab touch-pan-y overflow-hidden select-none [--per-view:1] active:cursor-grabbing min-[486px]:[--per-view:2] min-[712px]:[--per-view:3]"
        >
          <Container>
            <div
              className="cases-track flex gap-gutter transition-transform duration-500 ease-out motion-reduce:transition-none"
              style={{ transform: `translateX(calc(${-show.active} * (100% + var(--spacing-gutter)) / var(--per-view)))` }}
            >
              {cards.map((card, i) => {
                const onPage = i >= show.active && i < show.active + perView;
                return (
                  <div
                    key={card.title}
                    aria-hidden={!onPage}
                    className={`transition duration-500 ease-out motion-reduce:transition-none ${onPage ? "" : "scale-90 opacity-0"}`}
                  >
                    <div className="surface-plate flex h-full min-h-[392px] flex-col justify-between gap-6 rounded-card p-4">
                      <div className="flex flex-col gap-2.5">
                        <p className="text-body whitespace-pre-line text-ink">{card.title}</p>
                        <p className="text-body text-ink-muted">{card.body}</p>
                      </div>
                      <IsoScene scene={card.scene} />
                    </div>
                  </div>
                );
              })}
            </div>
          </Container>
        </div>
        <Container className="pointer-events-none absolute inset-0">
          <div className="relative h-full">
            <div className="pointer-events-auto">
              {show.active > 0 && <CarouselArrow dir="prev" onClick={show.prev} />}
              {show.active < pages - 1 && <CarouselArrow dir="next" onClick={show.next} />}
            </div>
          </div>
        </Container>
      </div>
      <CarouselDots total={pages} active={show.active} autoplay={show.autoplay} tick={show.tick} onSelect={show.select} />
    </div>
  );
}

export function Cases() {
  const [tab, setTab] = useState(0);
  return (
    <div className="flex w-full flex-col items-center gap-10">
      <Container>
        <Heading lines={[CASES_TITLE]} />
      </Container>
      <div className="flex w-full flex-col items-center gap-[21px]">
        <Container>
          <div className="scrollbar-none fade-sides -mx-page-gutter overflow-x-auto overscroll-x-contain px-page-gutter [--fade-sides-size:var(--spacing-page-gutter)]">
            <div role="tablist" aria-label="Who the cases are for" className="mx-auto flex w-max items-center gap-0.5 md:gap-1.5">
              {CASE_TABS.map((t, i) => (
                <button
                  key={t.label}
                  type="button"
                  role="tab"
                  aria-selected={i === tab}
                  onClick={() => setTab(i)}
                  className={`whitespace-nowrap rounded-pill px-2.5 py-[7px] text-label transition-colors ${
                    i === tab ? "bg-ink text-on-ink" : "interactive-quiet text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </Container>
        <Reveal className="w-full">
          <CasesReel key={tab} tabIndex={tab} />
        </Reveal>
      </div>
    </div>
  );
}
