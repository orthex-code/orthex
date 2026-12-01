# Live agent in the browser (design)

Date: 2026-11-21. Status: approved by the owner ("Yes, build it") and built (plan docs/design/plans/2026-11-21-browser-live-agent.md). Replaces the E2B sandbox as the way holders go live on
`/terminal` (owner picked "In-browser, no shell" over E2B: no extra account, no per-session cost).

## Intent

Holders press GO LIVE on `orthex.codes/terminal` and use the real Orthex agent without installing anything and
without the owner paying for compute. The model is the holder's own key (OpenRouter, Anthropic, OpenAI or Google);
the agent works on files held in the browser tab.

## Approaches considered

| | What runs the tools | Shell | Cost to the owner |
|---|---|---|---|
| E2B sandbox (built, now off) | a cloud microVM per holder | yes | free credit, then about $0.04 per session |
| **In the browser (picked)** | the tab: files in memory | no | none |
| Docker on our own VPS | a container per holder | yes | a second VPS and the isolation work |

## Goals

- Same CRT terminal, same agent loop, same permission prompts and diffs as the CLI.
- The model key goes from the tab straight to the provider. The site never receives it.
- Holder-only: the wallet login runs first, as today.

## Non-goals

- Running commands (`npm test`, `git clone`): the agent says it cannot here and points to the CLI or desktop app.
- Ollama (a local server the https site cannot reach), saved sessions across reloads, teams.

## Anti-goals

- The key or the holder's code reaching the Orthex server.
- Two agent loops that drift apart: the browser uses the core's loop, not a copy.

## Design

- **Core split:** `runTurn` moves into a module with no Node imports that takes its tools and its path rule as
  arguments. The CLI keeps the Node tools; the browser passes memory tools. One loop, one set of events.
- **Browser tools:** `list_files`, `read_file`, `search`, `edit_file`, `write_file`, `git_diff` (diff against the
  files as loaded) over an in-memory file map. No `run_command`; the system prompt says so.
- **Files:** the sample project (the `isLeapYear` bug) is loaded by default. "Open folder" loads the holder's own
  text files (skips `node_modules`, `.git`, binaries; about 2 MB cap). "Download changes" saves a `.patch` of every
  edit. Nothing is uploaded.
- **Model:** the AI SDK providers from the browser: Anthropic (with its browser-access header), OpenAI, Google,
  and OpenRouter. The key lives in tab memory only and is gone on reload.
- **Gate:** GO LIVE keeps the wallet sign-in; the tab checks the 24 h pass with the public key bundled in the
  site, like the CLI. As with the CLI, someone who patches their copy can skip it; the gate protects the product,
  and nothing on our side costs money per use.
- **UI:** a new `BrowserClient` (an `AgentClient`, like `WsClient`) behind the same engine. The bar reads
  `LIVE · IN YOUR BROWSER` with Open folder, Download changes and End.
- **E2B:** the broker and drivers stay in the repo, switched off; the copy that promises cloud sandboxes changes to
  "live in your browser".

## Left to the builder

Exact size caps, which text files count, and the wording of the no-shell reply.
