# Orthex

Orthex is a bring-your-own-key AI coding agent with an orange CRT terminal UI. It reads, edits and tests your
project with your own model key (Anthropic, OpenAI, Google, OpenRouter or a local Ollama model). Run it as a CLI,
as an MCP server for Claude Code, Cursor or Claude Desktop, or as a Windows desktop app. Access is for $ORTHEX
holders, checked with one wallet signature (no gas, no approval).

Website: **https://orthex.xyz** (install guide at [orthex.xyz/install](https://orthex.xyz/install), docs at
[orthex.xyz/docs](https://orthex.xyz/docs)).

> **Before the token launch.** The login site is live, but $ORTHEX is not launched yet, so `orthex login` only
> unlocks allowlisted wallets for now. Until the launch, start the CLI and the MCP server with `ORTHEX_DEV_GATE=1`,
> as shown below.

## Install

Requires Node.js 20.19 or newer for the CLI and MCP.

### CLI

```bash
npm install -g orthex-code
```

```bash
cd your-project
orthex
```

Early preview: `ORTHEX_DEV_GATE=1 orthex` (PowerShell: `$env:ORTHEX_DEV_GATE=1; orthex`). The first run asks for your
model key, or set it beforehand with `orthex config set-key anthropic` (reads stdin) or `ANTHROPIC_API_KEY`,
`OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY`. Keys stay on your machine.

`orthex -p "fix the failing test"` runs one prompt and prints the result. More in
[packages/cli/README.md](packages/cli/README.md).

### MCP (Claude Code, Cursor, Claude Desktop)

```bash
claude mcp add -e ORTHEX_DEV_GATE=1 orthex -- npx -y orthex-code mcp
```

Cursor (`~/.cursor/mcp.json`) or Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "orthex": {
      "command": "npx",
      "args": ["-y", "orthex-code", "mcp"],
      "env": { "ORTHEX_DEV_GATE": "1" }
    }
  }
}
```

Tools: `orthex_task` and `orthex_status`. An MCP task never runs above `auto-edit`: commands always ask first.
Drop `ORTHEX_DEV_GATE` once the login site is live and you have run `orthex login`.

### Desktop (Windows)

Download `Orthex-Setup-<version>.exe` from the
[latest release](https://github.com/orthex-code/orthex/releases/latest) and run it. The installer is not code-signed
yet, so Windows SmartScreen may warn: choose **More info**, then **Run anyway**. The app updates itself from GitHub
Releases. Pick a folder, paste your model key (stored encrypted with Windows' own key storage), and log in with
`/login` once the login site is live.

## Development

This repo holds the website (Next.js, repo root), the packages `core`, `cli`, `ui` and `gate`, and the desktop app
in `apps/desktop`.

```bash
npm install
npm run dev
npm test
```

Working notes: [NOTES.md](NOTES.md). Design specs and plans: `docs/design/`. Live web demo sandboxes:
[infra/sandbox/README.md](infra/sandbox/README.md).

