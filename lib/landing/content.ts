// All landing copy for Orthex ($ORTHEX). Lengths mirror the original layout.
// Every figure, answer and session here is DEMO data and must stay labelled as such.
// Only real features are named: BYOK providers, READ/CODE/REVIEW views, permission
// modes (ask, auto-edit, full), sessions, holder wallet login, the CLI, the desktop
// app and the MCP server (orthex_task, capped at auto-edit).

export const BRAND = {
  name: "Orthex",
  ticker: "$ORTHEX",
  /** The gate's default rule (ORTHEX_MIN_HOLD_USD=10), priced from the DEX at login. */
  minHold: "$10 of $ORTHEX",
  /** Shown until the owner sets the contract address in /admin (read live from /api/site). */
  contractPending: "Soon",
  siteUrl: "https://orthex.codes",
  terminalHref: "/terminal",
  /** Install guide (app/install): CLI on npm, MCP, and the Windows installer on GitHub Releases. */
  installHref: "/install",
  cliHref: "/install#cli",
  links: {
    x: "https://x.com/orthex_code",
    /** Docs = the whitepaper (app/docs): concept, agent, keys, access, token, security, status. */
    docs: "/docs",
  },
} as const;

export const NAV = {
  pills: [
    { label: "Access", href: "#pricing" },
    { label: "Install", href: BRAND.installHref },
    { label: "Docs", href: BRAND.links.docs },
  ],
  // mobileLabel: short phone label so the header CTA fits its 1fr column and the wordmark stays centred.
  cta: { label: "Open cloud agent", mobileLabel: "Agent", href: BRAND.terminalHref },
  mobile: [
    { label: "Access", href: "#pricing" },
    { label: "Install", href: BRAND.installHref },
    { label: "Docs", href: BRAND.links.docs },
    { label: "Web demo", href: BRAND.terminalHref },
    { label: "Token", href: "#usage" },
    { label: "X", href: BRAND.links.x },
  ],
};

export const HERO = {
  lines: ["Your code. Your model.", "One orange terminal."],
  body: "Reads, edits and tests your project with your own model key. The web demo is free; holders run Orthex as a CLI, a desktop app or an MCP server.",
  inputLabel: "Ask the agent",
  /** Permission modes, as in the CLI (`--mode ask|auto-edit|full`). */
  permission: "ask",
  permissions: [
    { value: "ask", hint: "Asks before every edit and every command." },
    { value: "auto-edit", hint: "Edits without asking, except under .git/. Commands still ask." },
    { value: "full", hint: "Nothing asks. Orthex warns you when it starts." },
  ],
  /** Bring your own key: the providers Orthex supports. */
  model: "Anthropic",
  models: [
    { value: "Anthropic", hint: "Your Anthropic key, billed by Anthropic." },
    { value: "OpenAI", hint: "Your OpenAI key, billed by OpenAI." },
    { value: "Google", hint: "Your Google AI key, billed by Google." },
    { value: "OpenRouter", hint: "One key for many models, via OpenRouter." },
    { value: "Ollama", hint: "A local model. No key, no bill." },
  ],
  modelBadge: "your key",
};

export const PLACEHOLDERS = [
  "Fix the failing test in src/date.test.ts",
  "Explain how auth works in this repo",
  "Add input validation to the signup form",
  "Rename getUser to fetchUser everywhere",
  "Review my diff before I commit",
  "Write tests for utils/format.ts",
  "Move this file from CommonJS to ESM",
  "Find where this env variable is read",
  "Split this 300-line function into pieces",
  "Why does npm run build fail?",
  "Add a --dry-run flag to the CLI",
  "Summarize what the last commit changed",
  "Upgrade React and fix what breaks",
  "Turn these callbacks into async/await",
  "Find dead code in src/",
  "Add types to this JavaScript module",
  "Explain this regex in plain words",
  "Make the README match the real setup",
  "Port this Python script to TypeScript",
  "Find the slow query in the orders API",
  "Split this component into smaller ones",
  "Add error handling to the file uploader",
  "Write a migration that adds a status column",
  "Check this change for security issues",
];

/* ------------------------------------------------------------------ */
/* App demo                                                            */
/* ------------------------------------------------------------------ */

export const APP_TABS = ["Agent", "Permission", "Review", "MCP"] as const;
export type AppTab = (typeof APP_TABS)[number];

/* ------------------------------------------------------------------ */
/* Showcase                                                            */
/* ------------------------------------------------------------------ */

export type ShowcaseMock = "views" | "permission" | "chat" | "sessions" | "keys" | "mcp";

export interface ShowcaseSlide {
  title: string;
  body: string;
  mock: ShowcaseMock;
  link?: { label: string; href: string };
}

export const SHOWCASE_TITLE = "Seen in Orthex.";

export const SHOWCASE: ShowcaseSlide[] = [
  {
    title: "Three views, one screen",
    body: "READ only looks, CODE edits and runs commands, REVIEW reads your diff. Switch with /view and the session carries on.",
    mock: "views",
    link: { label: "Open web demo", href: BRAND.terminalHref },
  },
  {
    title: "Every edit asks first",
    body: "In ask mode Orthex shows the diff or the command and waits for Y or N. auto-edit and full ask less; you pick the mode.",
    mock: "permission",
  },
  {
    title: "Ask the orange terminal",
    body: "Plain questions about your code, answered from the files it read. Every file it opened and every command it ran is listed.",
    mock: "chat",
    link: { label: "Try a prompt", href: BRAND.terminalHref },
  },
  {
    title: "Sessions you come back to",
    body: "Every conversation is saved on your machine. Open one with /sessions and carry on where you stopped.",
    mock: "sessions",
  },
  {
    title: "Bring your own key",
    body: "Anthropic, OpenAI, Google, OpenRouter or a local Ollama model. Your key stays on your machine; Orthex never holds a wallet key.",
    mock: "keys",
  },
  {
    title: "Hand off over MCP",
    body: "Claude Code, Cursor or Claude Desktop can pass a task to orthex_task and get back the reply, the files changed and the commands run.",
    mock: "mcp",
  },
];

/* ------------------------------------------------------------------ */
/* Capabilities                                                        */
/* ------------------------------------------------------------------ */

export type DotIconName = "providers" | "sessions" | "views" | "permission" | "keys" | "holder";

export const CAPABILITIES_TITLE = ["What it does.", "All of it."];

export const CAPABILITIES: { icon: DotIconName; title: string; body: string }[] = [
  {
    icon: "providers",
    title: "Any model, your key",
    body: "Anthropic, OpenAI, Google, OpenRouter or a local Ollama model. Switch with /model; the bill goes to your own provider account.",
  },
  {
    icon: "sessions",
    title: "Sessions that stay",
    body: "Every conversation is saved under ~/.orthex on your machine. Open one with /sessions and pick up where you stopped.",
  },
  {
    icon: "views",
    title: "Reads before it writes",
    body: "READ can list, open and search files but never edit them. CODE edits and runs commands. REVIEW reads your git diff and comments on it.",
  },
  {
    icon: "permission",
    title: "Asks before it acts",
    body: "In ask mode every edit and command waits for your yes. auto-edit lets edits through; full asks nothing and warns you first.",
  },
  {
    icon: "keys",
    title: "Keys stay yours",
    body: "Your model key stays on your machine. Orthex never holds a wallet key and never signs a transaction; login is one gas-free signature.",
  },
  {
    icon: "holder",
    title: "Holder-only tools",
    body: "The CLI, the desktop app and the MCP server open for wallets holding $10 of $ORTHEX. One signature proves it: no gas, no deposit. The web demo stays free.",
  },
];

/* ------------------------------------------------------------------ */
/* Use cases                                                           */
/* ------------------------------------------------------------------ */

export interface CaseScene {
  /** labels of the source nodes (1 or 2) and the result node */
  from: string[];
  to: string;
  /** visual style of the source stack */
  kind: "stack" | "grid" | "list" | "chart";
}

export interface CaseCard {
  title: string;
  body: string;
  scene: CaseScene;
}

export const CASES_TITLE = "What people do with Orthex";

export const CASE_TABS: { label: string; cards: CaseCard[] }[] = [
  {
    label: "Everyday code",
    cards: [
      {
        title: "Fix a failing test without leaving the terminal",
        body: "Paste the error. Orthex reads the test and the code, proposes an edit, and asks before it runs the suite again.",
        scene: { from: ["Failing test"], to: "Fix", kind: "stack" },
      },
      {
        title: "Refactor the file nobody wants to touch",
        body: "Ask for smaller pieces. Every edit shows its diff first, so nothing changes until you say yes.",
        scene: { from: ["Big file"], to: "Pieces", kind: "grid" },
      },
      {
        title: "Learn a codebase in an afternoon",
        body: "In READ, Orthex can list, open and search files but never edit them. Ask how a feature works and see which files it read.",
        scene: { from: ["Repo", "Question"], to: "Answer", kind: "list" },
      },
      {
        title: "Run one prompt from a script",
        body: "orthex -p runs a single prompt, prints the result and exits with a code your script can check.",
        scene: { from: ["Prompt"], to: "Exit code", kind: "stack" },
      },
    ],
  },
  {
    label: "Reviews",
    cards: [
      {
        title: "Review your diff before you commit",
        body: "REVIEW reads your uncommitted changes and points at the lines worth a second look. It edits nothing.",
        scene: { from: ["Diff"], to: "Notes", kind: "list" },
      },
      {
        title: "Try two models on the same task",
        body: "Switch the provider with /model and ask again. Both keys and both bills stay with you.",
        scene: { from: ["Model A", "Model B"], to: "Your pick", kind: "chart" },
      },
      {
        title: "Write a migration and its tests together",
        body: "Ask for both. Orthex writes them, shows each diff, then asks before it runs anything against your database.",
        scene: { from: ["Schema"], to: "Migration", kind: "grid" },
      },
    ],
  },
  {
    label: "Other agents",
    cards: [
      {
        title: "Hand a task over from Claude Code",
        body: "Register orthex mcp once. Your host calls orthex_task and gets back the reply, the files changed and the commands run.",
        scene: { from: ["Your agent"], to: "orthex_task", kind: "grid" },
      },
      {
        title: "Watch the work in the Orthex window",
        body: "When Orthex is already open for that folder, the task runs there and you answer each permission yourself.",
        scene: { from: ["Host", "Orthex"], to: "One window", kind: "chart" },
      },
      {
        title: "Keep tasks from other agents on a short leash",
        body: "An MCP task never runs above auto-edit. Commands still ask, and an 'always' answer is not remembered.",
        scene: { from: ["MCP task"], to: "auto-edit", kind: "stack" },
      },
      {
        title: "Check what happened after a long wait",
        body: "orthex_status shows the login, the model, the mode and the last task's result, even after a slow permission answer.",
        scene: { from: ["Status"], to: "Last task", kind: "list" },
      },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Works-with marquee                                                  */
/* ------------------------------------------------------------------ */

/** Model providers (bring your own key), then MCP hosts whose setup is documented, then any other MCP host. */
export const WORKS_WITH_LABEL = "Model providers and MCP hosts Orthex works with";
export const WORKS_WITH = [
  "ANTHROPIC",
  "OPENAI",
  "GOOGLE",
  "OPENROUTER",
  "OLLAMA",
  "CLAUDE CODE",
  "CURSOR",
  "CLAUDE DESKTOP",
  "ANY MCP HOST",
];

/* ------------------------------------------------------------------ */
/* Example agent answers (replaces testimonials)                       */
/* ------------------------------------------------------------------ */

export const ANSWERS_LABEL = "Example agent answers";

export const AGENT_ANSWERS = [
  {
    quote:
      "“The test fails because isLeapYear treats 1900 as a leap year. The fix is one line in src/date.ts: check the 100 and 400 rules as well. I can make the edit, and you will see the diff and say yes or no before anything changes.”",
    asked: "Asked: why does the date test fail?",
  },
  {
    quote:
      "“Auth lives in two places: middleware.ts checks the session token on every request, and api/login.ts issues it. Nothing else reads the cookie.”",
    asked: "Asked: explain how auth works in this repo",
  },
];

/* ------------------------------------------------------------------ */
/* Access tiers (replaces pricing)                                     */
/* ------------------------------------------------------------------ */

export const ACCESS_TITLE = "Get started with Orthex";

export const ACCESS_TIERS: {
  name: string;
  body: string;
  price: string;
  unit: string;
  usage: string;
  cta: string;
  href: string;
  note?: string;
}[] = [
  {
    name: "Free web demo",
    body: "For trying the orange terminal in your browser first",
    price: "$0",
    unit: "/always",
    usage: "The CRT terminal with DEMO replies*",
    cta: "Open the web demo",
    href: BRAND.terminalHref,
  },
  {
    name: "Holder: CLI + desktop + MCP",
    body: "For running Orthex on your own projects, every way",
    price: "$10",
    unit: "/of $ORTHEX held",
    usage: "orthex, orthex -p, the desktop app and orthex mcp*",
    cta: "Install Orthex",
    href: BRAND.cliHref,
    note: "npm, MCP and a Windows installer",
  },
  {
    name: "Bring your own key",
    body: "For paying your model provider directly, at its prices",
    price: "$0",
    unit: "/to us",
    usage: "Anthropic, OpenAI, Google, OpenRouter, Ollama*",
    cta: "Read the docs",
    href: BRAND.links.docs,
  },
];

export const ACCESS_FOOTNOTE =
  "* DEMO tiers. Holding $ORTHEX is checked with one signature, never a transaction or an approval. The $10 is valued at the DEX price when you log in.";
export const ACCESS_BUTTON = "Compare tiers";

/* ------------------------------------------------------------------ */
/* Usage (your key, your bill)                                         */
/* ------------------------------------------------------------------ */

export const USAGE = {
  title: ["Your key, your bill.", "Nothing goes through us."],
  body: "Orthex calls your model provider straight from your machine. The site only checks your wallet at login; it never sees your prompts, your code or your key.",
  rows: [
    {
      label: "A one-file bug fix with a test run",
      price: "≈ 40K tokens",
      bar: 4,
      left: "DEMO estimate, varies by model",
      right: "Billed by your provider",
      star: true,
    },
    {
      label: "A review of a 400-line diff",
      price: "≈ 120K tokens",
      bar: 12,
      left: "DEMO estimate, read-only view",
      right: "Edits made: none",
      star: true,
    },
    {
      label: "A local model through Ollama",
      price: "Free",
      bar: null as number | null,
      left: "Runs on your own machine",
      right: "No key needed",
      star: false,
    },
  ],
  footnote: "* DEMO figures, not a quote — token use depends on the model, the project and the task.",
  button: "Learn more",
};

/* ------------------------------------------------------------------ */
/* CTA + footer                                                        */
/* ------------------------------------------------------------------ */

export const CTA = {
  lines: ["Still fixing it by hand?", "Ask once, then say yes."],
  button: "Open the web demo",
};

export const FOOTER = {
  columns: [
    [
      { label: "Web demo", href: BRAND.terminalHref },
      { label: "Install", href: BRAND.cliHref },
      { label: "Cookie Settings", href: null as string | null },
    ],
    [
      { label: "Access", href: "#pricing" },
      { label: "Docs", href: BRAND.links.docs },
      { label: "X", href: BRAND.links.x },
    ],
    [
      { label: "Terms of Use", href: "#terms" },
      { label: "Privacy", href: "#privacy" },
    ],
  ],
  demoNote:
    "Every figure, answer and session on this page is DEMO data. Orthex never holds wallet keys and never signs; your model key stays on your machine.",
  copyright: "© 2026 Orthex. All rights reserved.",
};

export const COOKIE = {
  text: "We only store this choice. No tracking.",
  policy: "Privacy Policy",
  decline: "Decline",
  accept: "Accept",
  storageKey: "orthex-cookie-consent",
  settingsEvent: "orthex:cookie-settings",
};
