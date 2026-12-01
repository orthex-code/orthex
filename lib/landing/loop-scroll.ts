// Infinite loop scroller (ported from module 92296).
// The content is rendered twice inside a fixed root; wheel input feeds a
// velocity that decays geometrically, and the position wraps by one copy height.
import {
  LOOP_SCROLL_PROGRESS_EVENT,
  LOOP_SCROLL_TO_EVENT,
  type LoopScrollProgress,
} from "./events";

export interface LoopScrollParams {
  attr: { container: string; wrap: string };
  friction: number;
  speedFactor: number;
  mobileFriction: number;
  mobileSpeedFactor: number;
  onProgressChange?: (p: LoopScrollProgress) => void;
}

export const LOOP_SCROLL_DEFAULTS = {
  friction: 0.55,
  speedFactor: 0.25,
  mobileFriction: 0.92,
  mobileSpeedFactor: 0.1,
} as const;

interface TouchSample {
  y: number;
  time: number;
}

/** True when the wheel event should scroll a nested scrollable element instead. */
function nestedCanScroll(e: WheelEvent): boolean {
  let el = e.target as HTMLElement | null;
  while (el && el !== document.body) {
    if (el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
      const atTop = el.scrollTop <= 0;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      if ((e.deltaY < 0 && !atTop) || (e.deltaY > 0 && !atBottom)) return true;
    }
    el = el.parentElement;
  }
  return false;
}

export class LoopScroll {
  private params: LoopScrollParams;
  private container: HTMLElement | null = null;
  private wrap: HTMLElement | null = null;
  private progress = 0;
  private pos = 0;
  private velocity = 0;
  private isTouching = false;
  private lastTouchY = 0;
  private touchPositions: TouchSample[] = [];
  private wrapHeight = 0;
  private lastProgressSegment = 0;
  private isPaused = false;
  private scrollAllowed = true;
  private isDestroyed = false;
  private lastEmittedProgress = 0;
  private speedFactor: number;
  private friction: number;
  private rafId = 0;

  constructor(params: LoopScrollParams) {
    this.params = params;
    this.speedFactor = params.speedFactor;
    this.friction = params.friction;
    this.checkMobile();
    this.prepareLayout();
    this.attach();
    this.frameLoop();
  }

  private checkMobile = () => {
    const mobile = window.innerWidth < 768;
    this.speedFactor = mobile ? this.params.mobileSpeedFactor : this.params.speedFactor;
    this.friction = mobile ? this.params.mobileFriction : this.params.friction;
  };

  private prepareLayout() {
    this.container = document.querySelector<HTMLElement>(this.params.attr.container);
    this.wrap = document.querySelector<HTMLElement>(this.params.attr.wrap);
    if (!this.container || !this.wrap) return;
    this.wrapHeight = this.wrap.offsetHeight;
    this.container.style.willChange = "transform";
    this.container.style.transform = "translateZ(0)";
  }

  private attach() {
    window.addEventListener("wheel", this.onWheel, { passive: true });
    window.addEventListener(LOOP_SCROLL_TO_EVENT, this.onScrollTo as EventListener);
    window.addEventListener("touchstart", this.onTouchStart, { passive: true });
    window.addEventListener("touchmove", this.onTouchMove, { passive: true });
    window.addEventListener("touchend", this.onTouchEnd);
    window.addEventListener("resize", this.onResize);
    window.addEventListener("resize", this.checkMobile);
  }

  pause() {
    this.isPaused = true;
  }
  resume() {
    this.isPaused = false;
  }
  setScrollAllowed(v: boolean) {
    this.scrollAllowed = v;
  }

  setProgress(px: number) {
    if (!isFinite(px) || px < 0) return;
    const t = -px;
    this.pos = t;
    this.progress = t;
    this.velocity = 0;
    this.lastEmittedProgress = t;
    this.view();
    this.emitProgress(true);
  }

  private onWheel = (e: WheelEvent) => {
    if (this.isPaused || !this.scrollAllowed || nestedCanScroll(e)) return;
    const dv = -e.deltaY * this.speedFactor;
    if (isFinite(dv)) this.velocity += dv;
  };

  private onTouchStart = (e: TouchEvent) => {
    this.isTouching = true;
    this.lastTouchY = e.touches[0].clientY;
    this.touchPositions = [];
    this.velocity = 0;
  };

  private onTouchMove = (e: TouchEvent) => {
    if (this.isPaused || !this.scrollAllowed) return;
    const y = e.touches[0].clientY;
    const d = Math.max(Math.min(y - this.lastTouchY, 50), -50);
    if (isFinite(d)) {
      this.pos += d;
      this.progress += d;
    }
    this.lastTouchY = y;
    const now = performance.now();
    if (isFinite(y) && isFinite(now)) this.touchPositions.push({ y, time: now });
    if (this.touchPositions.length > 10) this.touchPositions.shift();
  };

  private onTouchEnd = () => {
    this.isTouching = false;
    if (this.touchPositions.length >= 2) {
      const v: number[] = [];
      for (let i = this.touchPositions.length - 1; i > 0; i--) {
        const dy = this.touchPositions[i].y - this.touchPositions[i - 1].y;
        let dt = (this.touchPositions[i].time - this.touchPositions[i - 1].time) / 1e3;
        if (dt <= 0) dt = 0.001;
        const s = dy / dt;
        if (isFinite(s)) v.push(s);
      }
      if (v.length) {
        const fling = (v.reduce((a, b) => a + b, 0) / v.length) * 0.025;
        this.velocity = isFinite(fling) ? fling : 0;
      } else this.velocity = 0;
    }
    this.touchPositions = [];
  };

  private onResize = () => {
    if (this.isPaused || !this.wrap) return;
    const prev = this.wrapHeight;
    const next = this.wrap.offsetHeight;
    if (prev > 0 && next > 0 && prev !== next) {
      const r = next / prev;
      this.progress *= r;
      this.pos *= r;
      this.lastEmittedProgress *= r;
    }
    this.wrapHeight = next;
    this.emitProgress(true);
  };

  private onScrollTo = (e: CustomEvent<{ progressPx: number }>) => {
    const px = e?.detail?.progressPx;
    if (isFinite(px) && px >= 0) this.setProgress(px);
  };

  private frameLoop = () => {
    if (this.isDestroyed) return;
    this.loopController();
    this.view();
    if (!this.isDestroyed) this.rafId = requestAnimationFrame(this.frameLoop);
  };

  private view() {
    if (this.container) this.container.style.transform = `translate3d(0, ${this.pos}px, 0)`;
  }

  private loopController() {
    if (!this.isTouching && this.scrollAllowed) {
      if (isFinite(this.velocity)) {
        this.pos += this.velocity;
        this.progress += this.velocity;
        this.velocity *= this.friction;
      } else this.velocity = 0;
      if (Math.abs(this.velocity) < 0.001 || !isFinite(this.velocity)) this.velocity = 0;
    }
    const segment = Math.floor(this.progress / 500);
    if (segment !== this.lastProgressSegment) {
      this.onResize();
      this.lastProgressSegment = segment;
    }
    if (this.wrapHeight > 0) {
      if (this.pos < -this.wrapHeight) this.pos += this.wrapHeight;
      else if (this.pos > 0) this.pos -= this.wrapHeight;
    }
    if (!isFinite(this.pos)) this.pos = 0;
    if (!isFinite(this.progress)) this.progress = 0;
    this.emitProgress();
  }

  getCycleProgress() {
    return this.wrapHeight > 0 ? this.progress / this.wrapHeight : 0;
  }

  private emitProgress(force = false) {
    if (!force && Math.abs(this.progress - this.lastEmittedProgress) < 1) return;
    this.lastEmittedProgress = this.progress;
    const detail: LoopScrollProgress = {
      progress: this.progress,
      cycleProgress: this.getCycleProgress(),
    };
    window.dispatchEvent(new CustomEvent(LOOP_SCROLL_PROGRESS_EVENT, { detail }));
    this.params.onProgressChange?.(detail);
  }

  destroy() {
    this.isDestroyed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener("wheel", this.onWheel);
    window.removeEventListener("touchstart", this.onTouchStart);
    window.removeEventListener("touchmove", this.onTouchMove);
    window.removeEventListener("touchend", this.onTouchEnd);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("resize", this.checkMobile);
    window.removeEventListener(LOOP_SCROLL_TO_EVENT, this.onScrollTo as EventListener);
    if (this.container) {
      this.container.style.willChange = "";
      this.container.style.transform = "";
    }
  }
}
