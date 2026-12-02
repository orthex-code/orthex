# orthex-code

Orthex is a bring-your-own-key AI coding agent with a CRT terminal UI. It runs in your project folder, talks to the model provider you pick with your own API key, and can also run as an MCP server.

> **Before the token launch.** The login site [orthex.xyz](https://orthex.xyz) is live, but $ORTHEX is not launched yet, so `orthex login` only unlocks allowlisted wallets for now. Until then, use the dev gate (below).

## Install

```bash
npm install -g orthex-code
```

Requires Node.js 20.19 or newer. The command is `orthex`.

## Try it (dev gate)

```bash
ORTHEX_DEV_GATE=1 orthex
```

PowerShell:

```powershell
$env:ORTHEX_DEV_GATE=1; orthex
```

## Usage

```
orthex                          start in this folder, open the UI in the browser
orthex -p "your prompt"         run one prompt, print the result, then exit
orthex config show
orthex config set provider|model|mode <value>
orthex config set-key <provider>    (reads the key from stdin)
orthex login [--no-open]        sign in with a wallet
orthex logout
orthex mcp                      run as an MCP server
```

Flags for one run: `--mode ask|auto-edit|full`, `--provider <p> --model <id>`, `--port <n>`, `--no-open`.

Providers: anthropic, openai, google, openrouter, ollama. Keys come from `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY`, or `orthex config set-key`. Keys stay on your machine.

In `full` mode nothing asks before editing files or running commands. Use it only in folders you trust.

## Use from Claude Code, Cursor or Claude Desktop (MCP)

`orthex mcp` runs an MCP server on stdio with two tools: `orthex_task` (hand Orthex a task, get back its reply, changed files and commands) and `orthex_status`.

```bash
claude mcp add orthex -- npx -y orthex-code mcp
# early preview, with the dev gate:
claude mcp add -e ORTHEX_DEV_GATE=1 orthex -- npx -y orthex-code mcp
```

JSON config (Cursor, Claude Desktop):

```json
{ "mcpServers": { "orthex": { "command": "npx", "args": ["-y", "orthex-code", "mcp"], "env": { "ORTHEX_DEV_GATE": "1" } } } }
```

