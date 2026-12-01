"use client";
// Fixed layers: WebGL ribbon background, edge lens overlay, loop scroller
// and its progress dots.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { RidgedFbm, RIBBON_FALLBACK_GRADIENT, easeInOutCubic } from "@/lib/landing/ribbon";
import { mountEdgeLens } from "@/lib/landing/edge-lens";
import { LoopScroll, LOOP_SCROLL_DEFAULTS } from "@/lib/landing/loop-scroll";
import {
  BREAKPOINT_LOOP_SCROLL,
  DOT_FIELD_VISIBILITY_EVENT,
  LOOP_SCROLL_PROGRESS_EVENT,
  type DotFieldVisibility,
  type LoopScrollProgress,
} from "@/lib/landing/events";
import { isPhoneViewport, prefersReducedMotion, skipsEntranceMotion } from "@/lib/landing/media";

/* ================================================================== */
/* Ribbon background                                                   */
/* ================================================================== */
const GROWTH_TWEEN_MS = 1200;

export function RibbonBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const boot = () => {
      const engine = new RidgedFbm(canvas);
      const baseGrowth = engine.params.growth;
      const reduced = prefersReducedMotion();
      if (!skipsEntranceMotion()) engine.setGrowth(0);
      if (!engine.init()) {
        setFailed(true);
        return null;
      }
      let tweenRaf = 0;
      const tweenTo = (target: number, duration = GROWTH_TWEEN_MS) => {
        if (tweenRaf) cancelAnimationFrame(tweenRaf);
        const from = engine.params.growth;
        if (reduced || Math.abs(target - from) < 1e-4) {
          engine.setGrowth(target);
          tweenRaf = 0;
          return;
        }
        const t0 = performance.now();
        const step = (now: number) => {
          const k = Math.min(1, (now - t0) / duration);
          engine.setGrowth(from + (target - from) * easeInOutCubic(k));
          tweenRaf = k < 1 ? requestAnimationFrame(step) : 0;
        };
        tweenRaf = requestAnimationFrame(step);
      };
      // entrance: grow from 0 to the preset over 700ms
      tweenTo(baseGrowth, 700);

      // the ASCII dot field pushes growth to 0.7 while it is on screen
      const visible = new Set<string>();
      const onDotField = (e: Event) => {
        const { sourceId, inView } = (e as CustomEvent<DotFieldVisibility>).detail;
        const before = visible.size > 0;
        if (inView) visible.add(sourceId);
        else visible.delete(sourceId);
        const after = visible.size > 0;
        if (before !== after) tweenTo(after ? 0.7 : baseGrowth);
      };
      window.addEventListener(DOT_FIELD_VISIBILITY_EVENT, onDotField);
      return () => {
        window.removeEventListener(DOT_FIELD_VISIBILITY_EVENT, onDotField);
        if (tweenRaf) cancelAnimationFrame(tweenRaf);
        engine.destroy();
      };
    };

    if (!isPhoneViewport()) {
      const cleanup = boot();
      return () => cleanup?.();
    }
    // phones: wait for an idle slot
    let cleanup: (() => void) | null = null;
    let cancelled = false;
    const run = () => {
      if (!cancelled) cleanup = boot();
    };
    const idle = typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(run, { timeout: 600 }) : null;
    const timer = idle === null ? setTimeout(run, 600) : null;
    return () => {
      cancelled = true;
      if (idle !== null) window.cancelIdleCallback(idle);
      if (timer !== null) clearTimeout(timer);
      cleanup?.();
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed top-0 left-0 -z-10 overflow-hidden"
      style={{
        width: "calc(100vw / var(--ui-scale, 1))",
        height: "calc(var(--viewport-height, 100vh) / var(--ui-scale, 1))",
        background: failed ? RIBBON_FALLBACK_GRADIENT : undefined,
      }}
    >
      <canvas ref={canvasRef} className="block h-full w-full bg-background" />
    </div>
  );
}

/* ================================================================== */
/* Edge lens overlay (z-30)                                            */
/* ================================================================== */
export function EdgeLens() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || prefersReducedMotion()) return;
    const cleanup = mountEdgeLens(canvas);
    return () => cleanup?.();
  }, []);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 block h-full w-full motion-reduce:hidden"
      style={{ zIndex: 30 }}
    />
  );
}

/* ================================================================== */
/* Loop scroll container (>= 1024px)                                   */
/* ================================================================== */
export function LoopScrollContainer({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState<number | null>(null);
  const enabled = width !== null && width >= BREAKPOINT_LOOP_SCROLL;

  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const { body, documentElement: html } = document;
    const prevBody = body.style.overflow;
    const prevHtml = html.style.overflow;
    body.style.overflow = "hidden";
    html.style.overflow = "hidden";
    let instance: LoopScroll | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const create = () => {
      if (!document.querySelector('[data-loop-scroll="container"]') || !document.querySelector('[data-loop-scroll="wrap"]')) {
        retry = setTimeout(create, 100);
        return;
      }
      retry = null;
      instance = new LoopScroll({
        attr: { container: '[data-loop-scroll="container"]', wrap: '[data-loop-scroll="wrap"]' },
        ...LOOP_SCROLL_DEFAULTS,
      });
    };
    create();
    return () => {
      if (retry) clearTimeout(retry);
      instance?.destroy();
      body.style.overflow = prevBody;
      html.style.overflow = prevHtml;
    };
  }, [enabled]);

  if (!enabled) return <div>{children}</div>;
  return (
    <div className="loop-root">
      <div data-loop-scroll="container" className="loop-container">
        <div data-loop-scroll="wrap" className="loop-wrap">
          {children}
        </div>
        <div data-loop-scroll="wrap-clone" className="loop-wrap" aria-hidden="true">
          {children}
        </div>
      </div>
    </div>
  );
}

/* ================================================================== */
/* Loop progress dots                                                  */
/* ================================================================== */
export function LoopProgress({ dotCount = 24 }: { dotCount?: number }) {
  const [p, setP] = useState<LoopScrollProgress | null>(null);
  useEffect(() => {
    const on = (e: Event) => setP((e as CustomEvent<LoopScrollProgress>).detail);
    window.addEventListener(LOOP_SCROLL_PROGRESS_EVENT, on);
    return () => window.removeEventListener(LOOP_SCROLL_PROGRESS_EVENT, on);
  }, []);
  if (!p) return null;
  const lit = Math.round((Math.abs(p.cycleProgress) % 1) * dotCount);
  const half = Math.round(((3.2 * dotCount + (dotCount - 1) * 4) / 2) * 1.25) / 1.25;
  return (
    <div
      className="loop-progress pointer-events-none fixed left-page-gutter z-50 hidden lg:block"
      style={{ marginTop: -half }}
    >
      <div className="flex flex-col items-center" style={{ gap: 4 }}>
        {Array.from({ length: dotCount }, (_, i) => (
          <span
            key={i}
            className="block rounded-full transition-opacity duration-200"
            style={{ width: 3.2, height: 3.2, backgroundColor: "#000000", opacity: i < lit ? 1 : 0 }}
          />
        ))}
      </div>
    </div>
  );
}
