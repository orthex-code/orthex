/**
 * Orthex ($ORTHEX) terminal copy. String lengths mirror the original layout limits:
 * menu <= 20 (desktop) / 15-16 (mobile), field <= 54, shortField / mobile lines <= 34, banner lines <= 61.
 * (Copy rewritten from the earlier scanner product; the layout limits are unchanged.)
 */
import type { CoreState, ProviderId, View } from "@orthex/core";
import type { ModeId } from "./world3d";

export interface Story {
  id: string;
  title: string;
  tag: string;
  body: string;
  prompt?: string;
}

export interface ViewInfo {
  number: string;
  slug: string;
  name: string;
  menu: string;
  mobileMenu: string;
  field: string;
  shortField: string;
  projection: string;
  mobileProjection: string;
  category: string;
  story: Story;
}

export interface Example extends Story {
  category: string;
  teaser: string;
}

/** "#" = placeholder, not live yet. "/" = Orthex landing. */
export const LINKS: Record<string, string> = { home: "/", start: "#", pricing: "#" };

export const BRAND = {
  name: "ORTHEX",
  ticker: "$ORTHEX",
  header: "ORTHEX / CODING AGENT ONLINE",
  homeLabel: "ORTHEX HOME ↗",
  sourceLabel: "SOURCE: ORTHEX HOME ↗",
  whyLabel: "ORTHEX / 3 VIEWS",
  modesLabel: "READ/CODE/REVIEW",
  tryAsking: "TRY ASKING ORTHEX",
  mobileFooter: "ORTHEX",
  defaultLog: "ASK ORTHEX. TYPE /HELP FOR COMMANDS.",
  /** Same message, one 32-col mobile row. */
  defaultLogMobile: "ASK ORTHEX. TYPE /HELP.",
  bannerDesktop: [
    "N I X I E / AGENT TERMINAL",
    "YOUR MODEL. YOUR KEY. YOUR REPO.",
    "AN AI CODING AGENT THAT RUNS IN YOUR PROJECT FOLDER.",
    "EDITS AND COMMANDS ASK FIRST. KEYS GO ONLY TO YOUR PROVIDER.",
    "ARROWS TO EXPLORE. ENTER TO OPEN.",
  ],
  bannerMobile: ["N I X I E", "BRING YOUR OWN KEY", "CODES IN YOUR REPO", "ASKS BEFORE EDITS", "KEYS: PROVIDER ONLY"],
  suggestionsDesktop: ["explain how this repo is structured", "fix the failing test", "review my uncommitted changes"],
  suggestionsMobile: ["explain this repo", "fix failing test", "review my diff"],
  ctaStart: "GET $ORTHEX [G]",
};

export const VIEWS: Record<View, ViewInfo> = {
  read: {
    number: "01",
    slug: "read",
    name: "READ THE CODE.",
    menu: "1 READ",
    mobileMenu: "1 READ",
    field: "READ-ONLY TOOLS. ORTHEX LOOKS AND NEVER TOUCHES.",
    shortField: "READ-ONLY. LOOKS, NEVER TOUCHES.",
    projection: "REPO -> READ TOOLS -> ANSWER",
    mobileProjection: "REPO -> ANSWER",
    category: "read",
    story: {
      id: "view-read",
      title: "ASK ABOUT ANY FILE. CHANGE NOTHING.",
      tag: "01 / READ VIEW / READ-ONLY TOOLS",
      body:
        "In the READ view Orthex only gets tools that look: list files, read files, search the code.\n\n" +
        "Use it to learn a new codebase, trace a bug or find where something lives.\n\n" +
        "Nothing is written and no command runs, whatever the permission mode says.",
    },
  },
  code: {
    number: "02",
    slug: "code",
    name: "WRITE THE CODE.",
    menu: "2 CODE",
    mobileMenu: "2 CODE",
    field: "ALL TOOLS. EDITS AND COMMANDS ASK FIRST.",
    shortField: "ALL TOOLS. ASKS BEFORE IT ACTS.",
    projection: "PROMPT -> PLAN -> EDIT -> TEST",
    mobileProjection: "PROMPT -> EDIT",
    category: "code",
    story: {
      id: "view-code",
      title: "ONE AGENT. YOUR KEYBOARD.",
      tag: "02 / CODE VIEW / ALL TOOLS",
      body:
        "In the CODE view Orthex reads, edits files and runs commands inside the folder you started it in.\n\n" +
        "In ask mode every edit shows its diff and every command waits for your yes. Auto-edit skips the edit prompts; full asks nothing.\n\n" +
        "It uses your own model key, sent only to the provider you chose.",
    },
  },
  review: {
    number: "03",
    slug: "review",
    name: "REVIEW THE DIFF.",
    menu: "3 REVIEW",
    mobileMenu: "3 REVIEW",
    field: "READS YOUR GIT DIFF AND COMMENTS ON IT.",
    shortField: "READS YOUR DIFF. COMMENTS.",
    projection: "GIT DIFF -> REVIEW -> NOTES",
    mobileProjection: "DIFF -> NOTES",
    category: "review",
    story: {
      id: "view-review",
      title: "A SECOND PAIR OF EYES.",
      tag: "03 / REVIEW VIEW / READ-ONLY + GIT DIFF",
      body:
        "In the REVIEW view Orthex reads your uncommitted changes and the files around them.\n\n" +
        "It points out bugs, missing tests and unclear names, and says where.\n\n" +
        "Like READ, it changes nothing. You decide what to fix.",
    },
  },
};

export const VIEW_IDS: View[] = ["read", "code", "review"];

/** Each view keeps one of the existing 3D scenes, in order. */
export const VIEW_SCENES: Record<View, ModeId> = { read: "scan", code: "agent", review: "portfolio" };

export const CATEGORIES = [
  { id: "read", label: "READ", description: "LEARN THE CODE, CHANGE NOTHING" },
  { id: "code", label: "CODE", description: "EDITS AND COMMANDS, WITH YOUR YES" },
  { id: "review", label: "REVIEW", description: "YOUR DIFF, CHECKED BEFORE COMMIT" },
];

export const EXAMPLES: Example[] = [
  {
    id: "map-repo",
    category: "read",
    title: "MAP THIS REPO",
    tag: "READ / STRUCTURE",
    teaser: "Where everything lives.",
    body:
      "Orthex lists the folders, reads the entry points and explains how the parts fit together.\n\n" +
      "Every claim names the file it came from, so you can open it yourself.",
    prompt: "explain how this repo is structured",
  },
  {
    id: "trace",
    category: "read",
    title: "TRACE A FUNCTION",
    tag: "READ / CALL SITES",
    teaser: "Who calls it, and why.",
    body:
      "Ask where a function is used. Orthex searches the code and follows the calls one step at a time.\n\n" +
      "It stops when it is not sure and tells you so, instead of guessing.",
    prompt: "who calls parseConfig and with what?",
  },
  {
    id: "explain-error",
    category: "read",
    title: "EXPLAIN THIS ERROR",
    tag: "READ / STACK TRACE",
    teaser: "Paste it, get the cause.",
    body:
      "Paste a stack trace. Orthex reads the files it points to and explains the likely cause.\n\n" +
      "In READ view it only looks. Switch to CODE when you want the fix.",
    prompt: "why does this throw: TypeError: cannot read 'id' of undefined",
  },
  {
    id: "fix-test",
    category: "code",
    title: "FIX THE FAILING TEST",
    tag: "CODE / RUN, EDIT, RERUN",
    teaser: "Runs it, fixes it, runs it again.",
    body:
      "Orthex runs your test command, reads the failure, edits the code and runs the tests again.\n\n" +
      "Each edit shows its diff and each command waits for your yes in ask mode.",
    prompt: "fix the failing test",
  },
  {
    id: "add-feature",
    category: "code",
    title: "ADD A SMALL FEATURE",
    tag: "CODE / PLAN THEN EDIT",
    teaser: "A plan first, then the edits.",
    body:
      "Describe the change. Orthex reads the code around it, says what it will touch, then edits.\n\n" +
      "Added lines are marked +, removed lines -. You approve each file.",
    prompt: "add a --verbose flag to the CLI",
  },
  {
    id: "refactor",
    category: "code",
    title: "RENAME ACROSS FILES",
    tag: "CODE / MULTI-FILE EDIT",
    teaser: "One name, every file.",
    body:
      "Ask for a rename or a small refactor. Orthex finds every use and edits them one file at a time.\n\n" +
      "It runs the type checker afterwards if your project has one.",
    prompt: "rename getUser to fetchUser everywhere",
  },
  {
    id: "review-diff",
    category: "review",
    title: "REVIEW MY CHANGES",
    tag: "REVIEW / GIT DIFF",
    teaser: "Before you commit.",
    body:
      "Orthex reads git diff and the files around each change, then lists what looks wrong.\n\n" +
      "Each note names the file and line. Nothing is changed.",
    prompt: "review my uncommitted changes",
  },
  {
    id: "missing-tests",
    category: "review",
    title: "WHAT IS UNTESTED?",
    tag: "REVIEW / COVERAGE GAPS",
    teaser: "New code without a test.",
    body:
      "Orthex compares the changed code with the test files and points at branches nothing covers.\n\n" +
      "It suggests test cases. It does not write them in REVIEW view.",
    prompt: "which of my changes have no tests?",
  },
  {
    id: "commit-message",
    category: "review",
    title: "SUMMARISE THE DIFF",
    tag: "REVIEW / COMMIT MESSAGE",
    teaser: "A message that says why.",
    body:
      "Orthex reads the diff and drafts a short commit message: what changed and why.\n\n" +
      "You copy it. Orthex never commits for you in REVIEW view.",
    prompt: "write a commit message for my changes",
  },
];

export const OVERVIEW: Story = {
  id: "overview",
  title: "AN AI CODING AGENT ON YOUR MACHINE.",
  tag: "ORTHEX / PRODUCT OVERVIEW",
  body:
    "Orthex is a coding agent you run in your project folder. It reads, edits and runs commands there, and nowhere else.\n\n" +
    "Bring your own key: Anthropic, OpenAI, Google, OpenRouter or a local Ollama model. The key goes only to that provider.\n\n" +
    "Edits and commands ask first unless you choose otherwise. The agent opens for $ORTHEX holders.",
};

export const HOLDER_ACCESS: Story = {
  id: "free",
  title: "HOLD $ORTHEX. UNLOCK THE AGENT.",
  tag: "04 / HOLDER ACCESS / ONE MINIMUM",
  body:
    "The agent runs for wallets that hold the $ORTHEX minimum. The minimum is not final yet.\n\n" +
    "Log in once: connect a wallet and sign one message. It costs no gas and approves nothing. A login lasts 24 hours.\n\n" +
    "Log in with /login in the app or `orthex login` in your terminal. Contract address and the $10 minimum: orthex.codes/docs.",
};

export const HELP_ROWS: [string, string][] = [
  ["ARROWS / TAB", "SELECT A CONTROL"],
  ["ENTER / SPACE", "OPEN / APPLY"],
  ["1 - 5", "3 VIEWS / ACCESS / DISPLAY"],
  ["U / E / A", "STORY / EXAMPLES / OVERVIEW"],
  ["C / T / M", "COLOR / RASTER / AUDIO"],
  ["G", "GET $ORTHEX (PLACEHOLDER)"],
  ["SHIFT + ARROWS", "ROTATE THE 3D IMAGE"],
  ["+ - / R", "ZOOM / RESET THE VIEW"],
  ["B / /", "REPLAY INTRO / COMMAND LINE"],
  ["ESC / ?", "CLOSE / HELP"],
];

export const HELP_NOTE = "Free text goes to the agent. ESC stops a turn; PGUP/PGDN scroll it. /HELP lists commands.";

export const SLASH_HELP: Story = {
  id: "slash-help",
  title: "SLASH COMMANDS",
  tag: "AGENT / COMMAND LINE",
  body:
    "/help - this list\n/clear - start a new session\n/model <provider> <model> - choose the model\n" +
    "/mode <ask|auto-edit|full> - permission mode\n/view <read|code|review> - switch view\n" +
    "/sessions - saved sessions\n/key - enter an API key\n/login - wallet login\n/quit - how to stop orthex\n\n" +
    "Words: READ, CODE, REVIEW, EXAMPLES, SAVED, OVERVIEW, ACCESS, CONFIG, COLOR <NAME>, STORY, INTRO, SWEEP, RESET, ASCII, MOSAIC, SOUND.\n\n" +
    "Anything else is sent to the agent.",
};

/** Session screen and agent dialogs (permission, model key setup, saved sessions, wallet login). */
export const AGENT_COPY = {
  session: "SESSION",
  working: "WORKING",
  idle: "READY",
  escStops: "ESC STOPS",
  mcp: "MCP",
  scrollHint: "PGUP/PGDN",
  permission: {
    title: "PERMISSION",
    command: "ORTHEX WANTS TO RUN THIS COMMAND:",
    edit: "ORTHEX WANTS TO EDIT",
    yes: "[Y] YES",
    no: "[N] NO",
    always: "[A] ALWAYS (THIS SESSION)",
    more: "PGUP/PGDN",
    log: "Permission needed. Y yes, N no, A always (this session).",
    /** An MCP turn (capped) does not keep "always" approvals, so it is not offered. */
    cappedLog: "Permission needed for an MCP task. Y yes, N no.",
  },
  setup: {
    title: "SETUP / MODEL KEY",
    lead: "NO API KEY FOUND FOR THE CURRENT MODEL.",
    model: "MODEL",
    pick: "KEY FOR (PRESS 1-5):",
    paste: "PASTE THE KEY INTO THE COMMAND LINE BELOW AND PRESS ENTER. IT IS NEVER SHOWN; ORTHEX SENDS IT ONLY TO YOUR PROVIDER.",
    env: "OR SET",
    envAfter: "BEFORE STARTING ORTHEX.",
    ollama: "OLLAMA RUNS LOCALLY AND NEEDS NO KEY. USE /MODEL OLLAMA <MODEL>.",
    field: "KEY > ",
    save: "SAVE KEY ↵",
    later: "LATER / ESC",
    sent: "Key sent to orthex. It is not shown or kept in this page.",
    empty: "No key entered.",
    unavailable: "Key entry is only available in the local app.",
    promptDropped: "Your prompt was not sent: set up a key first, then ask again.",
  },
  sessions: {
    title: "SESSIONS / RESUME",
    loading: "LOADING SAVED SESSIONS...",
    empty: "NO SAVED SESSIONS FOR THIS PROJECT YET.",
    failed: "SESSIONS ARE UNAVAILABLE RIGHT NOW.",
    count: "SAVED / ENTER RESUMES",
    current: "(CURRENT)",
    untitled: "(UNTITLED)",
    resume: "Resuming the session.",
    back: "RETURN TO TERMINAL ↵",
  },
  login: {
    title: "LOGIN / WALLET",
    lead: "OPEN THE PAGE, CHECK THAT IT SHOWS THIS CODE AND SIGN IN WITH THE WALLET THAT HOLDS $ORTHEX.",
    code: "CODE",
    open: "[O] OPEN PAGE",
    cancel: "[ESC] CANCEL",
    failed: "LOGIN FAILED:",
    close: "[ESC] CLOSE",
    starting: "Starting wallet login.",
    cancelling: "Cancelling the login.",
    loggedIn: "Logged in as",
    badUrl: "Not opened: the login page is not a web address.",
  },
  interrupt: "Stopping the turn.",
  /** Spec §5.2: full mode warns (on every hello and when /mode full is set). */
  fullMode: "WARNING: permission mode is FULL — edits and commands run without asking.",
  /** Same rule as `orthex config set-key`. */
  keyWhitespace: "Key not saved: it must be one line without spaces.",
} as const;

/** Providers in setup order (keys 1-5) and their environment variables; Ollama needs none. */
export const PROVIDER_CHOICES = [
  { id: "anthropic", label: "ANTHROPIC", env: "ANTHROPIC_API_KEY" },
  { id: "openai", label: "OPENAI", env: "OPENAI_API_KEY" },
  { id: "google", label: "GOOGLE", env: "GOOGLE_GENERATIVE_AI_API_KEY" },
  { id: "openrouter", label: "OPENROUTER", env: "OPENROUTER_API_KEY" },
  { id: "ollama", label: "OLLAMA (LOCAL, NO KEY)", env: "" },
] as const satisfies readonly { id: ProviderId; label: string; env: string }[];

/** The CRT glyph set has no "…", so cuts are marked with "...". */
const CUT = "...";

/** Keeps the end of a value (a path) and cuts from the left to fit. */
export function fitLeft(text: string, width: number): string {
  if (text.length <= width) return text;
  return width <= CUT.length ? text.slice(-width) : CUT + text.slice(text.length - width + CUT.length);
}

/** Keeps the start of a value and cuts from the right to fit. */
export function fitRight(text: string, width: number): string {
  if (text.length <= width) return text;
  return width <= CUT.length ? text.slice(0, width) : text.slice(0, width - CUT.length) + CUT;
}

/** A wallet as its first 4 and last 4 characters ("0x12...abcd"). */
export function shortWallet(w: string): string {
  return w.length > 11 ? `${w.slice(0, 4)}${CUT}${w.slice(-4)}` : w;
}

export function accessLabel(gate: CoreState["gate"]): string {
  if (!gate.ok) return "LOCKED";
  if (gate.dev) return "DEV GATE";
  const w = gate.wallet;
  return w ? `HOLDER ${shortWallet(w)}` : "HOLDER";
}

export const STATUS_LABEL_WIDTH = 8;

/** Home status rows (PROJECT / MODEL / ACCESS / MODE); each value fits `width` minus the label column. */
export function homeStatus(state: CoreState | null, width: number): [string, string][] {
  const w = Math.max(1, width - STATUS_LABEL_WIDTH);
  if (!state)
    return [
      ["PROJECT", "CONNECTING..."],
      ["MODEL", "-"],
      ["ACCESS", "-"],
      ["MODE", "-"],
    ];
  const key = state.keySet ? " · KEY SET" : " · NO KEY";
  return [
    ["PROJECT", fitLeft(state.cwd, w)],
    ["MODEL", fitRight(`${state.provider}/${state.model}`, Math.max(1, w - key.length)) + key],
    ["ACCESS", accessLabel(state.gate)],
    ["MODE", fitRight(modeLabel(state), w)],
  ];
}

/** The permission mode; during an MCP turn, with the cap that turn runs under. */
function modeLabel(state: CoreState): string {
  if (state.turnMaxMode) return `${state.mode} (MCP: ${state.turnMaxMode} cap)`;
  return state.mode === "full" ? "full · NOTHING ASKS" : state.mode;
}

/** Session header: READY, or WORKING (tagged MCP for an MCP turn) with the ESC hint when it fits `width`. */
export function sessionLabel(state: CoreState | null, width: number): string {
  if (!state?.busy) return `[ ${AGENT_COPY.session} / ${AGENT_COPY.idle} ]`;
  const working = state.turnMaxMode ? `${AGENT_COPY.mcp} · ${AGENT_COPY.working}` : AGENT_COPY.working;
  const full = `[ ${AGENT_COPY.session} / ${working} · ${AGENT_COPY.escStops} ]`;
  return full.length <= width ? full : `[ ${AGENT_COPY.session} / ${working} ]`;
}
