# Orthex Part 1 — Agent Core + CLI + Local CRT UI Implementation Plan


**Goal:** Running `orthex` in a project folder opens the orange CRT UI in the browser. There, a BYOK coding agent reads the project, edits files and runs commands with the user's permission, shows every step, and saves sessions that can be resumed. `orthex -p "..."` does the same in plain text.

**Architecture:**
- **Packages:** an npm-workspaces monorepo inside the existing Next.js repo.
  - `packages/core` holds the agent: tools, permissions, providers, sessions, the gate stub and an instance registry. It also runs a token-protected localhost HTTP+WebSocket server.
  - `packages/ui` is the existing CRT engine, moved from `lib/terminal/`. It renders agent sessions through an `AgentClient` interface: a WebSocket client locally, a canned DEMO client on the website.
  - `packages/cli` holds the `orthex` binary that ties them together.
- **The ported renderer, shaders, intro and 3D field are not modified** (owner decision).

**Tech Stack:**
- Node ≥ 20.19, TypeScript 5, npm workspaces
- Vercel AI SDK 5: `ai`, plus `@ai-sdk/anthropic`, `/openai`, `/google`, `/openai-compatible`
- zod 4, ws 8, jose 6, diff 8, fast-glob 3, open 10
- tsup 8 for core and cli, Vite 7 for the local UI build
- vitest 3, Playwright for the UI smoke test
- Next.js 15 (existing), three 0.170.0 (existing)

**Spec:** `docs/design/specs/2026-11-20-orthex-design.md` (approved 2026-11-20). Read §2, §3, §5.1–5.3, §5.4 (last four bullets), §5.5 (running instances) and §7 before starting.

## Global Constraints

- Brand **Orthex**, ticker **$ORTHEX**. npm package `orthex-code`, binary `orthex`. No "Fresco", "$FRSC" or "Ardor" in any user-facing string in `packages/` (code comments that cite origin are fine).
- **Disclaimer copy (exact):** "Not financial advice. $ORTHEX carries no promise of value. Not affiliated with Robinhood Markets, Inc."
- **Colours:** up/added = blue `#7CC4FF`, down/removed = `#FF8466`, never green/red. The CRT is single-phosphor, so in the CRT UI added/removed lines are shown with `+`/`-` prefixes and brightness levels. The colour rule applies to `-p` output (24-bit ANSI) and any HTML.
- **Default CRT palette:** `orange`.
- **Never change these files' logic:** `renderer.ts`, `shaders.ts`, `intro.ts`, `world3d.ts`, `char-grid.ts`. Moving them and fixing import paths is allowed.
- **Workspace:** the directory Orthex was started in. File tools refuse paths outside it, symlinks included.
- **Permission modes:**
  - `ask` (default): edits and commands need a yes.
  - `auto-edit`: edits run without asking; commands still ask.
  - `full`: nothing asks.
  - Only the user sets `full` (config, UI command, CLI flag).
- **Views:** `read` (read-only tools), `code` (all tools), `review` (read-only tools + `git_diff`). Keys 1–3, `/view`. "Mode" always means the permission mode.
- **API keys:**
  - Env first: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY`.
  - Then `~/.orthex/config.json`.
  - Keys go only to the chosen provider: never logged, never sent to the UI (the UI only gets `keySet: boolean`), never written to session files.
- **Home directory:** `~/.orthex/`, overridable by the `ORTHEX_HOME` env var (tests always set it to a temp dir).
- **Local server:**
  - Binds `127.0.0.1` on a random free port, with a random 32-byte hex token per launch.
  - Every `/api/*` and WebSocket request needs the token, and a `Host` header equal to `127.0.0.1:<port>` or `localhost:<port>`.
  - A WebSocket `Origin` must be `http://127.0.0.1:<port>` or `http://localhost:<port>`.
- **Gate:** before every agent turn, `checkGate()` must return ok. `ORTHEX_DEV_GATE=1` bypasses it and is shown as "DEV GATE" in the UI and `-p` output.
- **Agent defaults:** step limit 50, `run_command` timeout 120 s, tool output truncated to 30,000 characters (with a note saying so).
- **Release blocker (spec §7):** no `npm publish` and no public deploy of the local UI in this plan.

## Review Focus

1. **Windows paths.** Backslashes, drive letters, case differences (`C:\proj` vs `c:\proj`), `..\..\x`, absolute paths on another drive and UNC paths must all be refused when they leave the workspace. Tests are in Task 1.
2. **Commands that never end or flood output** (e.g. `npm run dev`) must time out after 120 s and kill the whole process tree (on Windows: `taskkill /pid <pid> /T /F`), and output beyond 30,000 characters must be truncated. Tests are in Task 4.
3. **Provider failures** (bad key 401, rate limit 429, network down) must end the turn with a readable `error` event that never contains the key, and the session must stay usable for the next prompt. Tests are in Task 5.
4. **Binary, huge or non-UTF-8 files** must be refused by `read_file` with a clear message (binary = a NUL byte in the first 8 KB; limit 2 MB). `search` must skip them, along with `node_modules`, `.git`, `.next` and `dist`. Tests are in Task 3.
5. **Closing the browser tab or opening a second tab mid-turn** must not stop the agent. A new connection gets `hello` with the current state, the current turn's events so far, and any pending permission request. Tests are in Task 9.

---

## File Structure

```
package.json                     (modify: add "workspaces": ["packages/*"])
next.config.ts                   (modify: transpilePackages ["@orthex/ui"])
app/terminal/page.tsx            (modify: import from @orthex/ui, DemoClient)
lib/terminal/                    (delete after move)
packages/core/
  package.json  tsconfig.json  tsup.config.ts  vitest.config.ts
  src/index.ts                   re-exports public API
  src/paths.ts                   orthexHome(), workspace path guard
  src/config.ts                  load/save config, resolve keys
  src/providers.ts               createModel()
  src/events.ts                  AgentEvent, CoreState types
  src/permissions.ts             PermissionMode, PermissionGate
  src/tools/read.ts              list_files, read_file, search, git_diff
  src/tools/write.ts             edit_file, write_file
  src/tools/command.ts           run_command
  src/tools/index.ts             toolsForView()
  src/system-prompt.ts           buildSystemPrompt()
  src/agent.ts                   runTurn()
  src/sessions.ts                JSONL session store
  src/gate.ts                    checkGate()
  src/instances.ts               instance registry
  src/core.ts                    OrthexCore orchestrator
  src/server.ts                  startServer()
  src/fake-model.ts              scripted model for tests/e2e (ORTHEX_FAKE_MODEL)
  test/*.test.ts
packages/cli/
  package.json (name "orthex-code", bin {"orthex": "dist/cli.js"})  tsconfig.json  tsup.config.ts
  src/cli.ts  src/args.ts  src/print.ts  src/launch.ts  src/config-cmd.ts
  test/*.test.ts
packages/ui/
  package.json (name "@orthex/ui")  tsconfig.json  vite.config.ts  index.html
  src/engine/…                   moved from lib/terminal (renderer etc. unchanged)
  src/client.ts                  AgentClient interface + WsClient
  src/demo-client.ts             DemoClient (canned, DEMO-labelled)
  src/session.ts                 transcript model (pure)
  src/screens/session-screen.ts  draws transcript in the body region
  src/screens/agent-dialogs.ts   permission, setup, sessions dialogs
  src/main.ts                    local entry: mounts Engine with WsClient
  test/session.test.ts
NOTES.md                          (create: how to run Orthex part 1)
```

---

### Task 1: Monorepo scaffold + workspace path guard

**Files:**
- Modify: `package.json` (add `"workspaces": ["packages/*"]`, script `"test": "npm run test -ws --if-present"`)
- Create: `packages/core/{package.json,tsconfig.json,tsup.config.ts,vitest.config.ts}`, `packages/core/src/paths.ts`, `packages/core/src/index.ts`
- Test: `packages/core/test/paths.test.ts`

**Interfaces:**
- Produces:
  - `orthexHome(): string` returns `process.env.ORTHEX_HOME ?? path.join(os.homedir(), ".orthex")`.
  - `class WorkspaceError extends Error`.
  - `resolveInWorkspace(root: string, p: string): string` returns the absolute real path, or throws `WorkspaceError`.
  - `toWorkspaceRelative(root: string, abs: string): string` returns forward slashes.

- [ ] **Step 1:** Create `packages/core`: ESM `"type": "module"`, name `@orthex/core`, `"private": true`, tsup entry `src/index.ts`, vitest. Install dev deps in the workspace: `npm i -D -w @orthex/core typescript tsup vitest @types/node`.
- [ ] **Step 2: Write failing tests** in `test/paths.test.ts`, using a temp dir `root` containing `src/a.ts`:
  - `resolveInWorkspace(root, "src/a.ts")` ends with `src${sep}a.ts`.
  - `resolveInWorkspace(root, "../x")` throws `WorkspaceError`.
  - `resolveInWorkspace(root, "src/../../x")` throws.
  - `resolveInWorkspace(root, path.resolve(root, "..", "other"))` throws.
  - On win32 only:
    - `resolveInWorkspace(root, root.toUpperCase() + "\\src\\a.ts")` resolves (case-insensitive);
    - `"D:\\x"` throws;
    - `"\\\\server\\share\\x"` throws.
  - A symlink `link` → outside dir: `resolveInWorkspace(root, "link/f")` throws. Skip if creating symlinks fails (Windows without dev mode).
  - A not-yet-existing file `src/new.ts` resolves (it is checked via its nearest existing parent's real path).
- [ ] **Step 3:** Run `npm test -w @orthex/core`. Expected: FAIL (module not found).
- [ ] **Step 4: Implement `paths.ts`.**
  - Resolve against the root.
  - Take `fs.realpathSync.native` of the deepest existing ancestor.
  - Compare with `path.relative`. Outside means the result starts with `..` or is absolute.
  - On win32, lowercase both sides before comparing.
- [ ] **Step 5:** Run `npm test -w @orthex/core`. Expected: PASS.
- [ ] **Step 6:** Commit: `git add package.json package-lock.json packages/core && git commit -m "feat(core): workspace scaffold and path guard"`

### Task 2: Config, key resolution, providers

**Files:**
- Create: `packages/core/src/config.ts`, `packages/core/src/providers.ts`
- Test: `packages/core/test/config.test.ts`, `packages/core/test/providers.test.ts`

**Interfaces:**
- Consumes: `orthexHome()`.
- Produces:
  - `type ProviderId = "anthropic" | "openai" | "google" | "openrouter" | "ollama"`
  - `interface OrthexConfig { provider: ProviderId; model: string; mode: PermissionMode; keys: Partial<Record<ProviderId, string>>; baseURL?: string }`. Defaults: `provider "anthropic"`, `model "claude-sonnet-5-5"`, `mode "ask"`, `keys {}`. `PermissionMode` is declared here and re-exported from `permissions.ts`.
  - `loadConfig(): OrthexConfig`
  - `saveConfig(c: OrthexConfig): void`
  - `resolveKey(c: OrthexConfig, p?: ProviderId): string | undefined`
  - `createModel(c: OrthexConfig): LanguageModel` (AI SDK type) throws `MissingKeyError` (with `.provider`) when a key is needed and absent.

- [ ] **Step 1: Write failing tests** (`ORTHEX_HOME` = temp dir):
  - `loadConfig()` with no file returns the defaults.
  - `saveConfig` then `loadConfig` round-trips.
  - A corrupt JSON file makes `loadConfig()` return the defaults and not throw.
  - `resolveKey` prefers `process.env.ANTHROPIC_API_KEY` over `keys.anthropic`.
  - `resolveKey` for `ollama` returns `"ollama"` (no key needed).
  - `createModel({...defaults, keys:{}})` with the env key unset throws `MissingKeyError` with `provider === "anthropic"`.
  - `createModel` for `openrouter` uses base URL `https://openrouter.ai/api/v1`.
  - `createModel` for `ollama` defaults to `http://localhost:11434/v1`; `baseURL` overrides both. Assert via the returned model's `provider` string and the `modelId`.
  - The saved config file contains no key when the key came from env (keys are only saved via an explicit `keys` field).
- [ ] **Step 2:** Run `npm test -w @orthex/core`. Expected: FAIL.
- [ ] **Step 3:** Install deps: `npm i -w @orthex/core ai@5 @ai-sdk/anthropic@2 @ai-sdk/openai@2 @ai-sdk/google@2 @ai-sdk/openai-compatible@1 zod@4`.
- [ ] **Step 4: Implement `config.ts` and `providers.ts`.**
  - `saveConfig` writes `config.json` with `{ mode: 0o600 }` after `mkdirSync(home, { recursive: true, mode: 0o700 })`.
  - `openrouter` and `ollama` both use `createOpenAICompatible`.
- [ ] **Step 5:** Run `npm test -w @orthex/core`. Expected: PASS.
- [ ] **Step 6:** Commit: `git commit -am "feat(core): config, key resolution and providers"` (stage new files first).

### Task 3: Events, read-only tools

**Files:**
- Create: `packages/core/src/events.ts`, `packages/core/src/tools/read.ts`
- Test: `packages/core/test/tools-read.test.ts`

**Interfaces:**
- Consumes: `resolveInWorkspace`, `toWorkspaceRelative`.
- Produces in `events.ts`:
  ```ts
  type View = "read" | "code" | "review";
  type PermissionDetail = { kind: "command"; command: string } | { kind: "edit"; path: string; diff: string };
  type AgentEvent =
    | { type: "user"; text: string }
    | { type: "text"; delta: string }
    | { type: "tool_start"; id: string; name: string; summary: string }
    | { type: "tool_end"; id: string; ok: boolean; summary: string }
    | { type: "permission"; id: string; tool: string; detail: PermissionDetail }
    | { type: "permission_resolved"; id: string; answer: "yes" | "no" | "always" }
    | { type: "error"; message: string }
    | { type: "done"; reason: "stop" | "max_steps" | "interrupted" | "error" | "locked" };
  interface ToolContext { root: string; signal: AbortSignal }
  interface ToolResult { ok: boolean; output: string; summary: string; diff?: string }
  interface OrthexTool { name: string; description: string; kind: "read" | "edit" | "command";
    input: z.ZodType; run(input: any, ctx: ToolContext): Promise<ToolResult> }
  interface CoreState { cwd: string; provider: ProviderId; model: string; keySet: boolean;
    gate: { ok: boolean; wallet?: string; reason?: string; dev?: boolean };
    mode: PermissionMode; view: View; busy: boolean; sessionId: string }
  ```
- Produces in `read.ts`: `listFilesTool`, `readFileTool`, `searchTool`, `gitDiffTool`, all `OrthexTool`. Their summary formats are pinned by the tests below.
  - **`list_files`:** input `{ pattern?: string = "**/*" }`, uses fast-glob, ignores `node_modules`, `.git`, `.next` and `dist`, returns at most 500 paths.
  - **`read_file`:** input `{ path; offset?: number; limit?: number = 2000 }`, output is lines prefixed `"<n>\t"`.
  - **`search`:** input `{ pattern: string (regex); glob?: string }`, output is lines `path:line:text`, at most 200 matches.
  - **`git_diff`:** input `{ staged?: boolean }`, runs `git diff [--staged]` in root via `execFile`. If it isn't a git repo it returns ok:false with "Not a git repository."

- [ ] **Step 1: Write failing tests** in a temp workspace:
  - `read_file` on a 3-line file returns `"1\ta\n2\tb\n3\tc"` with summary `"read a.txt (3 lines)"`.
  - `offset:2, limit:1` returns `"2\tb"`.
  - A file with a NUL byte gives `ok:false` and output containing `"binary"`.
  - A 2 MB + 1 byte file gives `ok:false` with output containing `"too large"`.
  - `read_file` on `../x` gives `ok:false` with output containing `"outside the workspace"` (the tool catches `WorkspaceError`).
  - `list_files` doesn't list `node_modules/x.js`.
  - `search` with pattern `"b"` finds `a.txt:2:b` and skips the binary file and `node_modules`.
  - An invalid regex `"("` gives `ok:false`.
  - `git_diff` in a non-repo dir gives `ok:false` with `"Not a git repository."`.
  - Output over 30,000 chars is cut to 30,000 + `"\n[truncated: N more characters]"` (test through `read_file` with a large text file under 2 MB).
- [ ] **Step 2:** Run `npm test -w @orthex/core`. Expected: FAIL.
- [ ] **Step 3:** Install deps: `npm i -w @orthex/core fast-glob@3`.
- [ ] **Step 4: Implement `events.ts` and `read.ts`.** Add the shared `truncate(s: string, max = 30000): string` in `read.ts` and export it.
- [ ] **Step 5:** Run `npm test -w @orthex/core`. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(core): event types and read-only tools`.

### Task 4: Permissions, write tools, run_command

**Files:**
- Create: `packages/core/src/permissions.ts`, `packages/core/src/tools/write.ts`, `packages/core/src/tools/command.ts`, `packages/core/src/tools/index.ts`
- Test: `packages/core/test/permissions.test.ts`, `packages/core/test/tools-write.test.ts`

**Interfaces:**
- Consumes: Task 3 types, `truncate`, path guard.
- Produces:
  - `needsAsk(mode: PermissionMode, kind: OrthexTool["kind"]): boolean`
  - `class PermissionGate`:
    - `constructor(emit: (e: AgentEvent) => void)`
    - `request(tool: string, detail: PermissionDetail, mode: PermissionMode, kind): Promise<"yes" | "no" | "always">`
    - `answer(id: string, a: "yes" | "no" | "always"): boolean`
    - `pending(): AgentEvent[]` returns open requests
    - `cancelAll(): void` resolves all to `"no"`
  - `editFileTool` (input `{ path, old_string, new_string }`) and `writeFileTool` (input `{ path, content }`), both kind `"edit"`, with a `diff` field from `diff.createTwoFilesPatch`.
  - `prepare(input, ctx): Promise<{ detail: PermissionDetail } | ToolResult>` on edit and command tools. It computes the diff or command without writing, so the gate can show it. It returns a `ToolResult` (ok:false) when the edit can't apply.
  - `runCommandTool` (input `{ command: string; timeout_ms?: number = 120000 }`, kind `"command"`).
  - `toolsForView(view: View): OrthexTool[]`:
    - `read` → list, read, search
    - `review` → those + `git_diff`
    - `code` → all except `git_diff`

- [ ] **Step 1: Write failing tests.**
  - `needsAsk` table:

    | mode | read | edit | command |
    |---|---|---|---|
    | `ask` | false | true | true |
    | `auto-edit` | false | false | true |
    | `full` | false | false | false |

  - `PermissionGate`:
    - `request` emits one `permission` event.
    - `answer(id,"yes")` resolves `"yes"` and emits `permission_resolved`.
    - After `"always"` for kind `edit`, the next edit request resolves `"always"` without emitting.
    - After `"always"` for the command `npm test`, a request for `npm test` auto-resolves, but `npm run build` emits a new request.
    - `cancelAll()` resolves open requests to `"no"`.
  - `edit_file`:
    - an `old_string` not found → ok:false with `"not found"`;
    - found twice → ok:false with `"appears 2 times"`;
    - unique → the file is changed, the summary is `"edit src/a.ts (+1 −1)"`, and the `diff` contains `-old` and `+new`.
  - `write_file`: a new file has summary `"write src/n.ts (+3 −0)"`; parent dirs are created; an outside path → ok:false.
  - `run_command`:
    - `node -e "console.log(1)"` → ok, output contains `1`, summary `"run node -e … (exit 0)"` (the command is trimmed to 40 chars plus `…`);
    - exit code 3 → ok:false with summary ending `(exit 3)`;
    - `node -e "setInterval(()=>{},1000)"` with `timeout_ms: 500` → ok:false with `"timed out after 500 ms"`, and the process is dead;
    - `node -e "process.stdout.write('x'.repeat(40000))"` → output truncated.
- [ ] **Step 2:** Run `npm test -w @orthex/core`. Expected: FAIL.
- [ ] **Step 3:** Install deps: `npm i -w @orthex/core diff@8 && npm i -D -w @orthex/core @types/diff`.
- [ ] **Step 4: Implement.**
  - `run_command` uses `spawn(command, { shell: true, cwd: root, windowsHide: true })` and merges stdout and stderr in arrival order.
  - On timeout or abort it kills the tree: win32 `taskkill /pid <pid> /T /F`, elsewhere spawn with `detached: true` and `process.kill(-pid)`.
- [ ] **Step 5:** Run `npm test -w @orthex/core`. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(core): permissions, edit/write tools and run_command`.

### Task 5: Agent loop with a scripted fake model

**Files:**
- Create: `packages/core/src/fake-model.ts`, `packages/core/src/system-prompt.ts`, `packages/core/src/agent.ts`
- Test: `packages/core/test/agent.test.ts`

**Interfaces:**
- Consumes: tools, `PermissionGate`, `needsAsk`, `createModel`.
- Produces:
  - `type FakeStep = { text?: string; tool?: { name: string; input: object } } | { error: string; status?: number }`
  - `createFakeModel(steps: FakeStep[][]): LanguageModel`, built on `MockLanguageModelV2` from `ai/test`. Each outer item is one model call: its text parts stream as text deltas, its tool part becomes a tool call, and an `error` throws `APICallError` with that status.
  - `buildSystemPrompt(o: { root: string; view: View; os: string; orthexMd?: string }): string`. It includes the root, the view's tool policy and the OS, and appends `ORTHEX.md` content cut to 20,000 chars. It must say the agent cannot touch files outside the root.
  - `runTurn(o: { model: LanguageModel; system: string; messages: ModelMessage[]; view: View; mode: PermissionMode; root: string; gate: PermissionGate; emit: (e: AgentEvent) => void; signal: AbortSignal; maxSteps?: number }): Promise<{ messages: ModelMessage[]; reason: AgentEvent & { type: "done" } }>`. It returns the appended response messages.

- [ ] **Step 1: Write failing tests** (temp workspace with `a.txt` = `old`):
  1. **Text only.** The fake streams `"hi"` → events `text("hi")`, `done(stop)`.
  2. **Tool, read.** Step 1 calls `read_file {path:"a.txt"}`, step 2 says `"done"`. Events in order: `tool_start` (summary `"read a.txt (1 lines)"`), `tool_end ok`, `text`, `done(stop)`. No `permission` event.
  3. **Edit in `ask` mode, answered yes** (the test answers via `gate.answer` when it sees the `permission` event) → the file contains `new`. Answered no → the file is unchanged, the tool result given to the model says `"User declined"`, and the turn continues to `done(stop)`.
  4. **Edit in `full` mode** → no permission event, and the file is changed.
  5. **View `read`:** the fake calls `edit_file` → the tool result is `"Tool edit_file is not available in the read view."` and the file is unchanged.
  6. **Step limit:** a fake that always calls `list_files`, run with `maxSteps: 3` → `done(max_steps)` after 3 tool calls.
  7. **Interrupt:** abort the signal while a permission is pending → `done(interrupted)`, and pending requests are cancelled.
  8. **Provider error:** `{ error: "invalid x-api-key sk-ant-SECRET", status: 401 }` → an `error` event whose message is `"Provider rejected the API key (401). Check it with /model or orthex config."` and doesn't contain `SECRET`; then `done(error)`. The next `runTurn` on the same messages works. Status 429 → `"Rate limited by the provider (429). Try again shortly."`. Any other error → `"Model call failed: <message with anything matching /sk-[A-Za-z0-9_-]{8,}/ replaced by [key]>"`.
- [ ] **Step 2:** Run `npm test -w @orthex/core`. Expected: FAIL.
- [ ] **Step 3: Implement `runTurn`** with `streamText({ model, system, messages, tools, stopWhen: stepCountIs(maxSteps), abortSignal })`.
  - Every view's tools are registered. A tool that isn't allowed in the current view returns the "not available" result.
  - Each tool's `execute`:
    1. calls `prepare` for edit and command tools;
    2. if `needsAsk`, it awaits `gate.request`;
    3. runs the tool;
    4. emits `tool_start` and `tool_end`;
    5. returns `output` to the model.
  - Map `fullStream` `text-delta` parts to `text` events.
- [ ] **Step 4:** Run `npm test -w @orthex/core`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): agent loop with permissions, view policy and error mapping`.

### Task 6: Sessions, gate stub, instance registry

**Files:**
- Create: `packages/core/src/sessions.ts`, `packages/core/src/gate.ts`, `packages/core/src/instances.ts`
- Test: `packages/core/test/sessions.test.ts`, `packages/core/test/gate.test.ts`, `packages/core/test/instances.test.ts`

**Interfaces:**
- Produces:
  - `createSession(cwd: string): string` returns an id (`YYYYMMDD-HHMMSS-<4 hex>`) and writes a meta line `{kind:"meta", cwd, created}`.
  - `appendToSession(id, messages: ModelMessage[]): void`
  - `listSessions(cwd?: string): { id; cwd; created; title }[]`, newest first. The title is the first user text cut to 60 chars.
  - `loadSession(id): ModelMessage[]`. Files live in `orthexHome()/sessions/<id>.jsonl`.
  - `checkGate(now = Date.now()): { ok: true; wallet: string; dev?: true } | { ok: false; reason: "login_required" | "expired" | "invalid" }`. It reads `orthexHome()/auth.json` `{ token }` and verifies it with jose ES256 against `ORTHEX_GATE_PUBLIC_KEY` (an SPKI PEM constant in `gate.ts`, a placeholder until part 2; tests generate their own key pair and pass it via an optional `publicKeyPem` arg). It requires an `exp`. When `ORTHEX_DEV_GATE=1` it returns `{ ok: true, wallet: "DEV", dev: true }`.
  - `registerInstance(i: { cwd; port; token; desktop: boolean }): () => void` (the unregister fn), `listInstances()`, `findInstance(cwd)`. Files are `orthexHome()/instances/<pid>.json`. Entries whose pid is dead (`process.kill(pid, 0)` throws) are dropped. cwd is compared case-insensitively on win32.

- [ ] **Step 1: Write failing tests.**
  - A session round-trip: create, append a user message and an assistant message, `loadSession` returns both, `listSessions(cwd)` shows the title.
  - A session line with a malformed JSON tail (half-written) is skipped, not thrown.
  - `checkGate`:
    - no auth file → `login_required`;
    - a valid token signed by the test key → ok with the wallet from `sub`;
    - an expired token → `expired`;
    - a token signed by another key → `invalid`;
    - `ORTHEX_DEV_GATE=1` → ok with dev.
  - Instances: register then `findInstance(cwd)` finds it; unregister removes the file; an entry with pid `999999` is ignored and deleted.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Install deps: `npm i -w @orthex/core jose@6`. Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): session store, gate stub and instance registry`.

### Task 7: OrthexCore orchestrator

**Files:**
- Create: `packages/core/src/core.ts`; modify `packages/core/src/index.ts` (export the public API)
- Test: `packages/core/test/core.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces `class OrthexCore`:
  - `constructor(o: { cwd: string; config?: OrthexConfig; modelFactory?: (c: OrthexConfig) => LanguageModel })`. The factory defaults to `createModel`; when `ORTHEX_FAKE_MODEL` is set (a path to a JSON `FakeStep[][]`), it uses `createFakeModel`.
  - `state(): CoreState`
  - `onEvent(fn: (e: AgentEvent) => void): () => void`
  - `onState(fn: (s: CoreState) => void): () => void`
  - `prompt(text: string): Promise<void>`. It rejects with `BusyError` while busy. It emits `user`, then:
    - if the gate fails: `error` with `"Orthex is locked. Log in with a wallet that holds $ORTHEX (orthex login)."` and `done(locked)`;
    - if the key is missing: `error` with `"No API key for <provider>. Set one with /model or orthex config set-key <provider>."` and `done(error)`.
  - `turnEvents(): AgentEvent[]` returns the events of the current or last turn.
  - `pending(): AgentEvent[]` returns open permission requests (delegates to `PermissionGate.pending()`).
  - `answerPermission(id, a): boolean`
  - `interrupt(): void`
  - `setView(v)`, `setMode(m)`, `setModel(provider, model)` (saves the config), `setKey(provider, key)` (saves into `config.keys`, never emitted)
  - `listSessions()`
  - `resume(id)`: loads messages and emits nothing; the UI asks for history via `history()`
  - `history(): AgentEvent[]` rebuilds `user`/`text`/`tool_end` summaries from the messages
  - `clear()`: starts a new session
  - Every completed turn is appended to the session file.

- [ ] **Step 1: Write failing tests** using `modelFactory` with fake models:
  - `prompt` emits events and saves the session (`listSessions()` length 1).
  - A second `prompt` while busy rejects with `BusyError`.
  - With `ORTHEX_DEV_GATE` unset and no auth file → `error`(locked message) + `done(locked)`, and the model factory is never called.
  - A missing key (factory throws `MissingKeyError`) → the key message + `done(error)`.
  - `setKey("openai","sk-test")` → `state().keySet` is true after `setModel("openai","gpt-5")`, and no emitted event or state contains `sk-test`.
  - `setMode("full")` persists to the config.
  - `clear()` changes `state().sessionId`.
  - After `resume(id)`, `history()` starts with the original `user` event.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): OrthexCore orchestrator`.

### Task 8: Local HTTP + WebSocket server

**Files:**
- Create: `packages/core/src/server.ts`
- Test: `packages/core/test/server.test.ts`

**Interfaces:**
- Consumes: `OrthexCore`.
- Produces `startServer(o: { core: OrthexCore; uiDir?: string; port?: number }): Promise<{ port: number; token: string; url: string; close(): Promise<void> }>`. The url is `http://127.0.0.1:<port>/?token=<token>`.
- Static files from `uiDir` are served without a token, with the Host check. `GET /api/state` needs the token in an `x-orthex-token` header or `?token=`. The WebSocket is `/ws?token=<token>`.
- WS protocol (JSON):
  - **Client → server:**
    - `{type:"prompt",text}`
    - `{type:"permission",id,answer}`
    - `{type:"interrupt"}`
    - `{type:"set",view?,mode?,provider?,model?}`
    - `{type:"setKey",provider,key}`
    - `{type:"sessions"}`
    - `{type:"resume",id}`
    - `{type:"clear"}`
  - **Server → client:**
    - `{type:"hello",state,history,turn,pending}`, where `history` = `core.history()`, `turn` = `core.turnEvents()` while busy, and `pending` = open permission events
    - `{type:"event",event}`
    - `{type:"state",state}`
    - `{type:"sessions",list}`
    - `{type:"error",message}` for bad JSON, an unknown type, or `BusyError`

- [ ] **Step 1: Write failing tests** (real server on port 0, `ws` client):
  - `GET /api/state` without a token → 401; with the token → 200 JSON with `cwd`.
  - `Host: evil.com` → 403 on both static and API.
  - A WS without a token is rejected; one with `Origin: http://evil.com` is rejected.
  - A valid WS gets `hello` first.
  - Sending `prompt` (fake model `"hi"`) → `event`s `user`, `text`, `done`.
  - **Reconnect mid-turn** (a fake model whose edit waits on permission in `ask` mode): the first client disconnects; a second client gets `hello.turn` containing `tool_start`/`permission` and `hello.pending` with the request; answering from the second client completes the turn.
  - Bad JSON → `{type:"error"}` and the socket stays open.
  - `close()` frees the port.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Install deps: `npm i -w @orthex/core ws@8 && npm i -D -w @orthex/core @types/ws`. Implement with `node:http` + `ws` (`noServer`, upgrade handled after the checks). Compare tokens with `crypto.timingSafeEqual`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): token-protected localhost server and WS protocol`.

### Task 9: Move the CRT engine into `packages/ui` without behaviour change

**Files:**
- Move: `lib/terminal/*` → `packages/ui/src/engine/*` (`git mv`)
- Create: `packages/ui/{package.json,tsconfig.json}`. The package is `@orthex/ui` and exports `./src/engine/engine.ts` etc. as TS source; Next transpiles it.
- Modify: `next.config.ts` (`transpilePackages: ["@orthex/ui"]`), `app/terminal/page.tsx` (imports from `@orthex/ui/engine`), `app/globals.css` (`@source` for `packages/ui/src`)

**Interfaces:**
- Produces: the subpath `@orthex/ui/engine` re-exporting `Engine`, `EngineOptions`, `AgentApi`, `TerminalDom` exactly as they are today.

- [ ] **Step 1:** Move the files with `git mv` and fix import paths. Make no other edits to `renderer.ts`, `shaders.ts`, `intro.ts`, `world3d.ts` or `char-grid.ts`.
- [ ] **Step 2:** Run `npx tsc --noEmit` and `npx eslint app components lib packages/ui/src`. Expected: no errors.
- [ ] **Step 3:** Run `npm run build`. Expected: success, with routes `/` and `/terminal` listed. If a dev server is running on this folder, build in a scratch copy instead, as in earlier rounds.
- [ ] **Step 4:** Run a Playwright smoke test (script in the session scratchpad): open `/terminal` at 1920x1080, wait for `window.__fresco?.status?.phase === "ready"` (or reduced motion), check there are no console errors, type `/help` + Enter, and expect the response dialog (`window.__fresco.status.dialog === "response"`).
- [ ] **Step 5:** Commit: `refactor(ui): move CRT engine into @orthex/ui workspace package`.

### Task 10: Orthex content, views and AgentClient (web demo keeps working)

**Files:**
- Modify: `packages/ui/src/engine/content.ts` (Orthex copy), `engine.ts` (`EngineOptions.client`, `STORAGE_KEY "orthex-prompts-v1"`, debug hook `window.__orthex`), `commands.ts` (new slash commands), `actions.ts` (`setMode` → `setView`), `layout.ts` (views in the menu, status rows)
- Create: `packages/ui/src/client.ts`, `packages/ui/src/demo-client.ts`
- Modify: `app/terminal/page.tsx` (use `DemoClient`)
- Test: `packages/ui/test/demo-client.test.ts` (vitest, node env)

**Interfaces:**
- Consumes: the `AgentEvent`, `CoreState` and `PermissionDetail` types from `@orthex/core` (type-only import).
- Produces:
  ```ts
  interface AgentClient {
    connect(): Promise<void>;
    state(): CoreState | null;
    onState(fn: (s: CoreState) => void): () => void;
    onEvent(fn: (e: AgentEvent) => void): () => void;   // includes replayed hello.history/turn
    prompt(text: string): void; answer(id: string, a: "yes"|"no"|"always"): void; interrupt(): void;
    set(p: { view?: View; mode?: PermissionMode; provider?: ProviderId; model?: string }): void;
    setKey(provider: ProviderId, key: string): void;
    sessions(): Promise<{ id: string; cwd: string; created: string; title: string }[]>;
    resume(id: string): void; clear(): void;
  }
  ```
  - `class WsClient implements AgentClient` takes `(url: string)` from `location` + `?token`.
  - `class DemoClient implements AgentClient` is offline. For any prompt it emits `user`, then `text` `"DEMO — this is the web preview. Install orthex-code and run orthex in your project to use your own model."`, then `done(stop)`. Its state has `gate {ok:false, reason:"login_required"}`, `provider "anthropic"`, `keySet false`, `cwd "~/demo-project"`.
  - `ModeId` becomes `View` (`"read" | "code" | "review"`). The menu labels are `1 READ`, `2 CODE`, `3 REVIEW`, and each view keeps one of the existing 3D scenes in order.
  - **Home status rows** (spec §5.3), from `client.state()`, desktop at x=3 under the header and mobile in the free rows above the menu:

    | Row | Shows |
    |---|---|
    | `PROJECT` | cwd, cut from the left to fit |
    | `MODEL` | `provider/model` + `KEY SET` / `NO KEY` |
    | `ACCESS` | `HOLDER <0x12…abcd>` / `DEV GATE` / `LOCKED` |
    | `MODE` | `ask` / `auto-edit` / `full` |

  - **Brand mark:** `brand-mark.ts` (not on the no-touch list) draws a single orthex-tube "N" instead of the Fresco sun.

- [ ] **Step 1: Write a failing test:** `DemoClient.prompt("x")` emits `user`, a `text` starting with `"DEMO —"`, and `done(stop)`; `state().gate.ok === false`.
- [ ] **Step 2:** Run `npx vitest run --root packages/ui`. Expected: FAIL.
- [ ] **Step 3: Implement `client.ts`, `demo-client.ts` and the content and command changes.**
  - Slash commands:

    | Command | Effect |
    |---|---|
    | `/help` | help |
    | `/clear` | `client.clear()` |
    | `/model <provider> <model>` | `client.set` |
    | `/mode <ask\|auto-edit\|full>` | `client.set` |
    | `/view <read\|code\|review>` | `client.set` and switches the view |
    | `/sessions` | sessions dialog (Task 11) |
    | `/login` | logs `"Wallet login arrives in the next release."` |
    | `/quit` | logs `"Close this tab; stop orthex with Ctrl+C in the terminal."` |

  - Free text goes to `client.prompt`.
  - Remove the Fresco-only words (scan/portfolio/start/pricing) from `WORDS`.
  - `LEGAL` and the footer use the exact disclaimer from Global Constraints.
- [ ] **Step 4:** Run the vitest, then `npx tsc --noEmit`, then the Task 9 Playwright smoke test with `window.__orthex`. Expected: PASS, and `/help` works.
- [ ] **Step 5:** Commit: `feat(ui): Orthex content, views and AgentClient with web DemoClient`.

### Task 11: Session screen and agent dialogs

**Files:**
- Create: `packages/ui/src/session.ts`, `packages/ui/src/screens/session-screen.ts`, `packages/ui/src/screens/agent-dialogs.ts`
- Modify: `packages/ui/src/engine/layout.ts` (when the transcript isn't empty, `drawBody` calls `drawSession` instead of the view's intro lines), `dialogs.ts` (register dialog ids `permission`, `setup`, `sessions` delegating to `agent-dialogs.ts`), `input.ts` (Esc while busy → `client.interrupt()`; PgUp/PgDn scroll the transcript; Y/N/A keys in the permission dialog)
- Test: `packages/ui/test/session.test.ts`

**Interfaces:**
- Consumes: `AgentClient`, `AgentEvent`.
- Produces:
  - `class Transcript { apply(e: AgentEvent): void; lines(width: number): { text: string; level: 0|1|2|3 }[]; scroll(delta: number): void; offset: number; clear(): void }`. This is pure, with no DOM.
  - `drawSession(E, g, rect: {x,y,w,h})` uses only `g.text`, `g.fill`, `g.rule` and `widgets`, and never touches renderer internals. That is the narrow-interface rule from spec §7.
  - `openPermission(E, ev)`, `openSetup(E)`, `openSessions(E)`.
- **Line formats:**
  - `user` → `YOU > <text>` (level 1)
  - consecutive `text` deltas merge into wrapped paragraphs (level 0)
  - `tool_start` → `▶ <summary>` (level 2)
  - `tool_end` → `  ✓ <summary>` or `  ✗ <summary>` (level 2)
  - `error` → `! <message>` (level 1)
  - `done(max_steps)` → `— step limit reached (50) —`
  - `done(interrupted)` → `— interrupted —`
  - `done(locked)` → `— locked: log in with $ORTHEX —`
- **Permission dialog:**
  - title `PERMISSION / <TOOL>`;
  - body is the command, or the diff with `+`/`-` lines at levels 0/2;
  - buttons `[Y] YES`, `[N] NO`, `[A] ALWAYS (THIS SESSION)`;
  - it opens automatically on a `permission` event, and closes on `permission_resolved`.
- **Setup dialog:**
  - opens automatically when `state.keySet === false` at first `hello`;
  - lists the providers 1–5 and the current model;
  - tells the user to paste the key into the command line;
  - while it's open, the next command-line submit is sent via `client.setKey` and is **not** echoed, stored in history or shown. The input shows `*` per character while the setup dialog is open.

- **3D field reacting to agent state** (spec §5.3, builder's call): use only the engine's existing public actions, never `world3d.ts` internals. While busy, turn auto-rotation on; when done, restore the user's setting.

- [ ] **Step 1: Write failing `Transcript` tests:**
  - deltas `"hel"`,`"lo"` → one line `"hello"`;
  - a 120-char text at width 54 wraps into 3 lines;
  - the `tool_start`/`tool_end` formats exactly as above;
  - `scroll(-5)` at the top clamps to 0;
  - `clear()` empties it.
- [ ] **Step 2:** Run `npx vitest run --root packages/ui`. Expected: FAIL.
- [ ] **Step 3:** Implement `Transcript`, then the screen and dialogs.
- [ ] **Step 4:** Run the vitest and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(ui): session transcript screen and permission/setup/sessions dialogs`.

### Task 12: Local UI build + `orthex` CLI

**Files:**
- Create: `packages/ui/{index.html,vite.config.ts}`, `packages/ui/src/main.ts` (mounts `Engine` on a full-screen canvas with `WsClient`, loads the VT323 font from `/fonts/Terminal-VT323.woff2`, copied from `public/fonts/terminal/` by the Vite `publicDir` setting)
- Create: `packages/cli/{package.json,tsconfig.json,tsup.config.ts}`, `packages/cli/src/{cli.ts,args.ts,print.ts,launch.ts,config-cmd.ts}`
- Test: `packages/cli/test/args.test.ts`, `packages/cli/test/print.test.ts`, `packages/cli/test/cli-e2e.test.ts`

**Interfaces:**
- Consumes: `OrthexCore`, `startServer`, `registerInstance`, `findInstance`, `checkGate`.
- Produces:
  - `parseArgs(argv: string[]): Command`. `Command` is a discriminated union:
    - `{cmd:"ui", port?, open: boolean, mode?, provider?, model?}`
    - `{cmd:"print", prompt, mode?, provider?, model?}`
    - `{cmd:"config", action:"show"|"set"|"set-key", key?, value?}`
    - `{cmd:"login"}`, `{cmd:"logout"}`, `{cmd:"mcp"}`, `{cmd:"help"}`, `{cmd:"version"}`

    `-p/--print <prompt>`, `--mode`, `--provider`, `--model`, `--port`, `--no-open`. Unknown flags throw `UsageError`.
  - `formatEvent(e: AgentEvent, color: boolean): string`. Added diff lines are `\x1b[38;2;124;196;255m`, removed lines `\x1b[38;2;255;132;102m`. There is no green or red anywhere.
  - **Exit codes:**

    | Code | Meaning |
    |---|---|
    | 0 | `done(stop)` |
    | 1 | error / `max_steps` |
    | 2 | a permission was refused, or no TTY to ask |
    | 3 | locked |
    | 64 | usage |

- **Command behaviour:**
  - **`orthex`** (ui):
    - If `findInstance(cwd)` exists, it opens that url and exits 0.
    - Otherwise it starts the core and server with `uiDir` = the CLI package's `dist/ui` (copied from `packages/ui/dist` at CLI build time), registers the instance, prints `Orthex running at <url>` and `Ctrl+C to stop`, and opens the browser with `open` unless `--no-open`.
    - On SIGINT/SIGTERM it unregisters, closes the server and exits 0.
  - **`orthex -p`:**
    - streams `formatEvent` to stdout;
    - asks permission on a TTY with readline (`Allow? [y]es / [n]o / [a]lways: `);
    - without a TTY and in `ask` mode, it answers `"no"` and exits 2 at the end;
    - prints `DEV GATE` on the first line when the gate is dev.
  - **`orthex config`:**
    - `show` prints the config with keys masked as `sk-…last4`;
    - `set provider|model|mode <value>` validates the value;
    - `set-key <provider>` reads the key from stdin (hidden on a TTY), never from argv.
  - **`login`, `logout`, `mcp`:**
    - `login` prints `Wallet login arrives in the next release. For development set ORTHEX_DEV_GATE=1.` and exits 0;
    - `logout` deletes `auth.json`;
    - `mcp` prints `MCP server arrives in a later release.` and exits 64.

- [ ] **Step 1: Write failing tests.**
  - `parseArgs`:
    - `[]` → ui, open true;
    - `["-p","fix it","--mode","auto-edit"]` → print;
    - `["--mode","yolo"]` → `UsageError`;
    - `["config","set-key","openai"]` → set-key.
  - `formatEvent`:
    - a `tool_end` ok → `"  ✓ edit a.ts (+1 −1)"`;
    - a diff line `+x` with color has the blue sequence;
    - the output never contains `\x1b[32m` or `\x1b[31m`.
  - **e2e** (spawn the built `dist/cli.js` with `ORTHEX_HOME` = temp, `ORTHEX_DEV_GATE=1`, and `ORTHEX_FAKE_MODEL` = a JSON file that edits `a.txt` and then says `"ok"`):
    - `-p "change a" --mode auto-edit` → exit 0, `a.txt` changed, stdout contains `✓ edit a.txt`;
    - the same with `--mode ask` and stdin not a TTY → exit 2, the file is unchanged;
    - without `ORTHEX_DEV_GATE` → exit 3.
- [ ] **Step 2:** Run `npm test -w orthex-code`. Expected: FAIL.
- [ ] **Step 3:** Install deps: `npm i -w orthex-code open@10 && npm i -D -w @orthex/ui vite@7`. Implement the CLI.
  - The CLI build script is `vite build` for the UI, then tsup, then copying `packages/ui/dist` to `packages/cli/dist/ui`.
  - `@orthex/core` is bundled into the CLI by tsup (`noExternal: ["@orthex/core"]`). The `ai`/provider packages, `ws`, `jose`, `diff`, `fast-glob` and `open` stay dependencies of `orthex-code`.
- [ ] **Step 4:** Run `npm run build -w orthex-code && npm test -w orthex-code`. Expected: PASS.
- [ ] **Step 5: Manual check.** In a scratch copy of a small project, run `ORTHEX_DEV_GATE=1 ORTHEX_FAKE_MODEL=<file> node packages/cli/dist/cli.js --no-open`. Open the printed url in the browser pane and check:
  - the CRT boots in orange;
  - the setup dialog appears (no key);
  - a typed prompt shows `YOU >`, `▶`/`✓` lines and the permission dialog;
  - `Y` applies the edit;
  - reloading the tab restores the transcript;
  - Ctrl+C removes the `instances/*.json` file.
- [ ] **Step 6:** Commit: `feat(cli): orthex binary, local UI build, print mode and config commands`.

### Task 13: Real-provider check, docs, final verification

**Files:**
- Create: `NOTES.md` (what part 1 is; how to run `orthex`, `-p` and config; env vars; dev gate; release blocker from spec §7; what's not built: login, MCP, desktop, landing rebrand)
- Modify: `packages/cli/package.json` (`"files": ["dist"]`, `"engines": {"node": ">=20.19"}`, keep `"private": true` until the release blocker is cleared)

- [ ] **Step 1:** Run the full suite: `npm test` (all workspaces) and `npx tsc --noEmit`. Expected: everything passes. Also run `npm run build`, in a scratch copy if a dev server is running.
- [ ] **Step 2: Real key check.** Only if the owner provides a key in their own shell; never paste it into chat or files. Run `ORTHEX_DEV_GATE=1 orthex -p "list the files in this folder and read package.json" --mode ask` in a small project with `ANTHROPIC_API_KEY` set, and expect exit 0 and a sensible answer. If no key is available, record "real-provider check not run" in `NOTES.md`.
- [ ] **Step 3:** Run `grep -rniE "fresco|frsc|ardor" packages --include=*.ts --include=*.html`. Expected: matches only in code comments that cite origin, never in user-facing strings.
- [ ] **Step 4:** Commit: `docs: Orthex part 1 notes and final checks`.
