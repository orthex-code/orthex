"use client";
// App-demo tabs: four em-scaled UI mocks whose chat lines appear one by one.
// Each timeline plays while the panel is >= 50% visible and loops 3.4s after
// its last frame. Tabs autoplay every 12s until the user picks one.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { APP_TABS, type AppTab } from "@/lib/landing/content";
import { useSlideshow } from "@/lib/landing/slideshow";
import { prefersReducedMotion } from "@/lib/landing/media";
import { Container, DemoTag, ICON, Lucide, Reveal, SendIcon } from "./primitives";

const LOOP_TAIL_MS = 3400;

/** Returns the number of timeline frames reached. */
function useTimeline(frames: number[], ref: RefObject<HTMLElement | null>) {
  const [stage, setStage] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (prefersReducedMotion()) {
      setStage(frames.length);
      return;
    }
    let raf = 0;
    let visible = false;
    let elapsed = 0;
    let last = 0;
    const total = frames[frames.length - 1] + LOOP_TAIL_MS;
    const tick = (now: number) => {
      // Wall-clock based: slow frames do not stretch the timeline. Only gaps over 1s
      // (a stalled or backgrounded tab) are clipped so the demo resumes where it was.
      if (last) elapsed += Math.min(Math.max(now - last, 0), 1000);
      last = now;
      if (elapsed >= total) elapsed %= total;
      let s = 0;
      while (s < frames.length && frames[s] <= elapsed) s++;
      setStage((prev) => (prev === s ? prev : s));
      raf = visible ? requestAnimationFrame(tick) : 0;
    };
    const io = new IntersectionObserver(
      ([e]) => {
        visible = e.isIntersecting && e.intersectionRatio >= 0.5;
        if (visible && !raf) {
          last = 0;
          raf = requestAnimationFrame(tick);
        }
      },
      { threshold: [0, 0.5, 1] },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [frames, ref]);
  return stage;
}

/* ------------------------------------------------------------------ */
/* Shell pieces                                                        */
/* ------------------------------------------------------------------ */
function Icon({ d, em = 14 }: { d: string | readonly string[]; em?: number }) {
  return (
    <span className="flex shrink-0 items-center justify-center" style={{ width: "26em", height: "26em" }}>
      <span style={{ width: `${em}em`, height: `${em}em` }} className="flex">
        <Lucide d={d} className="size-full" />
      </span>
    </span>
  );
}

function Dots() {
  return (
    <span className="absolute top-[27em] left-[27em] flex gap-[8em]">
      <span className="size-[12em] rounded-full bg-ink/15" />
      <span className="size-[12em] rounded-full bg-ink/15" />
      <span className="size-[12em] rounded-full bg-ink/15" />
    </span>
  );
}

function Shell({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div role="img" aria-label={label} className="media-in text-left">
      <div
        className="surface-plate relative flex min-h-[670em] overflow-hidden rounded-[29em] text-ink"
        style={{ fontSize: "calc(min(762px, 100vw / var(--ui-scale) - 2 * var(--spacing-page-gutter)) / 1100)" }}
      >
        <Dots />
        {children}
      </div>
    </div>
  );
}

function PaneHeader({ title, icons = true, pad = 90 }: { title: ReactNode; icons?: boolean; pad?: number }) {
  return (
    <div className="flex h-[48em] items-center pr-[10em]" style={{ paddingLeft: `${pad}em` }}>
      <Icon d={ICON.edit} />
      <span className="ml-[8em] min-w-0 flex-1 truncate">
        <span className="text-[14.4em] font-medium">{title}</span>
      </span>
      {icons && (
        <>
          <Icon d={ICON.folder} />
          <Icon d={ICON.terminal} />
          <Icon d={ICON.expand} />
          <Icon d={ICON.dots} />
        </>
      )}
    </div>
  );
}

function Bubble({ children }: { children: ReactNode }) {
  return (
    <span className="chat-line-in max-w-[70%] self-end rounded-[1.6em] bg-ink/5 px-[1.15em] py-[0.85em]">{children}</span>
  );
}

function Step({ text, state }: { text: string; state: "thinking" | "done" }) {
  return (
    <span className="chat-line-in flex items-center gap-[0.4em]">
      <span className={`flex size-[0.85em] shrink-0 ${state === "thinking" ? "thinking-icon" : "text-ink-muted"}`}>
        <Lucide d={state === "done" ? ICON.check : ICON.branch} className="size-full" />
      </span>
      <span className={`truncate ${state === "thinking" ? "thinking-text" : "text-ink-muted"}`}>{text}</span>
    </span>
  );
}

function Worked({ text }: { text: string }) {
  return (
    <span className="chat-line-in flex items-center gap-[0.3em] text-ink-muted">
      {text}
      <span className="flex size-[0.85em]">
        <Lucide d={ICON.chevron} className="size-full" />
      </span>
    </span>
  );
}

function ChatComposer({ placeholder = "Ask about your code" }: { placeholder?: string }) {
  return (
    <div className="px-[16em] pb-[16em]">
      <div className="flex h-[48em] items-center rounded-[24em] border-[1em] border-ink/10 pr-[9em] pl-[20em]">
        <span className="flex-1 truncate text-[16.8em] text-ink-muted">{placeholder}</span>
        <SendIcon className="size-[28em] text-ink opacity-30" />
      </div>
      <div className="mt-[6em] flex h-[28em] items-center gap-[4em] pr-[12em] pl-[12em] text-ink/90">
        <span className="flex size-[28em] items-center justify-center">
          <span className="flex size-[16em]">
            <Lucide d={ICON.plus} className="size-full" />
          </span>
        </span>
        <span className="flex size-[28em] items-center justify-center">
          <span className="flex size-[16em]">
            <Lucide d={ICON.sketch} className="size-full" />
          </span>
        </span>
        <span className="ml-[0.5em] flex-1 text-[14.4em]">ask</span>
        <span className="text-[14.4em]">
          Anthropic <span className="text-ink-muted">your key</span>
        </span>
        <svg viewBox="0 0 16 16" aria-hidden="true" className="ml-[16em] size-[16em] -rotate-90 text-warning">
          <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.75" />
          <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.75" strokeDasharray="44" strokeDashoffset="40" />
        </svg>
      </div>
    </div>
  );
}

function ChatBody({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-end gap-[1em] overflow-hidden px-[1.7em] pb-[1.3em] text-[16.8em] leading-[1.625]">
      {children}
    </div>
  );
}

/* diff-stat helper: added = blue (up), removed = orange-red (down) */
function DiffStat({ add, del }: { add: number; del: number }) {
  return (
    <span className="shrink-0 rounded-full bg-ink/6 px-[0.6em] py-[0.1em] font-medium tabular-nums">
      <span className="text-up-ink">+{add}</span> <span className="text-down-ink">−{del}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Tab 1: Agent (sessions sidebar + chat with permissioned steps)      */
/* ------------------------------------------------------------------ */
const AGENT_FRAMES = [300, 900, 1600, 2800, 4000, 5400, 5900];

function TreeRow({
  label,
  depth = 0,
  active,
  dot,
  muted,
  last,
  first,
  appear,
}: {
  label: string;
  depth?: 0 | 1;
  active?: boolean;
  dot?: "faint" | "amber";
  muted?: boolean;
  last?: boolean;
  first?: boolean;
  appear?: boolean;
}) {
  return (
    <span
      className={`relative flex h-[38.4em] shrink-0 items-center gap-[8em] rounded-[9.6em] pr-[9.6em] ${active ? "bg-ink/7" : ""} ${
        appear ? "chat-line-in" : ""
      }`}
      style={{ paddingLeft: depth ? "28.8em" : "9.6em" }}
    >
      {depth === 1 && (
        <>
          {!last && (
            <span
              className="pointer-events-none absolute bottom-0 border-l-[1em] border-ink/30"
              style={{ left: "9.6em", top: first ? "4.8em" : "-1.2em" }}
            />
          )}
          <span
            className={`pointer-events-none absolute bottom-1/2 w-[9.6em] border-b-[1em] border-l-[1em] border-ink/30 ${
              last ? "rounded-bl-[3.6em]" : "border-l-transparent"
            }`}
            style={{ left: "9.6em", top: first ? "4.8em" : "-1.2em" }}
          />
        </>
      )}
      <span className={`min-w-0 flex-1 truncate ${muted ? "text-ink-muted" : ""}`}>
        <span className="text-[14.4em]">{label}</span>
      </span>
      {dot && (
        <svg viewBox="0 0 2 2" aria-hidden="true" className={`size-[5.4em] shrink-0 ${dot === "amber" ? "text-amber-400" : "text-ink-faint"}`}>
          <circle cx="1" cy="1" r="1" fill="currentColor" />
        </svg>
      )}
    </span>
  );
}

function AgentPanel() {
  const ref = useRef<HTMLDivElement>(null);
  const s = useTimeline(AGENT_FRAMES, ref);
  return (
    <div ref={ref}>
      <Shell label="The Orthex agent with a sidebar of saved sessions. The date-test session reads the code, then makes an edit and runs the tests, each after a yes from the user. Demo data.">
        <div className="flex w-[290em] shrink-0 flex-col">
          <div className="mt-[9em] flex h-[48em] items-center justify-end pr-[6em] pl-[90em]">
            <Icon d={ICON.sidebar} />
          </div>
          <div className="flex flex-1 flex-col px-[9.6em] pt-[4.8em]">
            <span className="flex h-[38.4em] items-center gap-[9.6em] px-[9.6em]">
              <span className="flex size-[16em]">
                <Lucide d={ICON.edit} className="size-full" />
              </span>
              <span className="text-[14.4em]">New session</span>
            </span>
            <span className="flex h-[38.4em] items-center gap-[9.6em] px-[9.6em]">
              <span className="flex size-[16em]">
                <Lucide d={ICON.search} className="size-full" />
              </span>
              <span className="text-[14.4em]">Search</span>
            </span>
            <span className="mt-[9.6em] flex h-[38.4em] items-center px-[9.6em] text-ink-muted">
              <span className="text-[14.4em]">Sessions</span>
            </span>
            <TreeRow label="Fix date test" active />
            {s >= 3 && <TreeRow label="read src/date.ts" depth={1} first dot="faint" appear />}
            {s >= 4 && <TreeRow label="edit src/date.ts" depth={1} dot="faint" appear />}
            {s >= 5 && <TreeRow label="npm test" depth={1} last dot="faint" appear />}
            <TreeRow label="Auth walkthrough" />
            <TreeRow label="READ · 3 files" depth={1} first dot="faint" />
            <TreeRow label="No edits" depth={1} last />
            <TreeRow label="Upgrade React" dot="amber" />
            <TreeRow label="1 permission waiting" depth={1} last first muted />
            <TreeRow label="README pass" />
          </div>
        </div>
        <div className="flex min-w-0 flex-1 py-[8em] pr-[8em]">
          <div className="flex min-w-0 flex-1 flex-col rounded-[21em] border-[1em] border-ink/10 bg-ink/2">
            <PaneHeader title="Fix date test" pad={10} />
            <ChatBody>
              {s >= 1 && <Bubble>The date test fails on leap years. Find out why, fix it, then run the suite</Bubble>}
              {s >= 2 && (
                <span className="chat-line-in">
                  On it. I&apos;ll read the code first, then ask before I edit a file or run a command.
                </span>
              )}
              {s >= 3 && <Step text="Read src/date.ts and src/date.test.ts" state={s >= 4 ? "done" : "thinking"} />}
              {s >= 4 && <Step text="Edited src/date.ts (you said yes)" state={s >= 5 ? "done" : "thinking"} />}
              {s >= 5 && <Step text="Ran npm test (you said yes)" state={s >= 6 ? "done" : "thinking"} />}
              {s >= 6 && <Worked text="Worked for 38s" />}
              {s >= 7 && (
                <>
                  <span className="chat-line-in">Done. Century years were wrong; 42 tests pass now:</span>
                  <span className="chat-line-in mt-[0.3em] flex w-[24em] flex-col overflow-hidden rounded-[0.75em] border-[0.06em] border-ink/10 bg-white text-[0.78em]">
                    {(
                      [
                        ["src/date.ts", "Leap-year rule fixed", 3, 1],
                        ["src/date.test.ts", "New 1900 case", 6, 0],
                        ["CHANGELOG.md", "One line added", 1, 0],
                      ] as const
                    ).map(([file, why, add, del]) => (
                      <span key={file} className="flex items-center gap-[0.6em] border-b-[0.06em] border-ink/6 px-[0.8em] py-[0.35em] last:border-b-0">
                        <span className="w-[8.5em] truncate font-medium">{file}</span>
                        <span className="flex-1 truncate text-ink-muted">{why}</span>
                        <DiffStat add={add} del={del} />
                      </span>
                    ))}
                    <span className="flex items-center justify-end px-[0.8em] py-[0.3em] text-[0.8em]">
                      <DemoTag />
                    </span>
                  </span>
                </>
              )}
            </ChatBody>
            <ChatComposer />
          </div>
        </div>
      </Shell>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Split layout used by the other three tabs                           */
/* ------------------------------------------------------------------ */
function SplitPanel({
  label,
  title,
  chat,
  window: win,
  placeholder,
}: {
  label: string;
  title: string;
  chat: ReactNode;
  window: ReactNode;
  placeholder?: string;
}) {
  return (
    <Shell label={label}>
      <div className="relative w-[480em] shrink-0">
        <div className="absolute inset-0 flex flex-col">
          <div className="mt-[9em]">
            <PaneHeader title={title} icons={false} />
          </div>
          <ChatBody>{chat}</ChatBody>
          <ChatComposer placeholder={placeholder} />
        </div>
      </div>
      <div className="flex min-w-0 flex-1 py-[8em] pr-[8em]">
        <div className="flex min-w-0 flex-1 flex-col rounded-[21em] border-[1em] border-ink/10 bg-white/70 shadow-[0_2px_10px_rgba(0,0,0,0.08)]">
          {win}
        </div>
      </div>
    </Shell>
  );
}

function WindowHeader({ title, right }: { title: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex h-[48em] shrink-0 items-center gap-[8em] border-b-[1em] border-ink/6 pr-[12em] pl-[16em]">
      <span className="min-w-0 flex-1 truncate text-[15.6em] font-medium">{title}</span>
      {right}
      <Icon d={ICON.dots} />
      <Icon d={ICON.expand} />
      <Icon d={ICON.close} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tab 2: Permission                                                   */
/* ------------------------------------------------------------------ */
const PERMISSION_FRAMES = [300, 900, 1500, 2000, 2400, 2800, 3200, 3600, 4000, 4600];
/** Diff lines: + added (blue), - removed (orange-red), context muted. */
const PERMISSION_DIFF = [
  "@@ -8,4 +8,4 @@",
  " export const client = createClient({",
  "-  retries: 3,",
  "+  retries: 5,",
  "+  retryDelayMs: 250,",
  "   timeoutMs: 10_000,",
];

function DiffLine({ line }: { line: string }) {
  const cls = line.startsWith("+") ? "bg-up/15 text-up-ink" : line.startsWith("-") ? "bg-down/12 text-down-ink" : "text-ink-muted";
  return (
    <span className={`mock-content-in block truncate px-[0.6em] whitespace-pre ${cls}`}>
      {line}
    </span>
  );
}

function PermissionPanel() {
  const ref = useRef<HTMLDivElement>(null);
  const s = useTimeline(PERMISSION_FRAMES, ref);
  const answered = s >= 10;
  return (
    <div ref={ref}>
      <SplitPanel
        label="A permission prompt in ask mode: Orthex shows the diff it wants to apply to src/api/client.ts and waits for yes, no or always for this session. Demo data."
        title="Retry limit"
        chat={
          <>
            {s >= 1 && <Bubble>Bump the API retry limit to 5 and add a short delay between tries</Bubble>}
            {s >= 2 && <span className="chat-line-in">Sure. You are in ask mode, so I need a yes before I change the file.</span>}
            {s >= 3 && s < 10 && <Step text="Waiting for your answer" state="thinking" />}
            {answered && (
              <>
                <Step text="Edited src/api/client.ts (you said yes)" state="done" />
                <span className="chat-line-in">Done. I&apos;ll ask again before running the API tests.</span>
              </>
            )}
          </>
        }
        window={
          <>
            <WindowHeader title="Permission" right={<DemoTag className="text-[11em]" />} />
            <div className="flex items-center gap-[6em] px-[16em] py-[10em]">
              {["ask", "auto-edit", "full"].map((m, i) => (
                <span key={m} className={`rounded-full px-[10em] py-[4em] ${i === 0 ? "bg-ink text-on-ink" : "bg-ink/6 text-ink"}`}>
                  <span className="text-[12.6em]">{m}</span>
                </span>
              ))}
            </div>
            <div className="flex flex-col px-[16em] text-[13.2em]">
              <span className="py-[0.4em] font-medium">Orthex wants to edit src/api/client.ts:</span>
              <span className="flex flex-col overflow-hidden rounded-[0.5em] border-[0.08em] border-ink/10 bg-white py-[0.3em] font-mono text-[0.92em]">
                {PERMISSION_DIFF.map((line, i) => (s >= 3 + i ? <DiffLine key={line} line={line} /> : null))}
              </span>
            </div>
            {s >= 9 && (
              <div className="mock-content-in mt-auto flex flex-col items-center gap-[10em] px-[16em] pb-[14em]">
                <span className="flex items-center rounded-full bg-ink/6 p-[3em]">
                  <span className={`rounded-full px-[14em] py-[6em] ${answered ? "bg-ink text-on-ink" : ""}`}>
                    <span className="text-[13.2em]">Y Yes</span>
                  </span>
                  <span className={`rounded-full px-[14em] py-[6em] ${answered ? "" : "bg-ink text-on-ink"}`}>
                    <span className="text-[13.2em]">N No</span>
                  </span>
                  <span className="px-[14em] py-[6em]">
                    <span className="text-[13.2em]">A Always (this session)</span>
                  </span>
                </span>
                <span className="text-[12em] text-ink-muted">No is the default. In auto-edit, edits under .git/ still ask.</span>
              </div>
            )}
          </>
        }
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tab 3: Review                                                       */
/* ------------------------------------------------------------------ */
const REVIEW_FRAMES = [300, 900, 1600, 2200, 2800, 3400, 4000, 4600, 5200, 5800];
/** bad: true = fix before commit, false = fine, null = a note. */
const FINDINGS: { label: string; result: string; bad: boolean | null }[] = [
  { label: "client.ts", result: "Retry loop never waits between tries", bad: true },
  { label: "client.test.ts", result: "Covers the new limit", bad: false },
  { label: "config.ts", result: "Default changed from 3 to 5", bad: null },
  { label: "errors.ts", result: "Error message lost the status code", bad: true },
  { label: "README.md", result: "Matches the new option", bad: false },
  { label: "package.json", result: "No dependency changes", bad: false },
];

function ReviewPanel() {
  const ref = useRef<HTMLDivElement>(null);
  const s = useTimeline(REVIEW_FRAMES, ref);
  const done = s >= 9;
  return (
    <div ref={ref}>
      <SplitPanel
        label="The REVIEW view reads the uncommitted diff, six files one by one, and comes back with two things to fix and one note. It edits nothing. Demo data."
        title="Review before commit"
        placeholder="Ask about your diff"
        chat={
          <>
            {s >= 1 && <Bubble>Review my diff before I commit</Bubble>}
            {s >= 2 && <span className="chat-line-in">Switching to REVIEW. It only reads, so nothing gets changed.</span>}
            {s >= 3 && <Step text="Read the git diff" state={s >= 5 ? "done" : "thinking"} />}
            {s >= 5 && <Step text="Read the files around each change" state={s >= 7 ? "done" : "thinking"} />}
            {s >= 7 && <Step text="Checked the tests that cover them" state={s >= 9 ? "done" : "thinking"} />}
            {s >= 10 && (
              <span className="chat-line-in">
                Two things to fix before you commit, and one note. Switch to CODE if you want me to fix them.
              </span>
            )}
          </>
        }
        window={
          <>
            <WindowHeader title="Review" right={<DemoTag className="text-[11em]" />} />
            <div className="flex items-center gap-[18em] px-[18em] py-[16em]">
              <span className="relative flex size-[86em] items-center justify-center">
                <svg viewBox="0 0 36 36" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
                  <circle cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="3" />
                  <circle
                    cx="18"
                    cy="18"
                    r="15.5"
                    fill="none"
                    stroke="#ff8c33"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray="97.4"
                    strokeDashoffset={done ? 0 : 97.4 * (1 - Math.min(Math.max(s - 2, 0), 6) / 6)}
                    style={{ transition: "stroke-dashoffset 0.8s cubic-bezier(0.65,0,0.35,1)" }}
                  />
                </svg>
                <span className="text-[26em] font-medium tabular-nums">{done ? 3 : "—"}</span>
              </span>
              <span className="flex min-w-0 flex-col gap-[4em]">
                <span className="text-[16.8em] font-medium">{done ? "2 to fix, 1 note" : "Reading…"}</span>
                <span className="text-[13.2em] text-ink-muted">6 files · uncommitted changes</span>
                <span className="text-[12em] text-ink-muted">REVIEW view: read-only tools and git diff</span>
              </span>
            </div>
            <div className="flex flex-col px-[18em]">
              {FINDINGS.map((c, i) => {
                const shown = s >= 3 + i;
                const thinking = s === 3 + i && s < 9;
                if (!shown) return null;
                return (
                  <div key={c.label} className="mock-content-in flex items-center gap-[10em] border-t-[1em] border-ink/6 py-[9em]">
                    <span
                      className={`flex size-[18em] shrink-0 items-center justify-center rounded-full ${
                        thinking ? "bg-ink/6" : c.bad === true ? "bg-down/25 text-down-ink" : c.bad === false ? "bg-up/30 text-up-ink" : "bg-amber-400/30 text-warning"
                      }`}
                    >
                      <span className="flex size-[10em]">
                        <Lucide d={thinking ? ICON.dots : c.bad === true ? ICON.close : c.bad === false ? ICON.check : ICON.alert} className="size-full" />
                      </span>
                    </span>
                    <span className="w-[130em] shrink-0 truncate">
                      <span className="font-mono text-[13.2em] font-medium">{c.label}</span>
                    </span>
                    <span className={`truncate text-[14.4em] ${thinking ? "thinking-text" : "text-ink-muted"}`}>
                      {thinking ? "Reading…" : c.result}
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        }
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tab 4: MCP (another agent hands a task to orthex_task)               */
/* ------------------------------------------------------------------ */
const MCP_FRAMES = [300, 900, 1600, 2600, 3600, 4600, 5200];

function CallCard({ title, tag, rows, thinking }: { title: string; tag: string; rows: [string, string][]; thinking?: boolean }) {
  return (
    <div className="mock-content-in flex flex-col gap-[6em] rounded-[14em] border-[1em] border-ink/10 bg-white px-[14em] py-[12em]">
      <span className="flex items-center gap-[8em]">
        <span className={`text-[14.4em] font-medium ${thinking ? "thinking-text" : ""}`}>{title}</span>
        <span className="ml-auto rounded-full bg-ink/6 px-[8em] py-[2em]">
          <span className="text-[11.4em] text-ink-muted">{tag}</span>
        </span>
      </span>
      {rows.map(([k, v]) => (
        <span key={k} className="flex items-center gap-[8em]">
          <span className="w-[90em] shrink-0">
            <span className="text-[13.2em] text-ink-muted">{k}</span>
          </span>
          <span className="min-w-0 truncate">
            <span className="font-mono text-[12.6em]">{v}</span>
          </span>
        </span>
      ))}
    </div>
  );
}

function McpPanel() {
  const ref = useRef<HTMLDivElement>(null);
  const s = useTimeline(MCP_FRAMES, ref);
  return (
    <div ref={ref}>
      <SplitPanel
        label="Claude Code hands a task to Orthex over MCP with orthex_task. The task runs capped at auto-edit, the command asks in the Orthex window, and the reply, files changed and commands run come back. Demo data."
        title="Claude Code"
        placeholder="Ask your coding host"
        chat={
          <>
            {s >= 1 && <Bubble>Use orthex_task to run the tests and fix what fails</Bubble>}
            {s >= 2 && <span className="chat-line-in">Handing it to Orthex in C:/code/shop.</span>}
            {s >= 3 && <Step text="Called orthex_task" state={s >= 4 ? "done" : "thinking"} />}
            {s >= 4 && <Step text="Orthex asked to run npm test" state={s >= 5 ? "done" : "thinking"} />}
            {s >= 5 && <Step text="You said yes in the Orthex window" state={s >= 6 ? "done" : "thinking"} />}
            {s >= 7 && <span className="chat-line-in">Orthex fixed one file and ran two commands. All 42 tests pass.</span>}
          </>
        }
        window={
          <>
            <WindowHeader title="orthex_task" right={<DemoTag className="text-[11em]" />} />
            <div className="flex flex-1 flex-col gap-[10em] px-[16em] py-[14em]">
              {s >= 3 && (
                <CallCard
                  title="Request"
                  tag="MCP"
                  thinking={s === 3}
                  rows={[
                    ["prompt", "run the tests and fix what fails"],
                    ["cwd", "C:/code/shop"],
                    ["mode", "auto-edit (MCP cap)"],
                  ]}
                />
              )}
              {s >= 5 && (
                <CallCard
                  title="Result"
                  tag="done"
                  thinking={s === 5}
                  rows={[
                    ["reply", "Fixed the date parser. 42 tests pass."],
                    ["files", "src/date.ts"],
                    ["commands", "npm test, npm test"],
                    ["session", "4f2a"],
                  ]}
                />
              )}
              {s >= 6 && (
                <div className="mock-content-in mt-auto flex flex-col items-center gap-[10em]">
                  <span className="flex items-center rounded-full bg-ink/6 p-[3em]">
                    <span className="rounded-full bg-ink px-[14em] py-[6em] text-on-ink">
                      <span className="text-[13.2em]">Y Yes</span>
                    </span>
                    <span className="px-[14em] py-[6em]">
                      <span className="text-[13.2em]">N No</span>
                    </span>
                  </span>
                  <span className="text-[12em] text-ink-muted">MCP tasks never run above auto-edit. Commands still ask.</span>
                </div>
              )}
            </div>
          </>
        }
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Section                                                             */
/* ------------------------------------------------------------------ */
const PANELS: Record<AppTab, () => ReactNode> = {
  Agent: () => <AgentPanel />,
  Permission: () => <PermissionPanel />,
  Review: () => <ReviewPanel />,
  MCP: () => <McpPanel />,
};

export function AppDemo() {
  const show = useSlideshow(APP_TABS.length, "app-demo");
  const tab = APP_TABS[show.active];
  return (
    <Container>
      <Reveal className="flex flex-col gap-[21px]">
        <div role="tablist" aria-label="Orthex features" className="flex flex-wrap justify-center gap-0.5 md:gap-1.5">
          {APP_TABS.map((t, i) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={i === show.active}
              onClick={() => show.select(i)}
              className={`whitespace-nowrap rounded-pill px-2.5 py-[7px] text-label transition-colors ${
                i === show.active ? "bg-ink text-on-ink" : "interactive-quiet text-ink"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <div key={tab}>{PANELS[tab]()}</div>
      </Reveal>
    </Container>
  );
}
