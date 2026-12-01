/**
 * Terminal engine: global state, rAF frame loop (intro -> reveal 1050 ms -> ready, immediate-mode redraw every
 * frame), boot (await the Terminal font, build the renderer, apply the hash deep link) and full teardown.
 */
import { AmbientAudio } from "./audio";
import { BrandMark } from "./brand-mark";
import { DEFAULT_COLOR, PALETTES, REVEAL_MS, layoutForViewport } from "./config";
import type { View } from "@orthex/core";
import type { AgentClient } from "../client";
import { DemoClient } from "../demo-client";
import { AGENT_COPY, BRAND, EXAMPLES, LINKS, VIEWS, VIEW_IDS, VIEW_SCENES, type Story } from "./content";
import { drawDialog } from "./dialogs";
import { hitTarget } from "./focus";
import { bindInput } from "./input";
import { IntroSequence } from "./intro";
import { drawBody, drawFooter, drawHeader } from "./layout";
import { runCommand } from "./commands";
import { activeColor, applyView, followAgentMode, followAgentState, onAgentEvent, onScanComplete, onScanProgress, setView, skipIntro } from "./actions";
import { syncAccessibility } from "./accessibility";
import { TerminalRenderer } from "./renderer";
import { Transcript } from "../session";
import { createAgentUi, resetAgentUi, syncAgentDialogs, type AgentUi } from "../screens/agent-dialogs";
import { SESSION_FIELD_DIM, sessionShown } from "../screens/session-screen";
export const STORAGE_KEY = "orthex-prompts-v1";

export type DialogId =
  | "config"
  | "help"
  | "list"
  | "saved"
  | "overview"
  | "message"
  | "usp"
  | "free"
  | "colors"
  | "response"
  | "permission"
  | "setup"
  | "sessions"
  | "login";

export interface Region {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  callback: () => void;
  range?: boolean;
  value?: number;
  onChange?: (v: number) => void;
  href?: string;
}

export interface TerminalDom {
  canvas: HTMLCanvasElement;
  input: HTMLInputElement;
  controls: HTMLElement;
  status: HTMLElement;
  copy: HTMLElement;
  fallback: HTMLElement;
}

export interface EngineOptions {
  /** The agent behind the terminal: WsClient for a local orthex, DemoClient (the default) for the web preview. */
  client?: AgentClient;
  /**
   * Prompt handed over by the landing composer (/terminal?q=...). Once the intro reaches "ready" (or is
   * skipped / reduced motion), it is written into the command line and sent through runCommand, the same
   * path as typed text: slash commands and known words run locally, anything else goes to the client.
   */
  initialPrompt?: string;
  /** Called once the initial prompt has been sent (the page uses it to drop ?q= from the URL). */
  onInitialPromptSent?: () => void;
  /** Start at "ready" without the boot intro (the web page switching from the demo to a live sandbox). */
  skipIntro?: boolean;
}

export interface TerminalState {
  view: View;
  mobile: boolean;
  color: string;
  colorPreview: string | null;
  auto: boolean;
  sound: boolean;
  mosaic: boolean;
  crt: boolean;
  gain: number;
  lens: number;
  glow: number;
  scanning: boolean;
  scanProgress: number;
  scanCount: number;
  dialog: DialogId | null;
  dialogStart: number;
  dialogClosing: number;
  selection: number;
  message: Story | null;
  category: string;
  listPage: number;
  detailPage: number;
  detailPages: number;
  detailStart: number;
  hover: string | null;
  focus: string | null;
  hoverStart: number;
  pageStart: number;
  now: number;
  ready: boolean;
  commandFocused: boolean;
  commandHistory: string[];
  historyIndex: number;
  lastLink: string | null;
  log: string;
  logAt: number;
  phase: "intro" | "reveal" | "ready";
  revealAt: number;
  keyboard: boolean;
  pendingFocus: string | null;
  modalOrigin: string;
  colorReturn: DialogId | null;
}

export class Engine {
  dom: TerminalDom;
  options: EngineOptions;
  client: AgentClient;
  /** The session as screen lines (session screen). */
  transcript = new Transcript();
  /** Permission queue, setup and sessions dialog state. */
  agent: AgentUi = createAgentUi();
  reduced: boolean;
  audio = new AmbientAudio();
  brandMark = new BrandMark();
  intro = new IntroSequence();
  savedIdeas: string[] = [];
  state: TerminalState;
  regions: Region[] = [];
  term!: TerminalRenderer;
  lastFrameTime = 0;
  a11ySignature = "";
  a11yCopyCache = "";
  drag: {
    region?: Region;
    world: boolean;
    lastX: number;
    lastY: number;
    moved: number;
    pinch?: number;
  } | null = null;
  activePointers = new Map<number, { x: number; y: number }>();
  afterDialogClose: (() => void) | null = null;
  cleanups: (() => void)[] = [];
  raf = 0;
  disposed = false;

  constructor(dom: TerminalDom, options: EngineOptions = {}) {
    this.dom = dom;
    this.options = options;
    this.client = options.client ?? new DemoClient();
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      if (Array.isArray(saved))
        this.savedIdeas = [...new Set(saved as string[])].filter((id) => EXAMPLES.some((e) => e.id === id));
    } catch {}
    this.state = {
      view: "code",
      mobile: window.innerWidth < 700,
      color: DEFAULT_COLOR,
      colorPreview: null,
      auto: !this.reduced,
      sound: false,
      mosaic: false,
      crt: true,
      gain: 1,
      lens: 0.11,
      glow: 0.9,
      scanning: false,
      scanProgress: 0,
      scanCount: 0,
      dialog: null,
      dialogStart: 0,
      dialogClosing: 0,
      selection: 0,
      message: null,
      category: VIEWS.code.category,
      listPage: 0,
      detailPage: 0,
      detailPages: 1,
      detailStart: 0,
      hover: null,
      focus: null,
      hoverStart: 0,
      pageStart: 0,
      now: 0,
      ready: false,
      commandFocused: false,
      commandHistory: [],
      historyIndex: 0,
      lastLink: null,
      log: BRAND.defaultLog,
      logAt: 0,
      phase: this.reduced || options.skipIntro ? "ready" : "intro",
      revealAt: 0,
      keyboard: false,
      pendingFocus: null,
      modalOrigin: "code",
      colorReturn: null,
    };
  }

  log(text: string) {
    this.state.log = text.toUpperCase();
    this.state.logAt = performance.now();
    this.dom.status.textContent = text;
  }

  /** Adds a listener and remembers how to remove it. */
  listen<K extends keyof HTMLElementEventMap>(
    target: EventTarget,
    type: K | string,
    handler: (e: never) => void,
    opts?: AddEventListenerOptions,
  ) {
    const h = handler as unknown as EventListener;
    target.addEventListener(type, h, opts);
    this.cleanups.push(() => target.removeEventListener(type, h, opts));
  }

  frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const s = this.state;
    if (!this.term || document.hidden) {
      this.lastFrameTime = now;
      return;
    }
    const dt = Math.min(0.15, (now - this.lastFrameTime) / 1000 || 0.016);
    this.lastFrameTime = now;
    s.now = now;
    if (s.dialogClosing && now - s.dialogClosing > 180) {
      s.dialog = null;
      s.dialogClosing = 0;
      s.focus = null;
      this.term.worldVisibility = 1;
      s.pendingFocus = s.modalOrigin;
      const after = this.afterDialogClose;
      this.afterDialogClose = null;
      after?.();
    }
    const grid = this.term.grid;
    grid.clear();
    this.regions = [];
    if (s.phase === "intro") {
      const fade = this.intro.draw(grid, now);
      this.term.setIntro(this.intro.presentation);
      if (this.intro.remaining(now) > 0) {
        this.regions.push({
          id: "boot-skip",
          x: Math.floor((grid.cols - 28) / 2),
          y: grid.rows - 3,
          w: 28,
          h: 1,
          label: "Skip abstract introduction. Enter or Escape.",
          callback: () => skipIntro(this),
        });
        this.term.boot = Math.min(1, (this.intro.elapsed(now) + 60) / 480);
        this.term.worldVisibility = 0;
        grid.flush();
        syncAccessibility(this);
        this.term.gain = s.gain * fade;
        this.term.draw(now, dt);
        this.term.gain = s.gain;
        return;
      }
      s.phase = "reveal";
      s.revealAt = now;
      s.pageStart = now;
      grid.clear();
    }
    this.term.setIntro(null);
    const t = s.phase === "reveal" ? Math.max(0, Math.min(1, (now - s.revealAt) / REVEAL_MS)) : 1;
    if (t === 1 && !s.ready) {
      s.ready = true;
      s.phase = "ready";
      s.pageStart = now;
      s.pendingFocus = s.view;
      // Draw the ">" focus prefix on the initially focused menu item (as the original does at load);
      // the first pointer move clears it again.
      s.keyboard = true;
      document.body.dataset.ready = "true";
      this.sendInitialPrompt();
    }
    syncAgentDialogs(this);
    drawHeader(this, grid);
    drawBody(this, grid);
    drawFooter(this, grid);
    drawDialog(this, grid);
    syncAccessibility(this);
    this.term.boot = 1;
    grid.flush(t, true);
    this.term.worldVisibility = s.dialog ? 0 : t * (sessionShown(this) ? SESSION_FIELD_DIM : 1);
    this.term.draw(now, dt);
  };

  async boot() {
    try {
      await document.fonts.load("24px Terminal");
    } catch {}
    if (this.disposed) return;
    try {
      const layout = layoutForViewport();
      this.state.mobile = layout.mobile;
      this.term = new TerminalRenderer(this.dom.canvas, {
        ...layout,
        reduced: this.reduced,
        introMark: this.brandMark,
        onScanProgress: (p) => onScanProgress(this, p),
        onScanComplete: () => onScanComplete(this),
        onError: () => {
          if (!this.disposed) this.dom.fallback.hidden = false;
        },
      });
      this.term.world.auto = this.state.auto;
      this.term.world.setMode(VIEW_SCENES[this.state.view]);
      this.term.setColor(PALETTES.find((p) => p.id === this.state.color)!, true);
      this.term.compositeUniforms.uScan.value = -1;
      this.state.logAt = performance.now();
      this.state.pageStart = this.state.logAt;
      this.dom.status.textContent = BRAND.defaultLog;
      bindInput(this);
      this.cleanups.push(
        this.client.onState((state) => {
          applyView(this, state.view);
          followAgentState(this, state.busy);
          followAgentMode(this, state.mode);
        }),
        this.client.onEvent((e) => onAgentEvent(this, e)),
        this.client.onReset(() => {
          this.transcript.clear();
          resetAgentUi(this);
        }),
      );
      const hash = location.hash.slice(1);
      const view = VIEW_IDS.find((id) => VIEWS[id].slug === hash);
      this.client
        .connect()
        .then(() => {
          if (this.disposed) return;
          if (view) setView(this, view);
          // First hello without a key: the setup dialog opens once the screen is ready (web preview: never).
          if (this.client.acceptsKeys === true && this.client.state()?.keySet === false) this.agent.setupDue = true;
        })
        .catch((err: unknown) => {
          if (!this.disposed) this.log(err instanceof Error ? err.message : String(err));
        });
      this.raf = requestAnimationFrame(this.frame);
    } catch (err) {
      console.error("Orthex terminal initialization failed:", err);
      this.dom.fallback.hidden = false;
    }
  }

  /** Puts the landing's ?q= prompt on the "YOU >" line, then sends it like a typed command. */
  sendInitialPrompt() {
    const prompt = this.options.initialPrompt?.trim();
    this.options.initialPrompt = undefined;
    if (!prompt) return;
    const input = this.dom.input;
    input.value = prompt.slice(0, input.maxLength > 0 ? input.maxLength : undefined);
    const timer = window.setTimeout(() => {
      if (this.disposed) return;
      // The setup dialog owns the command line (it would take the prompt as a key): drop the hand-off instead.
      if (this.state.dialog === "setup") {
        input.value = "";
        this.log(AGENT_COPY.setup.promptDropped);
      }
      else if (input.value) runCommand(this, input.value);
      this.options.onInitialPromptSent?.();
    }, this.reduced ? 0 : 650);
    this.cleanups.push(() => clearTimeout(timer));
  }

  /** Debug / QA hook (exposed as window.__orthex). */
  get status() {
    const s = this.state;
    return {
      renderer: "single-character-matrix",
      color: activeColor(this),
      committedColor: s.color,
      ready: s.ready,
      phase: s.phase,
      cols: this.term?.grid.cols,
      rows: this.term?.grid.rows,
      view: s.view,
      core: this.client.state(),
      transcript: this.transcript.lines(this.state.mobile ? 34 : 54).map((l) => l.text),
      pendingPermissions: this.agent.pending.map((p) => p.id),
      focus: s.focus,
      dialog: s.dialog,
      message: s.message?.id,
      category: s.category,
      scanning: s.scanning,
      savedCount: this.savedIdeas.length,
      auto: s.auto,
      mosaic: s.mosaic,
      crt: s.crt,
      sound: s.sound,
      log: s.log,
      reducedMotion: this.reduced,
      source: LINKS.home,
    };
  }

  debugApi() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const engine = this;
    return {
      get status() {
        return engine.status;
      },
      hitTarget: (id: string) => hitTarget(engine, id),
      get controls() {
        return engine.regions.map(({ id, label, x, y, w, h, href }) => ({ id, label, x, y, w, h, href }));
      },
      get text() {
        return engine.term?.grid.toLines();
      },
    };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    for (const c of this.cleanups.splice(0)) c();
    this.client.close();
    this.audio.dispose();
    this.term?.dispose();
    delete document.body.dataset.ready;
  }
}
