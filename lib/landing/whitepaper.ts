// Copy for /docs: the Orthex whitepaper. Facts come from docs/design/specs/2026-11-20-orthex-design.md,
// docs/design/specs/2026-11-21-live-web-demo-design.md and NOTES.md. Values not set yet stay as the
// placeholders in BRAND (contract, minimum hold).
import { BRAND } from "./content";

export type PaperBlock =
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[] }
  /** mono: the first column holds code names (tools). */
  | { kind: "table"; head: string[]; rows: string[][]; mono?: boolean }
  | { kind: "note"; text: string };

export type PaperSection = { id: string; title: string; blocks: PaperBlock[] };

export const PAPER = {
  eyebrow: "Whitepaper · v0.1 draft · November 2026",
  title: ["Orthex.", "Your code, your model."],
  abstract:
    "Orthex is an AI coding agent that runs on your machine, talks to the model provider you choose with your own API key, and shows every step in an orange CRT terminal. It ships as a CLI, a desktop app and an MCP server. $ORTHEX is the access key: holders unlock Orthex with one wallet signature. Orthex never receives your code, your prompts or your model key, and never holds or moves your tokens.",
  toc: "Contents",
};

export const PAPER_SECTIONS: PaperSection[] = [
  {
    id: "why",
    title: "Why Orthex",
    blocks: [
      {
        kind: "p",
        text: "Most coding agents tie you to one vendor: their model, their subscription, their servers in the middle of your code. Orthex takes the opposite position. You pick the model, you pay the provider directly at its own prices, and the agent runs where your code already is.",
      },
      {
        kind: "p",
        text: "The second idea is the screen. The Orthex terminal is a CRT-style interface with a warm terracotta glow, where every file read, edit and command is drawn as it happens and every risky step waits for your yes.",
      },
    ],
  },
  {
    id: "product",
    title: "What ships",
    blocks: [
      {
        kind: "table",
        head: ["Surface", "What it is", "Status"],
        rows: [
          ["CLI", "orthex starts the agent in a folder and opens the terminal in your browser; orthex -p runs one prompt as plain text for scripts.", "On npm as orthex-code"],
          ["Desktop", "The same agent and terminal in its own window. Updates itself from GitHub Releases.", "Windows installer"],
          ["MCP server", "Claude Code, Cursor or Claude Desktop hand a task to orthex_task and get back the reply, the files changed and the commands run.", "In orthex-code"],
          ["Web", "The terminal in the browser: labelled DEMO replies for everyone, and for holders the real agent running in the tab on a sample project or a folder they open, with their own key. It reads and edits files; it cannot run commands.", "Live"],
        ],
      },
      { kind: "p", text: "All of them share one agent core, so a task behaves the same whichever way you start it." },
    ],
  },
  {
    id: "agent",
    title: "How the agent works",
    blocks: [
      {
        kind: "p",
        text: "Orthex runs a streaming tool-use loop: the model answers, asks for tools, gets the results, and repeats until it is done or reaches a step limit (50 by default). Every event goes to one stream that the terminal, the plain-text printer and MCP all read.",
      },
      {
        kind: "table",
        mono: true,
        head: ["Tool", "Does", "Asks first by default"],
        rows: [
          ["list_files", "Lists files by pattern", "No"],
          ["read_file", "Reads a file or a line range", "No"],
          ["search", "Searches text across the project", "No"],
          ["git_diff", "Shows what changed in the project's git working tree", "No"],
          ["edit_file", "Replaces an exact piece of a file, shown as a diff", "Yes"],
          ["write_file", "Creates or overwrites a file", "Yes"],
          ["run_command", "Runs a shell command in the project, with a timeout", "Yes"],
        ],
      },
      {
        kind: "list",
        items: [
          "Workspace: the folder Orthex starts in. File paths that leave it are refused, symlinks included.",
          "ask (default): every edit and every command needs your yes. auto-edit: edits run, commands still ask. full: nothing asks, with a warning at start.",
          "A permission prompt shows the exact diff or command, with Yes, No or Always for this session.",
          "Only you can choose full, from the config, the terminal or a CLI flag. Never the model, never an MCP caller.",
          "Sessions are saved locally and can be resumed. A ORTHEX.md file in the project adds your own instructions.",
        ],
      },
    ],
  },
  {
    id: "keys",
    title: "Bring your own key",
    blocks: [
      {
        kind: "p",
        text: "Orthex works with Anthropic, OpenAI, Google Gemini, OpenRouter, and Ollama or any OpenAI-compatible endpoint. You choose the provider and model; there is no Orthex model and no Orthex bill.",
      },
      {
        kind: "table",
        head: ["Data", "Where it goes", "Never goes to"],
        rows: [
          ["Your code and prompts", "Your machine and the model provider you chose", "Orthex's servers"],
          ["Your model key", "Your machine (env, a user-only config file, or the desktop app's encrypted store) and your provider", "Orthex's servers"],
          ["Your wallet address and one signature", "The Orthex login server, once per login", "Anywhere else"],
          ["Your private wallet key", "Nowhere: your wallet signs, Orthex only reads the signature", "Orthex, ever"],
        ],
      },
      {
        kind: "note",
        text: "Going live on the web runs the agent inside your browser tab, not on a server: the tab calls your provider with your key, the files stay in the tab's memory (an opened folder is read, never uploaded), and closing the tab forgets both. The website never sees the key or the code.",
      },
    ],
  },
  {
    id: "access",
    title: "Holder access",
    blocks: [
      {
        kind: "p",
        text: `The CLI, the desktop app, the MCP server and the live agent on the web open for wallets holding at least ${BRAND.minHold}. The web demo stays free.`,
      },
      {
        kind: "list",
        items: [
          "orthex login (or /login in the terminal) shows a short code and opens the login page.",
          "You connect your wallet and sign a Sign-In with Ethereum message (EIP-4361). It costs no gas and approves nothing.",
          "The server checks the code, the signature and your $ORTHEX balance on Robinhood Chain against the minimum.",
          "If it passes, the server issues a signed pass (ES256 JWT) valid for 24 hours. Your copy of Orthex checks that signature with a public key built into it before every turn.",
          "The balance is checked again at every new login. The live agent on the web checks the 24-hour pass before every turn.",
        ],
      },
      {
        kind: "note",
        text: "An honest limit: the agent and the model run on your machine, so someone who patches their local copy can skip the check. The gate protects access to the product and its terminal, not a model. We chose that over sending your code through our servers.",
      },
    ],
  },
  {
    id: "token",
    title: "The $ORTHEX token",
    blocks: [
      {
        kind: "p",
        text: "$ORTHEX is a token on Robinhood Chain. Its one job in the product is access: holding at least $10 worth of it unlocks Orthex. Contract: {{contract}}.",
      },
      {
        kind: "list",
        items: [
          "Holding is checked with a signature, never a transaction, a deposit or an approval.",
          "Orthex never holds, locks, stakes or moves your tokens, and never asks for your private key.",
          "The $10 is valued at the DEX price at the moment you log in (DexScreener, with GeckoTerminal as a fallback). A thin market can move that price, so the minimum is a convenience, not a guarantee.",
          "The minimum, the chain and the contract address are server settings; the address is set from the site's admin page. They can change without a new release, because the pass carries the result, not the rule.",
        ],
      },
      {
        kind: "note",
        text: "Before launch the contract address reads 'Soon'. It appears here, in the hero and in the site footer as soon as it is set in /admin, and so does the project's X account.",
      },
    ],
  },
  {
    id: "security",
    title: "Security and privacy",
    blocks: [
      {
        kind: "list",
        items: [
          "Non-custodial: no Orthex server or model ever holds a wallet key, signs or sends a transaction.",
          "The local terminal server listens on 127.0.0.1 only, behind a random per-launch token and a strict Host and Origin check, so other websites cannot drive the agent.",
          "MCP callers are capped at auto-edit: they can never switch on full, and commands still ask you.",
          "Shell commands are not sandboxed by the operating system on your machine. That is why commands ask by default, and why full is a choice only you can make.",
          "The live agent on the web has no shell at all: it can read and edit the files in the tab, and nothing else. Changes leave the tab only when you download them as a patch.",
          "The desktop installer is not code-signed yet, so Windows may warn on first run. Updates are checked against the release's SHA-512 hash.",
        ],
      },
    ],
  },
  {
    id: "roadmap",
    title: "Status and next steps",
    blocks: [
      {
        kind: "table",
        head: ["Area", "Today", "Next"],
        rows: [
          ["Login", "Early preview: the login site is not live; the dev gate is documented", "Login site live, then the dev gate leaves the docs"],
          ["Web", "Free demo for everyone; live agent in the browser for holders (no commands)", "Commands on the web would need a cloud sandbox; not planned yet"],
          ["Desktop", "Windows, unsigned", "Code signing; other platforms are not planned yet"],
          ["Token", "Minimum: $10 of $ORTHEX; contract coming soon", "Contract address published at launch, on Robinhood Chain mainnet"],
        ],
      },
      {
        kind: "p",
        text: "Plans change. Nothing in this section is a promise or a commitment to a date.",
      },
    ],
  },
];
