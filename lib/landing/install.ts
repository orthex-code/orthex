// Copy for /install: how to install and run Orthex as a CLI, an MCP server and a desktop app.
// Facts come from packages/cli/README.md, packages/cli/server.json and the desktop release notes in NOTES.md.

export const RELEASES_URL = "https://github.com/orthex-code/orthex/releases/latest";
export const NPM_URL = "https://www.npmjs.com/package/orthex-code";

export const INSTALL = {
  title: ["Install Orthex.", "Three ways in."],
  body: "Run Orthex on your own projects as a CLI, from your MCP host, or as a desktop app. Every way uses your own model key.",
  jump: [
    { label: "CLI", href: "#cli" },
    { label: "MCP", href: "#mcp" },
    { label: "Desktop", href: "#desktop" },
  ],
  before: {
    title: "Before you start",
    items: [
      "Node.js 20.19 or newer, for the CLI and MCP.",
      "A key from Anthropic, OpenAI, Google or OpenRouter, or Ollama running locally (no key needed).",
      "A wallet holding $ORTHEX, checked once with a signature: no gas, no approval.",
    ],
    preview:
      "Early preview: the wallet login site is not live yet, so orthex login cannot unlock Orthex for now. Until then, start the CLI and MCP server with ORTHEX_DEV_GATE=1, as shown below.",
  },
};

/** `preview`: the same step with the dev gate, while the wallet login site is not live. */
export type InstallStep = { title: string; body?: string; code?: string; lang?: string; preview?: string };

export const PREVIEW_LABEL = "Early preview, with the dev gate:";

export const CLI = {
  id: "cli",
  title: "CLI",
  lead: "The orange terminal in your browser, started from your project folder.",
  steps: [
    { title: "Install", code: "npm install -g orthex-code", body: "The command is orthex." },
    {
      title: "Log in with your wallet",
      code: "orthex login",
      body: "Opens the login page; sign the message in your wallet. Early preview: skip this step for now.",
    },
    {
      title: "Start it in your project",
      code: "cd your-project\northex",
      body: "The first run asks for your model key; it stays on your machine. In PowerShell the preview line is $env:ORTHEX_DEV_GATE=1; orthex",
      preview: "ORTHEX_DEV_GATE=1 orthex",
    },
    {
      title: "Or set the key beforehand",
      code: "orthex config set-key anthropic",
      body: "Reads the key from stdin. ANTHROPIC_API_KEY, OPENAI_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY and OPENROUTER_API_KEY work too.",
    },
    {
      title: "One prompt, no UI",
      code: 'orthex -p "fix the failing test"',
      body: "Prints the result and exits. Add --mode ask|auto-edit|full or --provider <p> --model <id> for one run.",
    },
  ] as InstallStep[],
};

export const MCP = {
  id: "mcp",
  title: "MCP",
  lead: "Let Claude Code, Cursor or Claude Desktop hand tasks to Orthex. Tools: orthex_task and orthex_status.",
  steps: [
    {
      title: "Claude Code",
      code: "claude mcp add orthex -- npx -y orthex-code mcp",
      preview: "claude mcp add -e ORTHEX_DEV_GATE=1 orthex -- npx -y orthex-code mcp",
    },
    {
      title: "Cursor or Claude Desktop",
      lang: "json",
      code: '{\n  "mcpServers": {\n    "orthex": {\n      "command": "npx",\n      "args": ["-y", "orthex-code", "mcp"],\n      "env": { "ORTHEX_DEV_GATE": "1" }\n    }\n  }\n}',
      body: "Add it to ~/.cursor/mcp.json, or to claude_desktop_config.json from Claude Desktop's Settings, Developer, Edit Config. Drop the env line once the login site is live and you have run orthex login.",
    },
    {
      title: "What an MCP task may do",
      body: "An MCP task never runs above auto-edit: it can edit files, and every command still asks you first. Keys come from the env block or orthex config set-key.",
    },
  ] as InstallStep[],
};

export const DESKTOP = {
  id: "desktop",
  title: "Desktop",
  lead: "The same terminal in its own window, for Windows. It updates itself.",
  steps: [
    {
      title: "Download the installer",
      body: "Get Orthex-Setup-<version>.exe from the latest release on GitHub and run it. It installs for your user only.",
    },
    {
      title: "If Windows SmartScreen warns",
      body: "The installer is not code-signed yet. Choose More info, then Run anyway.",
    },
    {
      title: "Open a project and add your key",
      body: "Pick a folder, then paste your model key when Orthex asks. The app keeps it encrypted with Windows' own key storage.",
    },
    {
      title: "Log in",
      body: "Type /login in the command line and sign with your wallet; a login lasts 24 hours. Early preview: this works once the login site is live.",
    },
  ] as InstallStep[],
  download: "Download for Windows",
  npm: "orthex-code on npm",
};

export const INSTALL_FOOTER = {
  back: "Back to Orthex",
  demo: "Open cloud agent",
};
