"use client";
// Global slideshow store (ported from module 44207). One store per id so the
// two loop-scroll copies of a carousel stay in sync. 12s per slide; any manual
// interaction stops autoplay for that id for good.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { prefersReducedMotion } from "./media";

export const SLIDE_DURATION_MS = 12000;

interface SlideState {
  active: number;
  autoplay: boolean;
  /** Bumped on every change so progress bars restart their animation. */
  tick: number;
}

interface Store {
  state: SlideState;
  total: number;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setTimeout> | null;
}

const stores = new Map<string, Store>();
const SERVER_STATE: SlideState = { active: 0, autoplay: true, tick: 0 };

function getStore(id: string, total: number): Store {
  let s = stores.get(id);
  if (!s) {
    // Reduced motion: no autoplay (WCAG 2.2.2); slides change only on user input.
    const autoplay = !prefersReducedMotion();
    s = { state: { active: 0, autoplay, tick: 0 }, total, listeners: new Set(), timer: null };
    stores.set(id, s);
  }
  s.total = total;
  return s;
}

function emit(s: Store) {
  s.listeners.forEach((l) => l());
}

function schedule(s: Store) {
  if (s.timer) clearTimeout(s.timer);
  s.timer = null;
  if (!s.state.autoplay || s.listeners.size === 0 || s.total < 2) return;
  s.timer = setTimeout(() => {
    s.state = { ...s.state, active: (s.state.active + 1) % s.total, tick: s.state.tick + 1 };
    emit(s);
    schedule(s);
  }, SLIDE_DURATION_MS);
}

export interface Slideshow {
  active: number;
  autoplay: boolean;
  tick: number;
  /** Manual selection: stops autoplay. */
  select: (index: number) => void;
  next: () => void;
  prev: () => void;
}

export function useSlideshow(total: number, id: string): Slideshow {
  const store = getStore(id, total);

  const subscribe = useCallback(
    (cb: () => void) => {
      const s = getStore(id, total);
      s.listeners.add(cb);
      if (s.listeners.size === 1) schedule(s);
      return () => {
        s.listeners.delete(cb);
        if (s.listeners.size === 0 && s.timer) {
          clearTimeout(s.timer);
          s.timer = null;
        }
      };
    },
    [id, total],
  );

  const state = useSyncExternalStore(
    subscribe,
    () => store.state,
    () => SERVER_STATE,
  );

  // keep the active index in range when the number of pages changes
  useEffect(() => {
    const s = getStore(id, total);
    if (s.state.active > total - 1) {
      s.state = { ...s.state, active: Math.max(0, total - 1), tick: s.state.tick + 1 };
      emit(s);
    }
  }, [id, total]);

  const select = useCallback(
    (index: number) => {
      const s = getStore(id, total);
      const n = Math.max(1, s.total);
      s.state = { active: ((index % n) + n) % n, autoplay: false, tick: s.state.tick + 1 };
      if (s.timer) clearTimeout(s.timer);
      s.timer = null;
      emit(s);
    },
    [id, total],
  );

  return {
    active: Math.min(state.active, Math.max(0, total - 1)),
    autoplay: state.autoplay,
    tick: state.tick,
    select,
    next: () => select(state.active + 1),
    prev: () => select(state.active - 1),
  };
}
