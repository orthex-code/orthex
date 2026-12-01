# Orthex Part 3 — MCP Server Implementation Plan


**Goal:** `orthex mcp` is a stdio MCP server with two tools for Claude Code, Cursor and Claude Desktop:
- `orthex_task` runs a task in Orthex with the user's own key, shown live in the CRT window;
- `orthex_status` reports login, model, mode and instances.

**Architecture:**
- **Connection:** the MCP process attaches to a running Orthex core for the cwd over the existing localhost WebSocket protocol. If none is running, it starts one in-process and opens the CRT tab once.
- **New core pieces:** a per-turn `maxMode` cap and a Node WS client (`OrthexRemote`).
- **CLI:** the MCP server itself lives in `packages/cli`.

**Tech Stack:** Node ≥ 20.19, TypeScript, `@modelcontextprotocol/sdk` (stdio), `ws`, zod 4, vitest.

**Spec:** `docs/design/specs/2026-11-20-orthex-design.md` — read §5.2 (permission modes), §5.5 and §9. Read `NOTES.md` for how parts 1–2 build and run.

## Global Constraints

- **Permission cap:** MCP turns can never run in `full`. The effective mode is `stricter(maxMode, liveConfigMode)` with order `ask` < `auto-edit` < `full`, where stricter means lower. `orthex mcp` always sends `maxMode: "auto-edit"`.
- **Gate:** a valid holder JWT is required (`checkGate`). When locked, the tool error is exactly `"Orthex is locked. Run orthex login."`.
- **Busy:** when the core is already busy, the tool error is exactly `"Orthex is busy with another task. Try again when it finishes."`.
- **Permission wait:** if a request stays unanswered for 120 s, the tool returns exactly `Waiting for your permission in the Orthex window (<tool>: <summary>). The task keeps running; call orthex_status to see the result.`. It never auto-approves.
- **Progress:** one MCP progress notification per `tool_start` and per `tool_end` (message = summary), plus a heartbeat every 10 s, but only when the request carries a `progressToken`.
- **`cwd`:** must be absolute and an existing directory. The default is `process.cwd()` of the MCP server.
- **Secrets:** stdout of `orthex mcp` is the MCP channel, so nothing else may be written there. Logs go to stderr only. API keys, the local server token and JWTs never appear in tool results, progress or logs.
- **Unchanged:** never change the logic of `renderer.ts`, `shaders.ts`, `intro.ts`, `world3d.ts` or `char-grid.ts`. No npm publish.
- **Builds:** never run `next build` in the repo, because the owner's dev server may be on :3400.

## Review Focus

1. **The UI is in `/mode full` while an MCP task runs a command:** the command must still ask. Test in Task 1.
2. **The user closes the browser tab mid-task:** the task continues, and a later `orthex_status` shows the result. Test in Task 3.
3. **The host cancels the tool call** (MCP request cancelled): the turn is interrupted, not left running silently. Test in Task 3.
4. **A stale instance file whose pid was reused, or whose server is dead:** the MCP server falls back to starting its own core instead of hanging. Test in Task 2.
5. **Anything printed to stdout besides MCP frames** breaks the host. The test asserts that stdout contains only JSON-RPC lines. Test in Task 3.

---

### Task 1: Per-turn permission cap (`maxMode`)

**Files:**
- Modify: `packages/core/src/core.ts` (`prompt(text, opts?: { maxMode?: PermissionMode })`), `packages/core/src/server.ts` (`prompt` message accepts optional `maxMode` enum), `packages/core/src/permissions.ts` (export `stricterMode(a, b): PermissionMode`)
- Test: `packages/core/test/permissions.test.ts`, `core.test.ts`, `server.test.ts`

**Interfaces:**
- Produces:
  - `stricterMode(a: PermissionMode, b: PermissionMode): PermissionMode`.
  - `OrthexCore.prompt(text, { maxMode })`: the turn's `getMode` returns `stricterMode(maxMode, this.config.mode)` every time it is read, so it stays live.
  - WS `{type:"prompt", text, maxMode?}`.
  - `state()` gains `turnMaxMode: PermissionMode | null`, set while the turn runs, so the UI and status can show "MCP task".

- [ ] **Step 1: Write failing tests.**
  - `stricterMode` table: all 9 pairs.
  - Core: in `full` config with `maxMode "auto-edit"` and a fake model that runs a command, a `permission` event is emitted. Without `maxMode`, the same setup emits none.
  - Mid-turn `setMode("ask")` with `maxMode "auto-edit"`: the next edit asks.
  - Server: `{type:"prompt", text, maxMode:"auto-edit"}` reaches the core with the cap. `maxMode:"bogus"` gives an error message.
- [ ] **Step 2:** Run `npm test -w @orthex/core`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the core tests and tsc. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): per-turn permission cap for remote callers`.

### Task 2: `OrthexRemote` WS client and `ensureInstance`

**Files:**
- Create: `packages/core/src/remote.ts`
- Test: `packages/core/test/remote.test.ts`

**Interfaces:**
- **Produces `class OrthexRemote`:**
  - `static connect(o: { port: number; token: string; timeoutMs?: number = 5000 }): Promise<OrthexRemote>` connects to `ws://127.0.0.1:<port>/ws?token=…` with `Origin: http://127.0.0.1:<port>`, and resolves after the first `hello`.
  - `state(): CoreState`
  - `onEvent(fn): () => void`
  - `onLogin(fn)`
  - `prompt(text, maxMode?): void`
  - `answer(id, a)`
  - `interrupt()`
  - `close()`
  - `runTask(text, o: { maxMode; permissionTimeoutMs?: number = 120_000; onEvent?: (e: AgentEvent) => void; signal?: AbortSignal }): Promise<TaskResult>`
- **`TaskResult`:** `{ kind: "done"; reason: DoneReason; text: string; changed: string[]; commands: { summary: string; ok: boolean }[]; sessionId: string } | { kind: "waiting"; tool: string; summary: string } | { kind: "busy" } | { kind: "error"; message: string }`
  - `runTask` ends with `busy` if a server `error` says BusyError right after prompt.
  - It ends with `waiting` when a `permission` event stays unanswered for `permissionTimeoutMs`. The turn is left running.
  - On abort it sends `interrupt` and resolves `done(interrupted)`.
  - `text` is the concatenated `text` deltas.
  - `changed` holds the tool_end summaries of `edit`/`write` that were ok, deduped by path.
- **`ensureInstance(o: { cwd: string; openBrowser: (url: string) => void; startLocal: () => Promise<{ port: number; token: string; url: string; close(): Promise<void> }> }): Promise<{ remote: OrthexRemote; started: boolean; url: string; close(): Promise<void> }>`**
  - Tries `findInstance(cwd)`, then `OrthexRemote.connect`.
  - On a connect failure (dead server or pid reuse), it removes that instance file and falls back to `startLocal`.
  - When it starts a local core it calls `openBrowser` once.

- [ ] **Step 1: Write failing tests.** Use a real `startServer` with a fake-model core and `ORTHEX_DEV_GATE=1`.
  - connect gets `hello` state;
  - `runTask` with a text-only fake gives `done(stop)` with the text;
  - an edit in `full` config with `maxMode "auto-edit"` and no answer, with `permissionTimeoutMs: 200`, gives `waiting` with the tool and summary, and the core is still busy;
  - an edit approved via a second `OrthexRemote` `answer` gives `done`, with `changed` containing the path;
  - a command gives `commands[0].ok`;
  - a second `runTask` while busy gives `busy`;
  - abort gives an interrupt and `done(interrupted)`;
  - `ensureInstance` with a registered instance whose port is closed removes the stale file, calls `startLocal` and `openBrowser` once;
  - with a live instance it attaches and does not call `openBrowser`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the core suite and tsc. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): Node WS client and instance attach for remote callers`.

### Task 3: `orthex mcp` server

**Files:**
- Create: `packages/cli/src/mcp.ts`
- Modify: `packages/cli/src/cli.ts` (the `mcp` command runs the server and keeps the process alive), `packages/cli/package.json` (dependency `@modelcontextprotocol/sdk`)
- Test: `packages/cli/test/mcp.test.ts`

**Interfaces:**
- **`runMcp(o: { stdin; stdout; stderr; cwd: string; deps?: {...} }): Promise<void>`** uses `McpServer` and `StdioServerTransport` from the SDK. Server info: `{ name: "orthex", version: <package version> }`.
- **Tool `orthex_task`:**
  - Input `{ prompt: string (1..20000), cwd?: string }`.
  - Validates `cwd` (absolute + existing dir, else a tool error `"cwd must be an absolute path to an existing folder."`).
  - Runs `checkGate`. When locked, returns the locked message.
  - Calls `ensureInstance` (`startLocal` reuses the CLI's UI launch code, registering an instance with `desktop:false`, and `openBrowser` uses `open`), then `runTask` with `maxMode "auto-edit"`.
  - Maps the `onEvent` stream to progress notifications when a `progressToken` is present.
  - Links the MCP request's abort signal to `runTask`'s signal.
  - Formats the result:
    ```
    <final text>

    Files changed:
    - a.ts
    Commands run:
    - run npm test (exit 0)
    Session: <id>
    ```
    Sections are omitted when empty.
  - `waiting`, `busy` and `error` map to the exact global messages, with `isError: true` for busy, locked and error.
  - `done(max_steps|error|interrupted)` adds a first line: `Stopped: step limit reached.` / `Stopped: <error>` / `Stopped: interrupted.`.
- **Tool `orthex_status`:** no input. Returns lines:
  - `Login: HOLDER 0x12...abcd | LOCKED`
  - `Model: <provider>/<model> (key set|no key)`
  - `Mode: <mode>`
  - `Instances: <cwd> (busy|idle)` per instance
  - `Last task: <first 200 chars of the last result>`
- Process lifetime: the server runs until stdin closes. On exit it closes the remote and any core it started, and unregisters the instance.

- [ ] **Step 1: Write failing tests.** Use the SDK `Client` with `StdioClientTransport` spawning the built `dist/cli.js mcp`, with env `ORTHEX_HOME` temp, `ORTHEX_DEV_GATE=1`, `ORTHEX_FAKE_MODEL` file, and `--no-open` behaviour via env `ORTHEX_NO_OPEN=1` (support it).
  - `listTools` shows exactly `orthex_task` and `orthex_status`.
  - `orthex_task {prompt:"hi"}` returns the fake text.
  - A fake model that edits `a.txt` with the config mode `full` gives the `waiting` text after a short timeout (test env `ORTHEX_MCP_PERMISSION_TIMEOUT_MS=300`; support it).
  - `orthex_task` with relative cwd `"src"` gives the cwd error.
  - Without the dev gate it gives the locked message with `isError`.
  - `orthex_status` contains `Login: HOLDER` or `DEV`, and `Mode:`.
  - Progress notifications arrive when a `progressToken` is passed: at least one per tool summary.
  - Cancelling the request (`AbortSignal`) leads to the core reporting `done(interrupted)` (check via a second `orthex_status`, or the instance's state through `OrthexRemote`).
  - Closing the browser has no effect: no browser is involved, since `ORTHEX_NO_OPEN=1`.
  - The raw stdout of the child contains only JSON-RPC frames: every line parses as JSON with `"jsonrpc":"2.0"`.
- [ ] **Step 2:** Run `npm run build -w orthex-code && npm test -w orthex-code`. Expected: FAIL.
- [ ] **Step 3:** Implement. Install `@modelcontextprotocol/sdk` (latest 1.x).
- [ ] **Step 4:** Rebuild, then run the cli and core suites and tsc. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(cli): orthex mcp server with orthex_task and orthex_status`.

### Task 4: End-to-end with a real MCP host config + docs

**Files:**
- Modify: `NOTES.md` (MCP section), `README`-level snippet in NOTES only

- [ ] **Step 1: E2E in a scratch dir.**
  1. Write a minimal MCP client script with the SDK that spawns `node packages/cli/dist/cli.js mcp`, with `ORTHEX_DEV_GATE=1` and the fake model.
  2. Start a separate `orthex --no-open` for the same cwd first, then call `orthex_task` and verify it **attached**: the `orthex_status` instance list has one entry, and that UI server's WS sees the turn.
  3. Run again with no instance running and verify it **started** one, and that the instance file disappears when the MCP client closes.
  4. Record the commands and output.
- [ ] **Step 2: Docs.** NOTES "MCP (part 3)" gets:
  - `claude mcp add orthex -- node <abs path>/packages/cli/dist/cli.js mcp`, with PowerShell and bash examples;
  - a JSON snippet for Cursor and Claude Desktop (`"command": "node", "args": [".../cli.js","mcp"]`);
  - the tools, the auto-edit cap, the 120 s permission behaviour and `orthex_status`;
  - the note that a holder login (`orthex login`) is needed;
  - the env vars `ORTHEX_NO_OPEN` and `ORTHEX_MCP_PERMISSION_TIMEOUT_MS`.
- [ ] **Step 3: Full verification.** Run `npm test` (all workspaces), every tsc, eslint, and `npm run build -w orthex-code`.
- [ ] **Step 4:** Commit: `docs: MCP server usage`.
