# Browser Live Agent Implementation Plan


**Goal:** Holders press GO LIVE on `/terminal`, sign in with their wallet, and run the real Orthex agent loop inside the tab on in-memory files, with their own model key, no shell and no server compute.

**Architecture:** The core's `runTurn` moves into a Node-free module that takes its toolset as an argument. A new `@orthex/core/browser` entry adds an in-memory file system, memory tools, browser model factories, a pass check and a `BrowserAgent` session. `@orthex/ui` gets a `BrowserClient` (an `AgentClient`) the existing engine drives; `/terminal` builds it after the wallet login.

**Tech Stack:** TypeScript, AI SDK v5 (`ai`, `@ai-sdk/*`), `diff`, `picomatch`, `jose`, Next 15 (App Router), vitest.

**Spec:** `docs/design/specs/2026-11-21-browser-live-agent-design.md`

## Global Constraints

- Nothing under `packages/core/src/browser/` (and nothing it imports) may import a `node:` module, `fs`, `child_process`, `fast-glob` or `ws`.
- The model key stays in tab memory only: never `localStorage`, `sessionStorage`, a cookie or a request to the Orthex site.
- Providers in the browser: `anthropic`, `openai`, `google`, `openrouter`. `ollama` is refused with a clear message.
- No `run_command` tool in the browser; the system prompt says commands are not available and points to the CLI or desktop app.
- Workspace root shown to the model: `/project`. Paths that leave it are refused (same rule as the CLI).
- Open folder skips `node_modules`, `.git`, `dist`, `.next`, binary files and files over 200 KB; total cap 2 MB.
- Disclaimer and colour rules from `CLAUDE.md` stay (no green/red; up blue, down `#FF8466`).
- The CLI's behaviour does not change: every existing core, cli and ui test still passes.

## Review Focus

- A path like `../x`, `/etc/passwd` or `a/../../b` given to any memory tool → refused with the workspace error, nothing read or written. (Task 2)
- `edit_file` whose `old_string` occurs 0 or 2+ times → refused, file unchanged, same messages as the CLI tool. (Task 2)
- An expired or foreign-key pass → the turn ends `locked` with a message to press END and GO LIVE again; no model call. (Task 3)
- The holder picks Ollama or no key → a clear error event and `done: error`, never a request. (Task 3)
- Open folder with a huge repo → stops at the 2 MB cap and reports how many files were skipped, tab stays responsive. (Task 5)

---

### Task 1: Node-free agent loop

**Files:**
- Create: `packages/core/src/agent-loop.ts` (everything now in `agent.ts` except the Node defaults)
- Create: `packages/core/src/gate-verify.ts` (`verifyGateToken`, `TokenCheck`; jose + bundled key only)
- Modify: `packages/core/src/agent.ts` (re-export the loop; `runTurn` fills in the Node toolset), `packages/core/src/gate.ts` (import/re-export from `gate-verify.ts`), `packages/core/src/system-prompt.ts`
- Test: `packages/core/test/browser-imports.test.ts`, existing `agent.test.ts`, `gate.test.ts`

**Interfaces:**
- Produces: `export interface Toolset { forView(view: View): OrthexTool[]; relPath(root: string, p: string): string }`
- Produces: `runTurnWith(o: RunTurnOptions & { toolset: Toolset })` in `agent-loop.ts`; `runTurn(o: RunTurnOptions)` in `agent.ts` unchanged for callers.
- Produces: `intentSummary(name, input, root, relPath = identity)`, `redactKeys`, `describeModelError` exported from `agent-loop.ts` and re-exported by `agent.ts`.
- Produces: `buildSystemPrompt({ root, view, os, orthexMd?, shell?: boolean })`; `shell: false` makes the code view say "list, read, search, edit and write files" and adds the line `This session runs in the user's browser: there is no shell and no run_command tool. If the user needs a command run (tests, installs, git), say so and suggest the Orthex CLI or desktop app.`

- [ ] **Step 1: Write the import-graph test** `browser-imports.test.ts`: starting from `src/agent-loop.ts` and `src/gate-verify.ts`, follow relative imports recursively and assert no file imports `node:*`, `fs`, `path`, `os`, `child_process`, `fast-glob` or `ws`. (Later tasks add `src/browser/index.ts` to the start list.)
- [ ] **Step 2:** Run `npx vitest run test/browser-imports.test.ts` in `packages/core`. Expected: FAIL (files missing).
- [ ] **Step 3:** Move the loop into `agent-loop.ts` and the verifier into `gate-verify.ts` with the signatures above; add the `shell` option to `buildSystemPrompt` (default `true`, text above).
- [ ] **Step 4:** Run `npm test -w @orthex/core`. Expected: all pass, including the new test and an added `system-prompt` case for `shell: false`.
- [ ] **Step 5: Commit** `refactor(core): Node-free agent loop and pass verifier`

### Task 2: In-memory files and tools

**Files:**
- Create: `packages/core/src/browser/memory-fs.ts`, `packages/core/src/browser/tools.ts`, `packages/core/src/browser/sample-project.ts`
- Modify: `packages/core/package.json` (add `picomatch` and `@types/picomatch`)
- Test: `packages/core/test/browser-tools.test.ts`

**Interfaces:**
- Consumes: `Toolset`, `OrthexTool`, `ToolResult`, `PermissionDetail` (Task 1, `events.ts`).
- Produces: `class MemoryFs { constructor(files: Record<string, string>); normalize(p: string): string /* throws WorkspaceError */; list(pattern?: string): string[]; read(p: string): string | undefined; write(p: string, content: string): void; reset(files: Record<string, string>): void; changed(): string[]; patch(): string /* unified diff of every changed file vs as-loaded */ }`
- Produces: `memoryToolset(fs: MemoryFs): Toolset` with tools `list_files`, `read_file`, `search`, `edit_file`, `write_file`, `git_diff`; same names, input schemas, kinds and result wording as the CLI tools (`code` view: read + edit + write; `review`: read + `git_diff`; `read`: read only).
- Produces: `SAMPLE_PROJECT: Record<string, string>` = the four files of `infra/sandbox/sample-project` (package.json, README.md, src/date.js, test/date.test.js).

- [ ] **Step 1: Write failing tests:** `normalize` refuses `../x`, `/etc/passwd`, `a/../../b` and accepts `./src/date.js` → `src/date.js`; `list("src/**")` → `["src/date.js"]`; `search` finds `isLeapYear` with `path:line:` hits; `edit_file` with 0 or 2 matches is refused and leaves the file; an applied edit shows in `changed()` and in `patch()` as a `--- a/src/date.js` / `+++ b/src/date.js` hunk; `prepare` of `write_file` returns a diff detail; `SAMPLE_PROJECT` equals the files on disk in `infra/sandbox/sample-project`.
- [ ] **Step 2:** Run `npx vitest run test/browser-tools.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the three files (picomatch for globs, `createTwoFilesPatch` from `diff`); add `src/browser/tools.ts` to the import-graph test's start list.
- [ ] **Step 4:** Run `npm test -w @orthex/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): in-memory files and tools for the browser agent`

### Task 3: BrowserAgent and the `@orthex/core/browser` entry

**Files:**
- Create: `packages/core/src/browser/models.ts`, `packages/core/src/browser/agent.ts`, `packages/core/src/browser/index.ts`
- Modify: `packages/core/package.json` (`exports["./browser"] = { "types": "./src/browser/index.ts", "default": "./src/browser/index.ts" }`), `next.config.ts` (`transpilePackages` adds `@orthex/core`)
- Test: `packages/core/test/browser-agent.test.ts`

**Interfaces:**
- Consumes: `runTurnWith`, `buildSystemPrompt`, `PermissionGate`, `verifyGateToken`, `MemoryFs`, `memoryToolset`, `SAMPLE_PROJECT`.
- Produces: `createBrowserModel(provider: ProviderId, model: string, key: string): LanguageModel`; throws `Error("Ollama runs on your own machine and cannot be reached from this page. Use the Orthex CLI or desktop app for local models.")` for `ollama`. Anthropic sets header `anthropic-dangerous-direct-browser-access: true`; OpenRouter uses `https://openrouter.ai/api/v1`.
- Produces: `class BrowserAgent { constructor(o: { pass: string; files?: Record<string,string>; modelFactory?: (provider, model, key) => LanguageModel; now?: () => number }); state(): CoreState; onEvent(fn): () => void; onState(fn): () => void; prompt(text: string): Promise<void>; answerPermission(id, a): void; interrupt(): void; setView(v); setMode(m); setModel(provider, model); setKey(provider, key); clear(); loadFiles(files: Record<string,string>): void; changed(): string[]; patch(): string }`. State: `cwd: "/project"`, default provider/model = the CLI default (`anthropic`, `claude-sonnet-5-5`), `sessionId` random, `gate` from the pass.
- Produces from `index.ts`: everything above plus `MemoryFs`, `SAMPLE_PROJECT`, `memoryToolset`.

- [ ] **Step 1: Write failing tests** (fake model from `fake-model.ts`): a turn that calls `edit_file` in `ask` mode emits `permission`, waits, applies on `yes`, and `patch()` shows the edit; no key → `error` "No API key for anthropic…" + `done: error`, factory never called; `setModel("ollama", …)` then prompt → the Ollama message + `done: error`; expired pass and pass signed by another key → `done: locked`, factory never called; `interrupt()` mid-permission → `done: interrupted`; `setKey` never touches `globalThis.localStorage` (spy).
- [ ] **Step 2:** Run `npx vitest run test/browser-agent.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement; add `src/browser/index.ts` to the import-graph test's start list.
- [ ] **Step 4:** Run `npm test -w @orthex/core` and `npx tsc --noEmit` at the root. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `feat(core): BrowserAgent and the @orthex/core/browser entry`

### Task 4: BrowserClient in the UI

**Files:**
- Create: `packages/ui/src/browser-client.ts`
- Modify: `packages/ui/src/index.ts` (export), `packages/ui/package.json` (`@orthex/core` moves to `dependencies` if the bundler needs it)
- Test: `packages/ui/test/browser-client.test.ts`

**Interfaces:**
- Consumes: `BrowserAgent` (Task 3).
- Produces: `class BrowserClient implements AgentClient { readonly acceptsKeys = true; readonly keyNote = "Live in your browser: the key stays in this tab's memory and goes only to your provider."; constructor(agent: BrowserAgent); loadFiles(files): void; changed(): string[]; patch(): string }`. `sessions()` resolves `[]`; `resume` is a no-op; `login()` emits `login failed` "You are signed in for this live session."; `clear()` emits reset and clears the agent.

- [ ] **Step 1: Write failing tests:** `connect()` emits reset then the agent's state; `prompt` → agent events reach `onEvent`; `answer` reaches `answerPermission`; `set({provider, model})` and `setKey` update `state().keySet`.
- [ ] **Step 2:** Run `npx vitest run test/browser-client.test.ts` in `packages/ui`. Expected: FAIL.
- [ ] **Step 3:** Implement as a thin adapter over `BrowserAgent`.
- [ ] **Step 4:** Run `npm test -w @orthex/ui`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): BrowserClient for the live agent in the browser`

### Task 5: GO LIVE in the browser on /terminal

**Files:**
- Modify: `app/terminal/page.tsx`, `app/terminal/live-panel.tsx`, `app/terminal/live-session.ts`
- Create: `app/terminal/folder.ts` (`readFolder(files: FileList): Promise<{ files: Record<string,string>; skipped: number; truncated: boolean }>`, caps from Global Constraints)
- Test: `tests/folder.test.mjs` is not possible without a DOM; cover `readFolder`'s filter with a pure helper `keepFile(path: string, size: number, total: number): boolean` exported from `folder.ts` and tested from `packages/ui`-style vitest in `app/terminal/folder.test.ts` run by the root (`npx vitest run app/terminal`).

**Interfaces:**
- Consumes: `walletLogin` (existing), `BrowserAgent`, `BrowserClient`.
- Produces: `/terminal` live state `{ client: BrowserClient; jwt: string }`; bar `LIVE · IN YOUR BROWSER` + `OPEN FOLDER` + `DOWNLOAD CHANGES` + `END`. `LivePanel.onLive(jwt)` replaces the `/api/sandbox` call. END reloads the page (the key and files go with it). GO LIVE no longer waits for `/api/sandbox` to say `enabled`: it is always shown (the browser mode needs no server).

- [ ] **Step 1: Write failing tests** for `keepFile`: rejects `node_modules/x.js`, `.git/HEAD`, `dist/a.js`, `.next/a.js`, `a.png`, a 300 KB file, anything once `total` passes 2 MB; accepts `src/a.ts`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement `folder.ts`; wire the page and panel. Panel copy: "Runs the real Orthex agent in this tab, on a sample project or a folder you open. Your key goes only to your provider and is gone when you close the tab. It can read and edit files but cannot run commands: use the CLI or desktop app for that." Download writes `orthex-changes.patch`.
- [ ] **Step 4:** Run the tests, `npx tsc --noEmit`, `npm run test:brand`. Then in the browser pane with a throwaway test wallet and `ORTHEX_GATE_FAKE_BALANCE`: GO LIVE → key dialog shows the keyNote; Open folder loads files; with a fake OpenRouter key a prompt ends in a provider error event, not a crash. Expected: all pass, screenshots of each state.
- [ ] **Step 5: Commit** `feat(web): GO LIVE runs the agent in the browser`

### Task 6: Copy, notes and deploy

**Files:**
- Modify: `lib/landing/whitepaper.ts` (sandbox lines → "live in your browser" and "cannot run commands"), `lib/landing/content.ts` if it mentions cloud sandboxes, `NOTES.md`, `infra/deploy/README.md`, the spec's status line.

- [ ] **Step 1:** Update the copy; run `npm test` (all workspaces + brand). Expected: PASS.
- [ ] **Step 2:** Build (`npm run build`), stage and upload as in `infra/deploy/README.md`, run `install-release.sh`. Expected: `orthex-web` active, `https://orthex.codes/terminal` 200, GO LIVE visible without `ORTHEX_SANDBOX_DRIVER`.
- [ ] **Step 3: Commit** `docs: live agent in the browser` and push.
