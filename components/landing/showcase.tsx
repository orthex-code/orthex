"use client";
// Showcase carousel: in-page UI mockups instead of videos. 12s autoplay;
// arrows, dots or a drag stop autoplay for good.
import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { SHOWCASE, SHOWCASE_TITLE, type ShowcaseMock } from "@/lib/landing/content";
import { useSlideshow } from "@/lib/landing/slideshow";
import { CarouselArrow, CarouselDots, Container, DemoTag, Heading, ICON, Lucide, PillLink, Reveal } from "./primitives";

/* ------------------------------------------------------------------ */
/* Drag to change slide (> 0.25 of the width)                          */
/* ------------------------------------------------------------------ */
export function useSlideDrag(onStep: (dir: 1 | -1) => void) {
  const start = useRef<{ x: number; w: number; id: number } | null>(null);
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      start.current = { x: e.clientX, w: e.currentTarget.getBoundingClientRect().width, id: e.pointerId };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
      const s = start.current;
      start.current = null;
      if (!s) return;
      const dx = e.clientX - s.x;
      if (Math.abs(dx) > 0.25 * s.w) onStep(dx < 0 ? 1 : -1);
    },
    onPointerCancel: () => {
      start.current = null;
    },
  };
}

/* ------------------------------------------------------------------ */
/* Mock pieces: CRT screens in the Orthex orange (#ff8c33) on black      */
/* ------------------------------------------------------------------ */
const CRT_GLOW = { textShadow: "0 0 0.5em rgba(255,140,51,0.45)" };
const SCANLINES = { background: "repeating-linear-gradient(0deg, rgba(0,0,0,0.18) 0 1px, transparent 1px 3px)" };

function MockFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-[0.6em] border-b border-ink/6 px-[1.2em] py-[0.8em]">
        <span className="flex gap-[0.4em]">
          <span className="size-[0.6em] rounded-full bg-ink/15" />
          <span className="size-[0.6em] rounded-full bg-ink/15" />
          <span className="size-[0.6em] rounded-full bg-ink/15" />
        </span>
        <span className="ml-[0.6em] font-medium">{title}</span>
        <DemoTag className="ml-auto text-[0.75em]" />
      </div>
      <div
        className="relative min-h-0 flex-1 overflow-hidden bg-[#0b0806] font-mono text-[0.92em] leading-[1.55] text-[#ff8c33]"
        style={CRT_GLOW}
      >
        {children}
        <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={SCANLINES} />
      </div>
    </div>
  );
}

/** One CRT text line. level: 0 bright, 1 normal, 2 dim, 3 faint (like the CLI's grid levels). */
function Ln({ children, level = 1, className = "" }: { children: ReactNode; level?: 0 | 1 | 2 | 3; className?: string }) {
  const tone = ["text-[#ffb070]", "text-[#ff8c33]", "text-[#ff8c33]/60", "text-[#ff8c33]/35"][level];
  return <span className={`block truncate whitespace-pre ${tone} ${className}`}>{children}</span>;
}

function Inverse({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`bg-[#ff8c33] px-[0.4em] text-[#0b0806] ${className}`} style={{ textShadow: "none" }}>
      {children}
    </span>
  );
}

function ViewsMock() {
  return (
    <MockFrame title="Orthex · CODE view">
      <div className="flex h-full flex-col gap-[0.25em] p-[1.6em]">
        <span className="flex items-center gap-[1.2em]">
          <Ln level={2}>1 READ</Ln>
          <Inverse>2 CODE</Inverse>
          <Ln level={2}>3 REVIEW</Ln>
          <Ln level={2} className="ml-auto">
            MODE ASK
          </Ln>
        </span>
        <Ln level={0} className="mt-[0.6em]">
          ALL TOOLS. EDITS AND COMMANDS ASK FIRST.
        </Ln>
        <Ln level={3}>PROMPT -&gt; PLAN -&gt; EDIT -&gt; TEST</Ln>
        <span className="mt-auto flex flex-col gap-[0.15em]">
          <Ln level={0}>YOU &gt; fix the failing date test</Ln>
          <Ln level={2}>  read src/date.ts</Ln>
          <Ln level={2}>  read src/date.test.ts</Ln>
          <Ln level={2}>  edit src/date.ts  +3 -1  [Y] yes</Ln>
          <Ln level={2}>  $ npm test  42 passed  [Y] yes</Ln>
          <Ln>ORTHEX &gt; Fixed. isLeapYear now checks the 100 and 400 rules.</Ln>
        </span>
        <span className="mt-[0.8em] flex gap-[2em] border-t border-[#ff8c33]/20 pt-[0.6em]">
          <Ln level={3}>SESSION 4F2A</Ln>
          <Ln level={3}>PROVIDER ANTHROPIC</Ln>
          <Ln level={3}>ACCESS HOLDER 0x12...abcd</Ln>
        </span>
      </div>
    </MockFrame>
  );
}

/** Added lines bright, removed lines dim, context faint: the CLI's own diff rule. */
const DIFF: [string, 0 | 2 | 3][] = [
  ["@@ -12,3 +12,5 @@", 3],
  [" export function isLeapYear(y: number) {", 3],
  ["-  return y % 4 === 0;", 2],
  ["+  if (y % 400 === 0) return true;", 0],
  ["+  if (y % 100 === 0) return false;", 0],
  ["+  return y % 4 === 0;", 0],
  [" }", 3],
];

function PermissionMock() {
  return (
    <MockFrame title="Orthex · Permission">
      <div className="flex h-full items-center justify-center p-[1.6em]">
        <div className="flex w-[34em] max-w-full flex-col gap-[0.2em] border border-[#ff8c33]/60 p-[1.2em]">
          <Ln level={0} className="text-center">
            PERMISSION
          </Ln>
          <Ln level={3} className="mt-[0.4em]">
            ORTHEX WANTS TO EDIT src/date.ts:
          </Ln>
          <span className="mt-[0.4em] flex flex-col">
            {DIFF.map(([line, level]) => (
              <Ln key={line} level={level}>
                {line}
              </Ln>
            ))}
          </span>
          <span className="mt-[0.9em] grid grid-cols-2 gap-[0.8em] text-center">
            <span className="border border-[#ff8c33]/40 py-[0.2em]">[Y] YES</span>
            <Inverse className="py-[0.2em]">[N] NO</Inverse>
          </span>
          <span className="mt-[0.4em] border border-[#ff8c33]/40 py-[0.2em] text-center">[A] ALWAYS (THIS SESSION)</span>
        </div>
      </div>
    </MockFrame>
  );
}

function ChatMock() {
  return (
    <MockFrame title="Orthex · READ view">
      <div className="flex h-full flex-col justify-end gap-[0.3em] px-[2em] pb-[1.6em]">
        <Ln level={0}>YOU &gt; where is the session token checked?</Ln>
        <Ln level={2}>  searched &quot;verifyToken&quot; in 214 files</Ln>
        <Ln level={2}>  read middleware.ts</Ln>
        <Ln level={2}>  read api/login.ts</Ln>
        <span className="mt-[0.4em] block">
          ORTHEX &gt; middleware.ts checks the token on every request (line 18). api/login.ts issues it. Nothing else
          reads the cookie, so that is the one place to change.
        </span>
        <span className="mt-[0.6em] self-start border border-[#ff8c33]/30 px-[0.8em] py-[0.2em] text-[0.85em] text-[#ff8c33]/60">
          VIEW READ · files read: 2 · commands run: 0 · edits: none
        </span>
      </div>
    </MockFrame>
  );
}

const SESSIONS = [
  ["4F2A", "today 09:12", "fix the failing date test", "6 turns"],
  ["9C1E", "today 08:40", "explain how auth works", "3 turns"],
  ["B77D", "yesterday", "split orders.ts into modules", "14 turns"],
  ["02E9", "yesterday", "review my diff before commit", "2 turns"],
  ["E5A0", "nov 18", "add a --dry-run flag", "9 turns"],
] as const;

function SessionsMock() {
  return (
    <MockFrame title="Orthex · Sessions">
      <div className="flex h-full flex-col gap-[0.3em] p-[1.8em]">
        <Ln level={0}>SAVED SESSIONS</Ln>
        <Ln level={3}>/sessions  ·  saved under ~/.orthex/sessions</Ln>
        <span className="mt-[0.8em] flex flex-col gap-[0.25em]">
          {SESSIONS.map(([id, when, first, turns], i) => (
            <span
              key={id}
              className={`grid grid-cols-[4em_7em_1fr_5em] gap-[1em] px-[0.4em] ${i === 0 ? "bg-[#ff8c33] text-[#0b0806]" : ""}`}
              style={i === 0 ? { textShadow: "none" } : undefined}
            >
              <span>{id}</span>
              <span className={i === 0 ? "" : "text-[#ff8c33]/60"}>{when}</span>
              <span className="truncate">{first}</span>
              <span className={`text-right ${i === 0 ? "" : "text-[#ff8c33]/60"}`}>{turns}</span>
            </span>
          ))}
        </span>
      </div>
    </MockFrame>
  );
}

function KeysMock() {
  return (
    <MockFrame title="Orthex · Model key">
      <div className="flex h-full items-center justify-center gap-[2.4em] p-[1.6em]">
        <div className="flex w-[22em] flex-col gap-[0.2em] border border-[#ff8c33]/60 p-[1.2em]">
          <Ln level={0}>MODEL KEY</Ln>
          <Ln level={3}>PICK A PROVIDER:</Ln>
          <span className="mt-[0.4em] flex flex-col items-start gap-[0.1em]">
            <Inverse>1 ANTHROPIC</Inverse>
            <Ln>2 OPENAI</Ln>
            <Ln>3 GOOGLE</Ln>
            <Ln>4 OPENROUTER</Ln>
            <Ln>5 OLLAMA (NO KEY)</Ln>
          </span>
          <Ln level={2} className="mt-[0.6em]">
            KEY &gt; ••••••••••••••••
          </Ln>
        </div>
        <div className="flex max-w-[16em] flex-col gap-[0.8em] text-[0.95em]">
          {[
            [ICON.lock, "Your model key stays on your machine."],
            [ICON.shield, "Orthex never holds a wallet key."],
            [ICON.wallet, "Holder login: one signature, no gas."],
          ].map(([d, t]) => (
            <span key={t as string} className="flex items-center gap-[0.6em]">
              <span className="flex size-[1.2em] shrink-0">
                <Lucide d={d} className="size-full" />
              </span>
              {t as string}
            </span>
          ))}
        </div>
      </div>
    </MockFrame>
  );
}

function McpMock() {
  return (
    <MockFrame title="Claude Code → orthex_task">
      <div className="grid h-full grid-cols-2 gap-[1.6em] p-[1.8em]">
        <div className="flex min-w-0 flex-col gap-[0.15em]">
          <Ln level={3}>HOST CALLS</Ln>
          <Ln level={0}>orthex_task({"{"}</Ln>
          <Ln>  prompt: &quot;run the tests and</Ln>
          <Ln>          fix what fails&quot;,</Ln>
          <Ln>  cwd: &quot;C:/code/shop&quot;</Ln>
          <Ln level={0}>{"})"}</Ln>
          <span className="mt-auto flex flex-col items-start gap-[0.4em]">
            <Inverse>MODE AUTO-EDIT · MCP</Inverse>
            <span className="text-[0.85em] text-[#ff8c33]/60">
              MCP tasks never run above auto-edit. Commands still ask, in the Orthex window.
            </span>
          </span>
        </div>
        <div className="flex min-w-0 flex-col gap-[0.5em] border-l border-[#ff8c33]/20 pl-[1.6em]">
          <Ln level={3}>ORTHEX RETURNS</Ln>
          {[
            ["REPLY", "Fixed the date parser. 42 tests pass."],
            ["FILES CHANGED", "src/date.ts"],
            ["COMMANDS RUN", "npm test (x2)"],
            ["SESSION", "4F2A"],
          ].map(([k, v]) => (
            <span key={k} className="flex flex-col border-t border-[#ff8c33]/15 pt-[0.3em]">
              <Ln level={2}>{k}</Ln>
              <span className="text-[#ffb070]">{v}</span>
            </span>
          ))}
        </div>
      </div>
    </MockFrame>
  );
}

const MOCKS: Record<ShowcaseMock, () => ReactNode> = {
  views: ViewsMock,
  permission: PermissionMock,
  chat: ChatMock,
  sessions: SessionsMock,
  keys: KeysMock,
  mcp: McpMock,
};

/* ------------------------------------------------------------------ */
/* Section                                                             */
/* ------------------------------------------------------------------ */
export function Showcase() {
  const show = useSlideshow(SHOWCASE.length, "showcase");
  const drag = useSlideDrag((d) => (d > 0 ? show.next() : show.prev()));
  return (
    <Container className="flex flex-col items-center gap-10">
      <Heading lines={[SHOWCASE_TITLE]} />
      <Reveal className="w-full">
        <div className="flex w-full flex-col items-center gap-[21px]">
          <article className="relative flex w-full flex-col gap-[2px]">
            <div className="relative w-full">
              <div
                {...drag}
                className="surface-plate relative aspect-[33/20] w-full cursor-grab touch-pan-y overflow-hidden rounded-card select-none active:cursor-grabbing"
                aria-roledescription="carousel"
              >
                {SHOWCASE.map((slide, i) => {
                  const Mock = MOCKS[slide.mock];
                  const active = i === show.active;
                  return (
                    <div
                      key={slide.title}
                      aria-hidden={!active}
                      className={`absolute inset-0 transition-opacity duration-500 ease-out ${active ? "opacity-100" : "pointer-events-none opacity-0"}`}
                    >
                      <div
                        className={`absolute inset-6 overflow-hidden rounded-[8px] bg-white text-ink ${active ? "media-in" : ""}`}
                        style={{ fontSize: "calc(min(762px, 100vw / var(--ui-scale) - 2 * var(--spacing-page-gutter)) / 1100 * 14.4)" }}
                      >
                        <Mock />
                      </div>
                    </div>
                  );
                })}
              </div>
              <CarouselArrow dir="prev" onClick={show.prev} />
              <CarouselArrow dir="next" onClick={show.next} />
            </div>
            <div className="surface-plate grid rounded-card p-4">
              {SHOWCASE.map((slide, i) => (
                <div
                  key={slide.title}
                  aria-hidden={i !== show.active}
                  className={`col-start-1 row-start-1 flex items-end justify-between gap-4 max-md:flex-col max-md:items-start transition-opacity duration-500 ${
                    i === show.active ? "opacity-100" : "invisible opacity-0"
                  }`}
                >
                  <div className="flex max-w-copy flex-col gap-2.5">
                    <h3 className="text-body text-ink">{slide.title}</h3>
                    <p className="text-body text-ink-muted">{slide.body}</p>
                  </div>
                  {slide.link && (
                    <PillLink
                      href={slide.link.href}
                      label={slide.link.label}
                      tone="quiet"
                      labelClassName="max-md:sr-only"
                      className="shrink-0 max-md:size-10 max-md:justify-center max-md:gap-0 max-md:p-0"
                    />
                  )}
                </div>
              ))}
            </div>
          </article>
          <CarouselDots total={SHOWCASE.length} active={show.active} autoplay={show.autoplay} tick={show.tick} onSelect={show.select} />
        </div>
      </Reveal>
    </Container>
  );
}
