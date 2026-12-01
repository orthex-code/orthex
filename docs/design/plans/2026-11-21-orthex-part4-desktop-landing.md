# Orthex Part 4: Desktop App + Landing Rebrand Implementation Plan


**Goal:**
- `Orthex.exe` (Electron) opens one CRT window per project folder, running the agent in-process. It stores keys with safeStorage, and `orthex mcp` uses it as the window when it is installed.
- The landing page is rebranded from Fresco to Orthex.

**Architecture:**
- The new workspace `apps/desktop` holds the Electron main process. It reuses `@orthex/core` (core, server, instances) and the local UI build from `packages/ui`.
- The core gains a `KeyStore` interface.
- The CLI's MCP `startLocal` prefers launching the desktop app.
- The landing work touches only `app/page.tsx`, `components/landing/*`, `lib/landing/content.ts` and the metadata/icons.

**Tech Stack:**
- Electron (latest stable), electron-builder (NSIS)
- tsup or esbuild for the main process
- Playwright `_electron` for the smoke test
- Next.js 15 for the landing
- vitest

**Spec:** `docs/design/specs/2026-11-20-orthex-design.md`. Read §5.2, §5.6, §7 and §10, and NOTES.md for how parts 1–3 build and run.

## Global Constraints

- **Brand and copy:**
  - Brand Orthex / $ORTHEX. No "Fresco", "$FRSC" or "Ardor" in user-facing strings anywhere in `app/`, `components/`, `lib/landing/`, `packages/` or `apps/`. Code comments that cite the origin are allowed.
  - Exact disclaimer: "Not financial advice. $ORTHEX carries no promise of value. Not affiliated with Robinhood Markets, Inc."
  - Colours: up/positive = `#7CC4FF`, down/negative = `#FF8466`, never green/red. The CRT orange is `#FF8C33`.
- **Window security** (every BrowserWindow):
  - `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, no preload.
  - Navigation is locked to that window's server origin.
  - `window.open` / new windows are denied and handed to `shell.openExternal` only for `https:`, or `http:` with a loopback host.
  - DevTools are disabled when `app.isPackaged`.
- **Folders:** the app refuses the home folder and filesystem roots, with the same rule as `orthex mcp` (reuse `isHomeOrRoot` / `resolveCwd` / `folderKey`; move them to core if needed). Each folder gets exactly one core.
- **Keys:** stored by the desktop app with `safeStorage` in `~/.orthex/desktop-keys.bin`. Never plaintext, never in `config.json`, never logged. Environment keys still take priority.
- **`desktop.json`:** `~/.orthex/desktop.json` holds `{ "exe": <absolute path>, "version": <string>, "lastFolder": <path|null> }`.
  - `orthex mcp` uses the desktop app only when `exe` exists and `ORTHEX_NO_DESKTOP` is not `1`.
  - It waits 20 s for a `desktop: true` instance for the folder, otherwise it falls back to the in-process core.
- **Packaging:**
  - NSIS, per-user, unsigned. Output goes to `apps/desktop/release/` (gitignored).
  - Agents build the installer but never run it. They smoke-test `win-unpacked/Orthex.exe` only.
- **Unchanged rules:**
  - Never change the logic of `renderer.ts`, `shaders.ts`, `intro.ts`, `world3d.ts`, `char-grid.ts`, or the landing's `ribbon.ts`, `edge-lens.ts`, `ascii-ring.ts` and `loop-scroll.ts`. Content and copy around them may change.
  - Never run `next build` inside the repo, because the owner's dev server may be on :3400; build in a scratchpad copy and delete it afterwards.
  - Disk space is tight (under 10 GB free). Clean up scratch builds.
  - No publish, no deploy.

## Review Focus

1. **The desktop window navigates to the wallet `/login` page or any external link.** It must open in the system browser, never inside the app window. Test in Task 3.
2. **The app launches twice with the same `--cwd`.** It focuses the existing window and does not start a second core. Test in Task 2.
3. **safeStorage is unavailable** (for example `isEncryptionAvailable()` returns false on some Linux setups). Key saving must refuse with a clear message rather than write plaintext. Test in Task 1/2.
4. **`orthex mcp` and the desktop app race.** `desktop.json` points to an exe that has been deleted or moved, or the app starts but never registers. MCP falls back within 20 s and does not hang. Test in Task 4.
5. **The landing still shows Fresco anywhere**, including metadata, OG tags, alt text and aria labels. A grep test fails on it. Test in Task 6.

---

### Task 1: KeyStore in core

**Files:**
- Create: `packages/core/src/keystore.ts`
- Modify: `packages/core/src/config.ts` (`resolveKey` consults the store), `packages/core/src/core.ts` (`OrthexCoreOptions.keyStore?`; `setKey` → `keyStore.set`)
- Test: `packages/core/test/keystore.test.ts`, `core.test.ts`

**Interfaces:**
- `interface KeyStore { get(p: ProviderId): string | undefined; set(p: ProviderId, key: string): void; has(p: ProviderId): boolean }`
- `configKeyStore(): KeyStore` is today's `config.json` behaviour and stays the default.
- `encryptedFileKeyStore(o: { file: string; encrypt(s: string): Buffer; decrypt(b: Buffer): string; available(): boolean }): KeyStore`
  - The file holds encrypted JSON `{ [provider]: key }`.
  - `set` throws `KeyStoreUnavailableError("Secure key storage is not available on this system.")` when `available()` is false.
  - `get` returns `undefined` when the file is missing or corrupt.
- `resolveKey(config, provider, store?)`: env first, then the store, then `config.keys` (legacy).
- `state().keySet` uses the same resolution.

- [ ] **Step 1: Write failing tests** with a fake encrypt/decrypt (for example base64-reversed), never real crypto:
  - a set/get round-trip, where the file content does not contain the key in plaintext;
  - unavailable → `set` throws, and nothing is written;
  - a corrupt file → `undefined`;
  - env wins over the store;
  - the core with the store: `setKey` writes to the store and not to `config.json`, and `keySet` is true;
  - the CLI default is unchanged (existing tests stay green).
- [ ] **Step 2:** Run the tests → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Core suite + tsc → PASS.
- [ ] **Step 5:** Commit `feat(core): pluggable key store with an encrypted-file store`.

### Task 2: Desktop main process

**Files:**
- Create: `apps/desktop/{package.json,tsconfig.json,tsup.config.ts,vitest.config.ts}`, `apps/desktop/src/main.ts` (Electron entry), `src/args.ts`, `src/folders.ts`, `src/session.ts`, `src/desktop-file.ts`, `src/keys.ts`
- Modify: root `package.json` (`"workspaces": ["packages/*","apps/*"]`), `.gitignore` (`apps/desktop/release/`, `apps/desktop/dist/`)
- Test: `apps/desktop/test/*.test.ts` (pure modules, without Electron)

**Interfaces:**
- `parseDesktopArgs(argv: string[]): { cwd?: string }` reads `--cwd <path>` or `--cwd=<path>` and ignores Electron/Chromium flags.
- `pickFolder(o: { argCwd?: string; desktopFile: DesktopFile | null; choose: () => Promise<string | null>; home?: string }): Promise<string | null>`
  - Order: argCwd → lastFolder → `choose`.
  - It returns a canonical path or null, and refuses home/root by returning null plus a reason via a callback.
- `class SessionManager` (main process):
  - `open(cwd): Promise<{ url: string }>` starts or reuses the core and server for `folderKey(cwd)` and registers with `desktop: true`.
  - `close(cwd)`, `closeAll()`, `list()`.
  - One per folder.
- `readDesktopFile()` / `writeDesktopFile(partial)` operate on `~/.orthex/desktop.json` (honour `ORTHEX_HOME`).
- `safeStorageKeyStore(safeStorage)` wraps `encryptedFileKeyStore` with Electron's safeStorage.
- `main.ts`:
  - `requestSingleInstanceLock`; `second-instance` → parse argv → open or focus the folder window.
  - Menu: File → Open Folder… (Ctrl+O), Quit; Help → Orthex notes (opens the NOTES or docs URL externally).
  - Window title `Orthex — <folder basename>`, background `#000`.
  - Writes `desktop.json` with `exe: process.execPath` (or the packaged exe) on ready.
  - Quit calls `closeAll` and unregisters.

- [ ] **Step 1: Write failing tests** for `args`, `folders` (order; home/root refused; canonical; last folder missing → picker), `desktop-file` (round trip; corrupt → null), and `SessionManager` with a fake core/server factory (two opens of the same folder in different spellings → one session; close unregisters).
- [ ] **Step 2:** Run the tests → FAIL.
- [ ] **Step 3:** Implement. Install `electron` as a devDependency of `orthex-desktop` (pin an exact version). The main bundle goes to `apps/desktop/dist/main.js` (CJS or ESM per the Electron version), with `@orthex/core` bundled. The UI build is copied from `packages/ui/dist` to `apps/desktop/dist/ui`, the same way the CLI does it.
- [ ] **Step 4:** Desktop tests + tsc → PASS; `npm run build -w orthex-desktop` succeeds.
- [ ] **Step 5:** Commit `feat(desktop): Electron main process with one window per folder`.

### Task 3: Window security + Electron smoke test

**Files:**
- Create: `apps/desktop/src/window.ts` (`createFolderWindow(url, folder)`, `isAllowedExternal(url): boolean`, the navigation guard)
- Test: `apps/desktop/test/window.test.ts` (pure URL rules), `apps/desktop/test/e2e.test.ts` (Playwright `_electron`)

- [ ] **Step 1: Write failing tests.**
  - Pure:
    - `isAllowedExternal("https://orthex.example/login?code=X")` → true;
    - `http://localhost:3000/login` → true;
    - `http://evil.example` → false;
    - `file:///C:/x`, `javascript:…` and `data:…` → false.
  - e2e:
    - Launch `apps/desktop/dist/main.js` with `electron` via Playwright `_electron.launch({ args: [main, "--cwd", tmpProject], env: { ORTHEX_HOME, ORTHEX_DEV_GATE: "1", ORTHEX_FAKE_MODEL } })`.
    - The first window's URL is `http://127.0.0.1:<port>/?token=…`.
    - The CRT has booted (`window.__orthex` exists).
    - Typing a prompt yields the fake answer in the transcript.
    - An instance file with `desktop: true` exists.
    - `window.open("https://example.com")` from the page creates no new BrowserWindow (stub `shell.openExternal` through an env test hook and assert it was called).
    - Navigating the window to `https://example.com` is blocked.
    - Close the app → the instance file is gone.
    - A second launch with the same `--cwd` while running → still one window and one instance.
- [ ] **Step 2:** Build, run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Desktop tests → PASS. Kill all Electron processes in teardown (process tree).
- [ ] **Step 5:** Commit `feat(desktop): locked-down windows and Electron smoke test`.

### Task 4: `orthex mcp` uses the desktop app

**Files:**
- Modify: `packages/cli/src/mcp.ts` (`startLocal` → `launchDesktop` when available), create `packages/cli/src/desktop-launch.ts`
- Test: `packages/cli/test/desktop-launch.test.ts`, `mcp.test.ts`

**Interfaces:**
- `launchDesktop(o: { cwd: string; desktopFile: DesktopFile | null; spawn?: typeof spawn; waitMs?: number = 20000; now?; sleep? }): Promise<{ ok: true } | { ok: false; reason: string }>`
  - Spawns `exe --cwd <cwd>` detached with ignored stdio and calls `unref`.
  - Polls `listInstances()` for `desktop: true` with a matching `folderKey`.
  - Gives up at `waitMs`.
- `mcp.ts`: when no instance exists and `ORTHEX_NO_DESKTOP !== "1"` and `desktop.json`'s `exe` exists, call `launchDesktop` and then attach. On `{ ok: false }`, fall back to the in-process core + browser, with one stderr line. Desktop-started cores are not owned by the MCP process: closing the host does not close the app, but it still interrupts its own turns.

- [ ] **Step 1: Write failing tests.**
  - `launchDesktop` with a fake spawn that writes an instance file after 300 ms → ok.
  - Never registers → `{ ok: false }` after `waitMs` (fake clock).
  - A missing exe → not attempted.
  - An MCP e2e with a fake "desktop" script: a node script that starts a core + server via `@orthex/core` and registers `desktop: true`, pointed to by `desktop.json`. `orthex_task` attaches to it, and the stderr notes "Opened Orthex desktop".
  - `ORTHEX_NO_DESKTOP=1` → in-process.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Rebuild the CLI; cli + core suites → PASS.
- [ ] **Step 5:** Commit `feat(cli): orthex mcp opens the desktop app when installed`.

### Task 5: Installer build

**Files:**
- Create: `apps/desktop/electron-builder.yml`, `apps/desktop/build/icon.png` (256×256 Orthex mark, rendered from `app/icon.svg` at build time by a small script, or committed)
- Modify: `apps/desktop/package.json` (`"dist": "electron-builder --win nsis"`)

- [ ] **Step 1:** Configure:
  - `appId com.orthex.desktop`, `productName Orthex`;
  - `nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true }`;
  - `files` = dist only;
  - `asar` on;
  - `extraMetadata.main` pointing at the bundled main;
  - no publish.
- [ ] **Step 2:** Run `npm run dist -w orthex-desktop`. Expected: `apps/desktop/release/Orthex Setup <ver>.exe` and `win-unpacked/Orthex.exe` exist. Do NOT run the installer.
- [ ] **Step 3:** Smoke `win-unpacked/Orthex.exe` with Playwright `_electron.launch({ executablePath })`, the same checks as the Task 3 e2e (boot, prompt, instance file, quit). Then delete `apps/desktop/release/` if disk space is under 5 GB, and say so.
- [ ] **Step 4:** Commit `build(desktop): NSIS installer config`.

### Task 6: Landing rebrand Fresco → Orthex

**Files:**
- Modify: `lib/landing/content.ts`, `components/landing/*.tsx`, `app/page.tsx`, `app/layout.tsx` (metadata/OG), `app/icon.svg` (Orthex "N" tube mark, orange on black), `public/images/landing/fresco-mark.svg` (stop referencing it; add `orthex-mark.svg`)
- Test: `tests/landing-brand.test.ts` (root vitest or a tiny node script run by `npm test`)

- [ ] **Step 1: Write a failing test.** Grep the rendered HTML of `/` (from a scratch `next build` + `next start`, or render the page modules) and the source files listed above. Expect:
  - no `/fresco|\$FRSC|ardor/i` in user-facing strings;
  - "Orthex" and "$ORTHEX" present;
  - the exact disclaimer present;
  - no `#00ff`/green or red price colours added.
- [ ] **Step 2: Rewrite the copy per spec §10.**
  - Keep every section and its motion, and keep text lengths close.
  - Tiers: Free web demo ($0) / Holder: CLI + desktop + MCP (`[MIN $ORTHEX]`) / plus two more cards repurposed (e.g. "Bring your own key", "Teams `[TBA]`").
  - Keep the DEMO labels.
  - CTA "Open the web demo" → `/terminal`. The "Get the CLI" link points to `#` with a note "private preview".
- [ ] **Step 3:** Root tsc, eslint (app, components, lib). Then a scratch-copy `next build` + `next start -p 3920` and a Playwright check at 1920 and 375: no console errors, the hero shows Orthex, `/terminal` is still reachable from the hero prompt. Delete the scratch copy.
- [ ] **Step 4:** Commit `feat(site): rebrand landing to Orthex`.

### Task 7: Docs + CLAUDE.md

**Files:**
- Modify: `NOTES.md` (Desktop section: build `npm run build -w orthex-desktop`, `npm run dist -w orthex-desktop`, unsigned/SmartScreen note, folders, keys via safeStorage, MCP uses the desktop app, `ORTHEX_NO_DESKTOP`, the §7 release blocker incl. landing shaders; "Not built yet" updated), `C:\Users\Administrator\Desktop\Dev\CLAUDE.md` (new dated top note per spec §10; older text marked historical, nothing deleted)

- [ ] **Step 1:** Write the docs. Every claim is checked against the code (env names, commands, paths).
- [ ] **Step 2: Full verification.**
  - `npm test` in all workspaces.
  - tsc for root + every package/app.
  - eslint (app, components, lib, packages/*/src, apps/desktop/src).
  - `npm run build -w orthex-code`, `npm run build -w orthex-desktop`.
  - `git status` shows no `.env.local` and no `release/`.
- [ ] **Step 3:** Commit `docs: desktop app, landing, project notes`. CLAUDE.md lives outside the repo, so mention its change in the report rather than committing it.
