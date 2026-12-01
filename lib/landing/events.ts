// Window CustomEvent names shared by the landing modules.
export const LOOP_SCROLL_PROGRESS_EVENT = "loopscroll:progress";
export const LOOP_SCROLL_TO_EVENT = "loopscroll:scrollTo";
export const DOT_FIELD_VISIBILITY_EVENT = "landing:dot-field-visibility";
export const BREAKPOINT_LOOP_SCROLL = 1024;

export interface LoopScrollProgress {
  progress: number;
  cycleProgress: number;
}

export interface DotFieldVisibility {
  sourceId: string;
  inView: boolean;
}

/**
 * Scroll to an element on the landing page. Works with the loop scroller
 * (desktop) and with normal document scroll (mobile/tablet).
 */
export function scrollToLandingTarget(selector: string): void {
  const wrap = document.querySelector<HTMLElement>('[data-loop-scroll="wrap"]');
  const target = (wrap ?? document).querySelector<HTMLElement>(selector);
  if (!target) return;
  if (wrap) {
    const zoom = parseFloat(getComputedStyle(document.body).zoom) || 1;
    const wrapTop = wrap.getBoundingClientRect().top;
    const top = (target.getBoundingClientRect().top - wrapTop) / zoom;
    // LoopScroll.setProgress(px) puts the wrap's px offset at the viewport top; leave 80px of air.
    window.dispatchEvent(
      new CustomEvent(LOOP_SCROLL_TO_EVENT, { detail: { progressPx: Math.max(0, top - 80) } }),
    );
    return;
  }
  target.scrollIntoView({ behavior: "smooth", block: "start" });
}
