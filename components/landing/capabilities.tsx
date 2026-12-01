"use client";
// Capabilities grid with pixel "dot icons" that scatter and re-assemble
// (one dot every 32ms) when they scroll into view or are hovered.
import { useCallback, useEffect, useRef, useState } from "react";
import { CAPABILITIES, CAPABILITIES_TITLE, type DotIconName } from "@/lib/landing/content";
import { skipsEntranceMotion } from "@/lib/landing/media";
import { Container, Heading, Reveal } from "./primitives";

/** 9x9 pixel maps; "#" = a dot at (2c+1, 2r+1) on an 18x18 grid. */
const MAPS: Record<DotIconName, string[]> = {
  providers: [
    ".........",
    "###......",
    "#.#......",
    "###.###..",
    "..#.#.#..",
    "..###.###",
    "....#.#.#",
    "....###.#",
    "......###",
  ],
  sessions: [
    ".#######.",
    ".#.....#.",
    ".#.###.#.",
    ".#.....#.",
    ".#.###.#.",
    ".#.....#.",
    ".#..#..#.",
    ".#.#.#.#.",
    ".##...##.",
  ],
  views: [
    "..####...",
    ".#....#..",
    "#..##..#.",
    "#.#....#.",
    "#......#.",
    ".#....#..",
    "..####.#.",
    ".......##",
    "........#",
  ],
  permission: [
    "#########",
    "#.......#",
    "#.##.##.#",
    "#.......#",
    "#.####..#",
    "#.......#",
    "#########",
    ".##......",
    ".#.......",
  ],
  keys: [
    ".........",
    ".###.....",
    "#...#....",
    "#.#.#####",
    "#...#.#.#",
    ".###..#.#",
    ".........",
    ".........",
    ".........",
  ],
  holder: [
    "..#####..",
    ".#.....#.",
    "#...#...#",
    "#..###..#",
    "#...#...#",
    "#..###..#",
    "#...#...#",
    ".#.....#.",
    "..#####..",
  ],
};

type Dot = [number, number];

function dotsOf(name: DotIconName): Dot[] {
  const out: Dot[] = [];
  MAPS[name].forEach((row, r) =>
    row.split("").forEach((ch, c) => {
      if (ch === "#") out.push([2 * c + 1, 2 * r + 1]);
    }),
  );
  return out;
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Dots whose rank < returned stay home; the rest sit on random free cells. */
function scatter(dots: Dot[], rank: number[], cells: Dot[], returned: number): Dot[] {
  const taken = new Set<string>();
  dots.forEach((d, i) => {
    if (rank[i] < returned) taken.add(`${d[0]},${d[1]}`);
  });
  const free = shuffle(cells.filter((c) => !taken.has(`${c[0]},${c[1]}`)));
  let k = 0;
  return dots.map((d, i) => (rank[i] < returned ? d : (free[k++] ?? d)));
}

export function DotIcon({ name, size = 18, className = "" }: { name: DotIconName; size?: number; className?: string }) {
  const [home] = useState(() => dotsOf(name));
  const [dots, setDots] = useState<Dot[]>(home);
  const ref = useRef<SVGSVGElement>(null);
  const playRef = useRef<() => void>(() => {});
  const play = useCallback(() => playRef.current(), []);

  useEffect(() => {
    const el = ref.current;
    if (!el || skipsEntranceMotion()) return;
    const cells: Dot[] = [];
    for (let x = 1; x < 18; x += 2) for (let y = 1; y < 18; y += 2) cells.push([x, y]);
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const run = () => {
      stop();
      const rank: number[] = [];
      shuffle(home.map((_, i) => i)).forEach((idx, r) => {
        rank[idx] = r;
      });
      let n = 0;
      setDots(scatter(home, rank, cells, 0));
      timer = setInterval(() => {
        n += 1;
        setDots(scatter(home, rank, cells, n));
        if (n >= home.length) stop();
      }, 32);
    };
    playRef.current = run;
    const io = new IntersectionObserver(([e]) => (e.isIntersecting ? run() : stop()), { threshold: 0.35 });
    io.observe(el);
    return () => {
      io.disconnect();
      stop();
      playRef.current = () => {};
    };
  }, [home]);

  return (
    <svg
      ref={ref}
      className={`dot-icon shrink-0 ${className}`}
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      focusable="false"
      onPointerEnter={play}
    >
      {dots.map(([x, y], i) => (
        <circle key={i} className="dot-icon-dot" cx={x} cy={y} r={1} fill="currentColor" />
      ))}
    </svg>
  );
}

export function Capabilities() {
  return (
    <Container className="flex flex-col items-center gap-grid">
      <Heading lines={CAPABILITIES_TITLE} />
      <Reveal className="w-full">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] justify-items-center gap-x-gutter gap-y-grid">
          {CAPABILITIES.map((c) => (
            <div key={c.title} className="flex flex-col items-center gap-2.5 text-center">
              <DotIcon name={c.icon} className="-mb-0.5 text-ink" />
              <h3 className="text-body text-ink">{c.title}</h3>
              <p className="w-[220px] max-w-full text-body text-ink-muted">{c.body}</p>
            </div>
          ))}
        </div>
      </Reveal>
    </Container>
  );
}
