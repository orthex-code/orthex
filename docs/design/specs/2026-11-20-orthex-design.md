# Orthex ($ORTHEX): AI coding agent with a CRT terminal UI — design

Date: 2026-11-20 · Status: ready for owner approval (builder check done)

## 1. Intent and why

The product changes direction. It is no longer a DEX scanner (Fresco / $FRSC). It becomes **Orthex**: an AI coding agent, used by **$ORTHEX token holders only**.

- **Selling point:** the UI. Orthex runs in the orange CRT terminal already built in this repo (`/terminal`, engine in `lib/terminal/`).
- **The owner provides no model.** Users bring their own API key (BYOK).
- **Name:** chosen after analysing the UI. Orthex tubes are vintage displays whose digits glow orange, the same glow as the UI.

How users reach Orthex:

1. **CLI (npm).** `orthex` starts the agent locally and opens the CRT UI. `orthex -p "..."` is a plain-text, one-shot mode for scripts.
2. **Desktop app.** `Orthex.exe` is a window around the same agent and UI.
3. **MCP server.** Claude Code, Cursor and others can delegate a task with `orthex_task`. Orthex opens its CRT window, runs the task live with the user's key, and returns the result to the caller.

Holders get access by signing in with their wallet (SIWE). The server checks their $ORTHEX balance.

## 2. Goals, non-goals, anti-goals

**Goals**
- A working coding agent: read and search the project, edit files, run shell commands, and show every step in the CRT UI, with permission prompts.
- BYOK across the main providers (Anthropic, OpenAI, Google Gemini, OpenRouter, and Ollama or any OpenAI-compatible endpoint).
- One agent core shared by the CLI, the .exe and MCP.
- Holder-only access with a 24 h session.

**Non-goals (for now)**
- No hosted model, no billing, no cloud sync, no team accounts.
- No TUI (rejected: the CRT UI is the product).
- No macOS or Linux desktop builds in the first release. The CLI works on all three; the .exe is Windows-first.

**Anti-goals** (the release fails if any of these happen, even if everything works)
- Our server ever receives a user's code, prompts or API key.
- The agent writes or runs anything outside the project folder without explicit consent.
- The product reads as Ardor's: no Ardor name, logo, copy or code (see §7, risk 1).

## 3. Constraints

- **Disclaimers stay**, including inside the UI: not financial advice; $ORTHEX carries no promise of value; not affiliated with Robinhood Markets, Inc.
- **Colours:** up/positive is blue, down/negative is orange-red, never green/red. Diff colours count too: added lines blue, removed lines `#FF8466`.
- **Default palette** is orange.
- **Chain:** the token is on Robinhood Chain (chain ID 4663; testnet 46630).
- **The holder gate can be bypassed** by anyone who patches the local program, because the model and the agent both run on the user's machine. The owner accepted this: the gate protects access to the product and its UI, not the model.
- **npm names:** the bare name `orthex` is taken. The package publishes as `orthex-code` (free on 2026-11-20) with the binary named `orthex`, so it is used as `npm i -g orthex-code` then `orthex`, or `npx orthex-code`. *(Builder's call; switch to a scoped `@orthex/cli` if that org can be registered.)*
- **Not yet checked:** the $ORTHEX ticker, domain and X handle.

## 4. Approaches considered

1. **Own Node core + Electron** (chosen by the owner). One TypeScript core holds the agent loop, provider adapters, tools, a local server for the UI, and the MCP entry. Electron wraps the same core and UI for the .exe.
   - Pros: full control over how agent work appears on the CRT screen; reuses the existing TypeScript engine.
   - Cons: a large .exe (about 100 MB), and we write and maintain the agent loop.
2. **Own Node core + Tauri.** The .exe is much smaller, but it needs a Rust toolchain and a bundled Node sidecar. More work on Windows for a gain in file size only.
3. **Build on an open-source agent** (for example opencode's server mode). Fastest, but Orthex becomes a skin over someone else's project. Their API changes can break Orthex, and the agent's behaviour is hard to make distinctive.

## 5. Design

### 5.1 Repository layout (builder's call, proposed)

npm workspaces inside this repo:

- `app/` (existing Next.js app): the public website. It holds the landing page, `/login` (SIWE device login) and the holder-check API. The web `/terminal` route becomes a demo of the UI with no agent.
- `packages/ui`: the CRT engine, moved from `lib/terminal/`, with screens for agent sessions. It builds to static assets the core can serve.
- `packages/core`: agent loop, providers, tools, permissions, session store, local server, gate verification.
- `packages/cli`: the `orthex` binary, published as `orthex-code`. Commands: default (start and open the UI), `-p`, `login`, `logout`, `config`, `mcp`.
- `apps/desktop`: Electron shell (sub-project 4).

### 5.2 Agent core (sub-project 1)

- **Agent loop:** streaming tool-use loop. Model call → tool calls → results → repeat until the model stops or a step limit is hit (default 50, configurable). Every event (text delta, tool start/end, permission request, error, done) is emitted on an event bus that the UI, the `-p` printer and MCP all consume.
- **Providers** use the Vercel AI SDK (`ai` plus `@ai-sdk/anthropic`, `/openai`, `/google`, OpenRouter, and an OpenAI-compatible adapter for Ollama). The user picks provider and model in config or the UI; a model can be any string the provider accepts. *(Builder's call on the SDK; reason: one tool-calling interface across providers.)*
- **Tools:**

  | Tool | Purpose | Asks permission by default |
  |---|---|---|
  | `list_files` | glob | no |
  | `read_file` | read, with line range | no |
  | `search` | ripgrep-style text search; a bundled rg or a JS fallback | no |
  | `edit_file` | exact string replace | yes |
  | `write_file` | create/overwrite | yes |
  | `run_command` | shell, with timeout, cwd = workspace | yes |

- **Workspace:** the directory Orthex was started in. Paths are resolved and refused if they leave the workspace, symlinks included.
- **Permission modes:**
  - `ask` (default): every edit or command needs a yes from the user.
  - `auto-edit`: edits run without asking; commands still ask.
  - `full`: nothing asks; it warns on start.

  A permission request shows the full command, or the diff of an edit, in a CRT dialog with Yes / No / Always for this session.
- **Consent** *(decided after the builder check)*: a yes to the exact command or diff shown is the explicit consent the anti-goal asks for. The path guard covers file tools only. Shell commands are not OS-sandboxed (a Windows sandbox is out of scope), which is why commands always ask unless the user picked `full`. Only the user can set `full` (config, UI, CLI flag), never an MCP caller or the model.
- **"Mode" vs "view"** *(decided after the builder check)*: "mode" always means the permission mode above (`/mode`). The UI's three screens are **views** (`/view`, keys 1–3); see §5.3.
- **API keys:**
  - Read first from the usual environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, and so on).
  - Otherwise from `~/.orthex/config.json`, created with user-only permissions. On the desktop app, keys stored by the app are encrypted with Electron `safeStorage`.
  - Keys never leave the machine except in calls to the chosen provider.
- **Sessions:** saved as JSONL in `~/.orthex/sessions/` so they can be listed and resumed. A short project instruction file, `ORTHEX.md`, is read into the system prompt if the workspace has one.
- **Local server:**
  - HTTP + WebSocket on `127.0.0.1` with a random port and a random per-launch token in the URL that the CLI opens.
  - Every request must carry the token and a `Host` of `127.0.0.1:<port>` or `localhost:<port>`. This blocks other websites and DNS-rebinding from driving the agent.
  - It serves the UI's static build.
- **`orthex -p "<prompt>"`:** runs one task without the UI and prints the steps and the final answer as plain text. Permission questions are asked on stdin (and refused if stdin is not a terminal, unless the user passed `--mode auto-edit` or `--mode full`). Exit code 0 means done; anything else means error or refused.

### 5.3 CRT UI for the agent (sub-project 1)

The engine stays as it is: character grid, shaders, palettes, sounds, Tab focus, dialogs, command line. The content changes from the Fresco scanner to Orthex:

- **Home screen:**
  - **Orthex brand mark:** a single orthex-tube digit or "N" glyph in the pixel style.
  - **Status:** project folder, provider/model and key status (set / missing), holder status, permission mode.
  - **Views**, keys 1–3:
    - READ: read-only tools.
    - CODE: all tools.
    - REVIEW: reads the git diff and comments.
- **Session view:** a scrolling transcript.
  - `YOU >` lines.
  - Streamed agent text.
  - One line per tool step (`▶ run_command npm test`, `✎ edit src/a.ts (+12 −1)`), with result status.
  - Diffs shown in blue/`#FF8466`.
- **Dialogs:**
  - permission
  - model/key setup: first run, when no key is found
  - session list (resume)
  - help
  - legal/disclaimer
- **Command line:**
  - free text goes to the agent;
  - `/help`, `/clear`, `/model`, `/mode`, `/view`, `/sessions`, `/login`, `/quit`;
  - Esc interrupts a running turn.
- **The 3D field stays as decoration.** It reacts to agent state (idle, thinking, running a tool). *(Builder's call how.)*
- The web `/terminal` route uses the same package in demo mode, with canned responses labelled DEMO.

### 5.4 Holder gate and login (sub-project 2)

- **Login flow:**
  - `orthex login` (or Login in the UI) starts a device flow: the website returns a short code, and the CLI opens `https://<site>/login?code=XXXX`.
  - The user connects their wallet and signs SIWE (EIP-4361, no gas).
  - The server checks the code, the signature and the $ORTHEX `balanceOf` on Robinhood Chain against the minimum. The minimum is `[MIN $ORTHEX]` and the owner sets it.
  - If the balance is enough, the server issues a JWT signed with ES256: wallet, `exp` = 24 h, minimum at issue time.
  - The CLI polls the server and stores the JWT in `~/.orthex/auth.json`.
- **The core verifies** the JWT signature with a public key bundled in the package and checks expiry before starting any agent turn. Not logged in, or expired, means the UI shows a login dialog and the agent stays locked. The balance is re-checked at each new login (24 h).
- **The server only sees:** wallet address, signature and code. Never prompts, code or keys.
- **Rate limits:** code issuing and polling are limited per IP.
- **During sub-project 1** the gate interface exists with a `ORTHEX_DEV_GATE=1` bypass for development, clearly labelled.
- **Where it runs** *(owner, 2026-11-20)*: this repo is deployed as the new Orthex site on a new domain. The SIWE nonce/verify code is ported from `COIN/newbrand`. The live Fresco site is not changed by this work; retiring it is a separate owner decision.
- **Token for testing** *(owner, 2026-11-20)*: $ORTHEX does not exist yet. A test ERC-20 is deployed on Robinhood Chain testnet (46630). Chain ID, token address and minimum are **server settings**, not values built into the CLI. Switching to the real $ORTHEX at launch needs no new CLI release; the JWT carries the result, not the rule.
- **Storage** *(builder's call)*: device codes and rate limits may live in memory, as long as the site runs as one process on one VPS.

### 5.5 MCP server (sub-project 3)

- **Running instances** *(decided after the builder check)*: every running core writes `~/.orthex/instances/<pid>-<port>.json` (cwd, port, token, start time, desktop yes/no) and removes it on exit; entries whose pid is dead are ignored. The CLI, MCP and desktop app use this registry to attach to a running core instead of starting a second one.
- **"The CRT window"** means the desktop app's window when the desktop app is installed or running, otherwise one browser tab on the local server. A running instance for the same `cwd` is reused, so calls don't open a new tab each time.
- **`orthex mcp`** runs a stdio MCP server that needs a valid holder JWT. MCP sessions use the user's configured permission mode, capped at `auto-edit`: an MCP caller can never get `full`. Tools:
  - `orthex_task(prompt, cwd?)`: starts or attaches to the local core for `cwd` (default: the host's working directory), opens the CRT window on that session, runs the task with the user's own key, and returns the final answer plus a list of changed files and commands run. It sends MCP progress notifications while it runs.
  - `orthex_status()`: login state, model, running sessions.
- **Permission requests** still appear in the CRT window. If no one answers, the tool returns "waiting for permission in Orthex" rather than auto-approving.

### 5.6 Desktop app and landing (sub-project 4)

- **Desktop app:**
  - Electron app that starts the core in its main process and shows the UI in a window, with no browser tab.
  - Built with electron-builder into an NSIS installer for Windows.
  - First builds are unsigned, so Windows SmartScreen will warn until a code-signing certificate is bought (owner decision, it costs money).
  - It can register as the MCP target, so `orthex_task` opens the desktop window when the app is installed.
- **Landing:**
  - Rebrand Fresco → Orthex and rewrite the copy for a coding agent.
  - Tiers become: free web demo / holder: CLI + desktop + MCP.
  - Keep the structure and motion.
  - Update `CLAUDE.md` and the `NOTES.md` equivalent for the new direction.

## 6. Order and success criteria

1. **Core + CLI + local UI.** On a Windows machine, `orthex` in a project folder opens the CRT UI. With an Anthropic or OpenAI key, it can:
   - read the project,
   - make an edit after a yes,
   - run `npm test` after a yes,
   - show every step,
   - resume the session later.

   `orthex -p` does the same in plain text. Unit tests cover tools, path guard, permissions, the event bus and provider adapters (mocked).
2. **Holder gate.** A wallet with at least the minimum can log in from the CLI; one below the minimum is refused; an expired JWT locks the agent.
3. **MCP.** From Claude Code, `orthex_task` opens the CRT window, finishes a small edit and returns the summary.
4. **Desktop + landing.** The installer installs and runs on a clean Windows 10/11, and the landing describes Orthex.

Each sub-project gets its own implementation plan.

## 7. Risks and open items for the owner

1. **The CRT engine is ported from Ardor's code.** `lib/terminal/` (shaders in particular, "ported verbatim from the original bundle") was cloned from ardor.cloud/retro-computer. That was fine as a reference build. Shipping it as the core of a paid or token-gated product copies Ardor's proprietary code. Before release, the engine and shaders must be rewritten originally (same idea, own code and look), or Ardor's written permission obtained. The VT323 font is OFL and is fine to ship. **Owner decision (2026-11-20):** keep the ported renderer and shaders for now. They are **not** touched in sub-projects 1–3, and the agent screens are built on the existing engine as it is. Replacing them (own code, or Ardor's written permission) is a separate step, done only when the owner calls it and **before any public release**. Until then no npm publish, installer or public web demo ships with the ported engine; private and local builds are fine. To keep that later step cheap, the agent screens talk to the engine only through a narrow interface (draw text/box/bar at a cell, dialogs, focus, palette, events), so only the renderer, shaders, intro and 3D field behind it would change. **Owner decision (2026-11-21):** the release blocker is lifted. npm publish, the installer and a public web demo are no longer blocked by this item.
2. **Gate bypass** is accepted (see §3).
3. **To fill in:** `[MIN $ORTHEX]`, ticker/domain/X checks, contract address.
4. **Code-signing certificate** for the .exe (cost).

## 8. Left to the builder

Within the decisions above, the builder chooses:
- exact package boundaries
- the agent system prompt
- the step and timeout defaults
- the 3D field's agent-state reactions
- mode names
- how sessions are stored
- test tooling (vitest, plus Playwright for the UI)

## 8. Part 2 design (holder gate + login), 2026-11-20

Owner decisions:
- No real token is deployed for testing. Every automated test uses a fake chain: an injected balance reader. A live chain check waits until $ORTHEX (or a test token) exists. Note: the Robinhood RPC was unreachable from the owner's machine via ISP DNS, so live checks may need the VPS or 1.1.1.1.

Decisions by Claude (correctable):

**Where it lives.** Server logic goes in a new workspace package `packages/gate` (`@orthex/gate`), ported from `COIN/newbrand/src/server/{siwe,gate,holder,ratelimit,client-ip}.ts`. Thin Next route handlers in `app/api/device/*` call it. The `/login` page lives in `app/login`.

**Device flow.**
1. `POST /api/device/start` returns:
   - `code`: 8 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, shown as `XXXX-XXXX`.
   - `pollToken`: a 32-byte hex secret that only the CLI holds.
   - `url`: `<site>/login?code=…`.
   - `expiresIn`: 600 s.
   - `interval`: 3 s.
2. `GET /api/device/nonce?code=` returns a fresh nonce bound to that code. Single use, valid 5 min.
3. `POST /api/device/verify {code, message, signature}` runs these checks:
   - SIWE (EIP-4361) with the domain pinned to `APP_DOMAIN`.
   - The configured chain id.
   - The nonce of that code.
   - A statement that contains the code.
   - A message age of 10 min or less.
   - Signature validity, with an ERC-1271 fallback.

   It then checks the balance and marks the code `approved` with a JWT, or `denied` with a reason.
4. `POST /api/device/poll {pollToken}` returns `pending`, `approved {token}`, `denied {reason}` or `expired`. An approved token is handed out once and then deleted.

Codes live in memory, with the single-process VPS assumption from §5.4.

**Rate limits (per IP).** start 10/min, nonce 30/min, verify 10/min, poll 60/min. Client IP handling follows newbrand's `TRUST_CF_IP` / `TRUST_PROXY_IP` rules.

**JWT.**
- Algorithm ES256.
- Claims: `iss "orthex-gate"`, `aud "orthex-cli"`, `sub` = lowercase wallet, `iat`, `exp` = 24 h, `chain`, `min`.
- Private key: `ORTHEX_GATE_PRIVATE_KEY` (PKCS8 PEM). It is only in server env and never in git.
- Public key: lives in `packages/core/src/gate-public-key.ts`. `scripts/gen-gate-key.mjs` generates the pair: it prints the private key for `.env.local` and writes the public file. The core verifies `iss`/`aud` too. `ORTHEX_GATE_PUBLIC_KEY` env overrides the public key, for dev and tests.

**Server settings (env).** None of these are baked into the CLI.
- `ORTHEX_CHAIN_ID` (default 46630) and `ORTHEX_RPC_URL`.
- `ORTHEX_TOKEN_ADDRESS`, and `ORTHEX_MIN_HOLD` (whole tokens, default 25000).
- `GATE_ALLOWLIST`: comma-separated wallets that pass without the token.
- `APP_DOMAIN`.
- `ORTHEX_GATE_FAKE_BALANCE` (whole tokens): dev and e2e only, refused when `NODE_ENV=production`.

With no token address and no fake balance, only allowlisted wallets pass, and the page says the token is not live yet.

**Login page.** wagmi with the injected connector only (MetaMask, Rabby, etc.). There is no WalletConnect until a project ID exists. The page:
- shows the code;
- builds the SIWE message with `viem/siwe` `createSiweMessage`;
- signs it with `personal_sign`;
- shows approved, denied (with the reason) or expired.

Styling: Orthex orange-on-black with VT323, as a plain page. It does not use the ported CRT engine.

**CLI.** `orthex login`:
1. starts the flow against `ORTHEX_SITE_URL` (default `http://localhost:3000` until a domain exists);
2. prints the code and URL;
3. opens the browser (unless `--no-open`);
4. polls at the given interval;
5. writes `~/.orthex/auth.json` (mode 0600) on approval.

Exit codes: 0 ok, 1 denied/expired/network error. `orthex logout` already exists.

**UI.** `/login` makes the core start the same flow:
- WS message `{type:"login"}`;
- new event `{type:"login", status:"waiting", code, url}` / `{status:"ok", wallet}` / `{status:"failed", reason}`.

The UI shows a dialog with the code and opens the URL in a new tab. On success the core re-checks the gate and emits state, so the ACCESS row reads `HOLDER 0x12…abcd`.

**Not in part 2.** WalletConnect, a shared store for multiple server instances, a balance re-check during a 24 h token, and MCP.

## 9. Part 3 design (MCP server), 2026-11-20

§5.5 holds. These decisions were made by Claude and can be corrected.

**How `orthex mcp` reaches the agent.** It always talks to a core over the same local WebSocket protocol the CRT UI uses.

1. It looks for an instance running for the requested `cwd` (`findInstance`) and connects to it.
2. If there is none, it starts a `OrthexCore` and `startServer` in its own process, registers the instance and opens the CRT tab once. That core lives as long as the MCP process.

The browser tab and the MCP caller then watch the same session. A Node WebSocket client (`OrthexRemote` in core, using `ws`) carries the protocol.

**Permission cap.** The WS `prompt` message gains an optional `maxMode`. `orthex mcp` always sends `maxMode: "auto-edit"`. For that turn the core uses the stricter of `maxMode` and the live config mode, so a user who sets `/mode full` in the UI still gets prompts for commands from MCP turns. The UI never sends `maxMode`.

**`orthex_task(prompt, cwd?)` tool.**
- `cwd` must be an absolute, existing directory. The default is the MCP server's working directory, which the host sets to the project.
- It refuses with a tool error:
  - when the gate is locked: "Orthex is locked. Run orthex login.";
  - when the core is already busy: "Orthex is busy with another task. Try again when it finishes.".
- While it runs it sends MCP progress notifications: one per `tool_start` and `tool_end` summary, plus a heartbeat every 10 s.
- It returns text containing:
  - the agent's final answer;
  - the list of files changed (each `edit_file`/`write_file` `tool_end` with ok);
  - the list of commands run, with exit status;
  - the session id.
- If a permission request stays unanswered for 120 s, it returns `Waiting for your permission in the Orthex window (<tool>: <summary>). The task keeps running; call orthex_status to see the result.` The turn keeps running in Orthex.
- Errors and `done(locked|error|interrupted|max_steps)` map to a short text result that is marked `isError` where appropriate.

**`orthex_status()` tool.** Returns:
- login state (`HOLDER 0x12...abcd` / `LOCKED`);
- provider/model and whether a key is set;
- the permission mode;
- the running instances (cwd, busy);
- the last finished MCP task's result for this MCP process.

**Not in part 3:** desktop registration (part 4), multiple MCP tasks at once on one core, and resources/prompts in the MCP server.

**Docs.** NOTES gets an MCP section: `claude mcp add orthex -- node <repo>/packages/cli/dist/cli.js mcp`, a Cursor/Claude Desktop JSON snippet, and the 120 s permission behaviour.

**SDK.** `@modelcontextprotocol/sdk` (stdio transport, tools with zod schemas, progress via `_meta.progressToken`).

## 10. Part 4 design (desktop app + landing), 2026-11-21

§5.6 stays as written. The decisions below are Claude's, open to correction.

### Desktop app (`apps/desktop`, package `orthex-desktop`, private)

**Process model:**
- Electron's main process runs a `OrthexCore` and `startServer` for each open folder and registers each instance with `desktop: true`.
- One window per folder. Each window loads that folder's local server URL, so the CRT UI is the same build the CLI serves (`packages/ui` local build).
- There is no preload and no Node in the renderer. The UI talks to the core over the same token-protected WebSocket.

**Which folder.** The app picks the folder in this order:
1. `--cwd <path>`;
2. otherwise the last folder used (`~/.orthex/desktop.json`);
3. otherwise a folder picker.

The menu also has *File → Open Folder…* (Ctrl+O), which opens another window.

**Startup and refusals:**
- A single-instance lock forwards a second launch's `--cwd` to the running app, which focuses or opens that folder's window.
- The app refuses the home folder and drive roots, like `orthex mcp`.

**Window security:**
- `contextIsolation`, `sandbox`, `nodeIntegration:false` and `webSecurity` are on.
- Navigation is locked to that window's server origin.
- `window.open` goes to the system browser (`shell.openExternal`), only for `https:` (and `http:` for loopback). This is how `/login` reaches the wallet site.
- Devtools are off in packaged builds.

**Keys:** stored with Electron `safeStorage` in `~/.orthex/desktop-keys.bin`. The core gets a `KeyStore` interface. The CLI keeps using `config.json`; the desktop app passes a safeStorage-backed store. Environment variables still win, as before.

**MCP target:**
- On start the app writes `~/.orthex/desktop.json` `{ exe, version }`.
- When `orthex mcp` would start a local core, it launches the desktop app with `--cwd` instead of starting a core in-process. It does this when `desktop.json` exists, its `exe` exists, and `ORTHEX_NO_DESKTOP` is not set. It then waits up to 20 s for a `desktop: true` instance for that folder and attaches.
- If that fails, it falls back to the in-process core and the browser.
- `orthex` (the CLI UI) keeps opening the browser.

**Packaging:**
- electron-builder NSIS, `oneClick: false`, per-user install, unsigned.
- The icon is the Orthex mark. Output goes to `apps/desktop/release/` (gitignored).
- Agents only *build* the installer and smoke-test the unpacked app (`win-unpacked`). They do not run the installer, because that changes the system.

### Landing rebrand

- Keep the structure and motion.
- Rewrite all copy from Fresco/$FRSC to **Orthex / $ORTHEX**: an orange CRT coding agent, BYOK, holder-gated, available as CLI, desktop and MCP.
- Sections are repurposed in place:
  - **Hero:** "Your code. Your model. One orange terminal."
  - **App demo tabs:** Agent, Permission, Review, MCP.
  - **Showcase:** CRT UI mockups.
  - **Capabilities.**
  - **Use cases.**
  - **Example answers** (DEMO).
  - **Tiers:** Free web demo / Holder: CLI + desktop + MCP at `[MIN $ORTHEX]`.
  - **Usage:** "your key, your bill".
  - **CTA and footer:** exact disclaimer, `[CONTRACT ADDRESS]` and link placeholders.
- Metadata, favicon and wordmark change to Orthex. No Fresco, $FRSC or Ardor appears in user-facing strings.
- The landing hero prompt still hands off to `/terminal?q=` (web demo).

**Not deleted:** the unused Ardor assets in `public/` stay. The owner decides; they are listed again at the end.

**Note:** the landing's WebGL ribbon, edge-lens and ASCII-ring code was also ported from ardor.cloud's bundle (`lib/landing/*`, "Ported from the original…"). The §7 release blocker that covered it was lifted by the owner on 2026-11-21.

### CLAUDE.md

The project section at the top of `C:\Users\Administrator\Desktop\Dev\CLAUDE.md` gets a dated note pointing to `COIN/aiagent` (Orthex):
- what it is;
- where the spec, plans and NOTES live;
- that the brand is Orthex/$ORTHEX.

The older Fresco/AFTERHOURS text below the note is kept, marked historical.
