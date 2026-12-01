# Orthex notes

## What part 1 is

Orthex is a bring-your-own-key AI coding agent. It runs in your project folder and shows an orange CRT terminal UI in the browser.

Part 1 is the core, the CLI and the UI. Code lives in `packages/`:

- `packages/core` (`@orthex/core`): agent loop, tools, providers, sessions, permissions.
- `packages/ui` (`@orthex/ui`): the CRT terminal screens (Vite build).
- `packages/cli` (`orthex-code`): the `orthex` binary. It serves the UI on localhost and talks to it over a websocket.

The Next.js website (the Orthex landing, `/terminal` web demo and `/login`) lives in the repo root and is separate. `npm run test:brand` (part of the root `npm test`) checks the site copy for the old brand and the Orthex mark; set `ORTHEX_BRAND_HTML=<saved HTML of />` to also check a rendered page.

## Build and run

    npm install
    npm run build -w orthex-code
    node packages/cli/dist/cli.js

To get a `orthex` command on your PATH, link the workspace package (do not use `npx orthex`: the npm name `orthex` belongs to someone else's package):

    npm link -w orthex-code
    orthex

Usage:

    orthex                          start in this folder, open the UI in the browser
    orthex -p "your prompt"         run one prompt, print the result, then exit
    orthex config show
    orthex config set provider|model|mode <value>
    orthex config set-key <provider>    (reads the key from stdin)

Flags (apply to this run only, never saved): `--mode ask|auto-edit|full`, `--provider <p> --model <id>` (give both together), `--port <n>`, `--no-open`.

In `full` mode nothing asks: `orthex` and `orthex -p` print a warning on stderr at start, and the UI shows one. Orthex also warns when started in your home folder. The file tools never open Orthex's own folder (`~/.orthex` or `ORTHEX_HOME`), even when it is inside the workspace. In `auto-edit` mode, edits under `.git/` still ask.

Long tool output (over 30,000 characters) keeps its first 8,000 and last 20,000 characters, with a note saying how many were omitted.

Providers: anthropic, openai, google, openrouter, ollama.

Exit codes for `-p`: 0 done, 1 error (also step limit or interrupted), 2 refused, 3 locked, 64 usage.

`orthex login [--no-open]` signs in with a wallet (see "Wallet login (part 2)" below); `orthex logout` forgets it. `orthex mcp` runs the MCP server (see "MCP (part 3)" below).

Slash commands in the UI: `/key`, `/model`, `/mode`, `/view`, `/sessions`, `/help`, `/clear`, `/login`, `/quit`.

## Environment variables

- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY`: provider keys (ollama needs none).
- `ORTHEX_HOME`: data folder. Default `~/.orthex`.
- `ORTHEX_DEV_GATE=1`: dev gate, see below.
- `ORTHEX_SITE_URL`: the site `orthex login` and `/login` talk to. Default `http://localhost:3000`. Must be https, except http on `localhost`, `127.0.0.1` or `[::1]`. The CLI builds the login link from it (it ignores any link the site sends), so its host must equal the server's `APP_DOMAIN`.
- `ORTHEX_GATE_PUBLIC_KEY`: overrides the bundled gate public key (SPKI PEM, `\n` escapes accepted). For development and tests.
- `ORTHEX_FAKE_MODEL`: use a fake model instead of a real provider. For tests and demos only.

## Dev gate

Without a wallet login Orthex is locked. The dev gate still works for offline development (no site, no wallet, no chain): set `ORTHEX_DEV_GATE=1`, for example:

    ORTHEX_DEV_GATE=1 node packages/cli/dist/cli.js                 # bash
    $env:ORTHEX_DEV_GATE=1; node packages/cli/dist/cli.js           # PowerShell

`orthex -p` prints DEV GATE on stderr when the dev gate is on. Without it, `orthex -p` exits with code 3 (locked). Plain `orthex` still starts, but the UI shows LOCKED and every prompt is refused.

## Wallet login (part 2)

`orthex login` (or `/login` in the UI) asks the site for a code and prints it with the page address `<ORTHEX_SITE_URL>/login?code=XXXX-XXXX`, then opens that page (not with `--no-open`). On the page you connect a browser wallet (MetaMask, Rabby; injected wallets only, no WalletConnect yet) and sign a sign-in message. Signing costs no gas and sends no transaction. The site checks the signature and the wallet's $ORTHEX balance (or the allowlist) and gives the CLI a token that lasts 24 hours. The CLI stores it in `auth.json`. The site only sees the wallet address, the signed message and the code: never prompts, code or API keys.

`orthex login` exits 0 when approved and 1 when denied, expired or on a network error (the reason is on stderr). In the UI the ACCESS row then reads `HOLDER 0x12...abcd`. `orthex logout` deletes `auth.json`.

### 1. Generate the gate key pair

The site signs tokens with a private key; the CLI checks them with the matching public key, bundled at build time. Both must be one pair.

    node scripts/gen-gate-key.mjs              # bash and PowerShell
    node scripts/gen-gate-key.mjs --force      # replace an existing key

- The public key goes to `packages/core/src/gate-public-key.ts`. It is safe to commit. Rebuild the CLI after a change (`npm run build -w orthex-code`).
- The private key goes to `.env.local` as `ORTHEX_GATE_PRIVATE_KEY`. It is never printed. `.env.local` is gitignored: never commit it. On a server, put the same value in the server's environment.
- The script refuses to overwrite an existing key. `--force` replaces it: every token already issued stops working, and every CLI needs a rebuild with the new public key.
- `--root <dir>` writes into another checkout (for example a scratch copy) instead of this one.

### 2. Server environment

All names, with comments, are in `.env.example`. Copy it to `.env.local` (development) or set them in the server's environment.

- `ORTHEX_GATE_PRIVATE_KEY`: PKCS8 PEM from the script. Without it every `/api/device/*` call answers 500 "Login is not configured".
- `APP_DOMAIN`: the SIWE domain, i.e. the host the login page is served on, without scheme (for example `orthex.example`; include the port if it is not 443). The sign-in message must name it. The CLI builds the login link from its own `ORTHEX_SITE_URL`, so that URL's host must equal `APP_DOMAIN` exactly, port included; otherwise wallets warn that the message is for another site.
- `ORTHEX_CHAIN_ID` (default 46630): the chain id in the sign-in message (the page takes it from the `/api/device/nonce` answer) and in the token. `NEXT_PUBLIC_ORTHEX_CHAIN_ID` only feeds the page's wagmi chain entry for the wallet connection (read at `next build`); keep them equal.
- `ORTHEX_RPC_URL`: Robinhood Chain JSON-RPC, for the balance check and the smart-contract wallet (ERC-1271) fallback.
- `ORTHEX_TOKEN_ADDRESS`: the $ORTHEX contract. Empty means the token is not live: only `GATE_ALLOWLIST` wallets pass, everyone else gets "$ORTHEX is not live yet."
- `ORTHEX_MIN_HOLD`: minimum holding in whole tokens (default 25000).
- `GATE_ALLOWLIST`: comma-separated wallets that pass without holding the token.
- `ORTHEX_GATE_FAKE_BALANCE`: development only. Pretends every wallet holds this many whole tokens. Refused (and logged once) when `NODE_ENV=production`, so `next start` ignores it.
- `TRUST_CF_IP` / `TRUST_PROXY_IP`: which header gives the client IP for the rate limits, see below.

### 3. Try it locally (fake balance)

Put the key in `.env.local` (step 1) and add `ORTHEX_GATE_FAKE_BALANCE=30000` to it, then start the site with `npm run dev` (a running dev server must be restarted to read `.env.local` changes). In development `APP_DOMAIN` may stay empty: the request's Host header is used instead. Then, in another terminal (use the port the site runs on):

    ORTHEX_SITE_URL=http://localhost:3000 node packages/cli/dist/cli.js login              # bash
    $env:ORTHEX_SITE_URL="http://localhost:3000"; node packages/cli/dist/cli.js login      # PowerShell

    ORTHEX_SITE_URL=http://localhost:3000 node packages/cli/dist/cli.js                    # bash: UI, then type /login
    $env:ORTHEX_SITE_URL="http://localhost:3000"; node packages/cli/dist/cli.js            # PowerShell

`ORTHEX_GATE_FAKE_BALANCE=10` shows the denied path ("This wallet holds less than 25000 $ORTHEX.").

### 4. Production requirements

- `APP_DOMAIN` must be set. Without it the login endpoints answer 500. It must equal the host of the `ORTHEX_SITE_URL` the CLI uses.
- Serve the site over https. The CLI refuses an http site address except `localhost`, `127.0.0.1` and `[::1]`.
- Set `TRUST_CF_IP=true` only when the origin accepts traffic from Cloudflare alone (uses `CF-Connecting-IP`), or `TRUST_PROXY_IP=true` only when nginx in front sets `X-Real-IP`. With neither, all clients share one rate-limit bucket and a warning is logged once.
- Run a single server process: login codes live in memory.
- `/login` and `/api/device/*` are sent with `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY` (set in `next.config.ts`), so no other site can frame the signing page.
- `ORTHEX_GATE_FAKE_BALANCE` has no effect in production.

### 5. Before deploying

- Regenerate the key pair for production with `node scripts/gen-gate-key.mjs --force`, put the new private key only in the server's environment, and rebuild the CLI (`npm run build -w orthex-code`) so it bundles the new public key. A CLI whose bundled key does not match the site refuses the site's tokens ("does not match this Orthex build's gate key") and keeps any existing login.
- Before distributing the CLI, change its default `ORTHEX_SITE_URL` (in `packages/core/src/login.ts`, `siteUrl()`) from `http://localhost:3000` to the production https site.
- Set `APP_DOMAIN` to the site's host (the host of that `ORTHEX_SITE_URL`, port included if not 443).
- Set the one `TRUST_*` header option that matches the real proxy (`TRUST_CF_IP` behind Cloudflare only, `TRUST_PROXY_IP` behind nginx setting `X-Real-IP`), and neither otherwise.
- Run one server process (codes, nonces and rate limits live in memory).
- Run the live-chain check (token balance read and ERC-1271 fallback) from the VPS: the Robinhood RPC may be blocked from a local machine.
- Before a public launch: bucket IPv6 clients by /64 in the rate limiter, and cap the size of the limiter maps.

### 6. What has been tested

- Fake chain only. On 2026-11-20 the whole login ran end to end in a scratch copy with a fake injected wallet: `next dev` with `ORTHEX_GATE_FAKE_BALANCE=30000` (approved: `orthex login` exits 0, then `orthex -p` runs without `ORTHEX_DEV_GATE`; the UI's `/login` turns ACCESS into `HOLDER 0x...` and a prompt runs), with `ORTHEX_GATE_FAKE_BALANCE=10` (denied: exit 1 with "holds less than", `orthex -p` exits 3), and `next build` + `next start` with `GATE_ALLOWLIST` (approved).
- The live chain check has not been run: no $ORTHEX (or test) token exists yet, so the `ORTHEX_TOKEN_ADDRESS` + `ORTHEX_RPC_URL` balance read and the ERC-1271 fallback are untested against a real chain. The Robinhood RPC was unreachable from the owner's machine through the ISP's DNS: run that check from the VPS, or with DNS set to 1.1.1.1.

## MCP (part 3)

`orthex mcp` is an MCP server on stdio. A coding host (Claude Code, Cursor, Claude Desktop) can hand a task to Orthex and get back its reply, the files it changed and the commands it ran. It needs a holder login first: run `orthex login` once (or set `ORTHEX_DEV_GATE=1` for local development). Without a login `orthex_task` answers "Orthex is locked. Run orthex login." and `orthex_status` reports `Login: LOCKED`.

Build the CLI first (`npm run build -w orthex-code`), then register it. Use the absolute path of `packages/cli/dist/cli.js`. A forward-slash path such as `C:/path/to/aiagent/packages/cli/dist/cli.js` works in bash, PowerShell, cmd and JSON alike.

Claude Code (`-e KEY=value` options go before the server name, the command after `--`):

```bash
claude mcp add orthex -- node C:/path/to/aiagent/packages/cli/dist/cli.js mcp
# local development, with the dev gate and no browser:
claude mcp add -e ORTHEX_DEV_GATE=1 -e ORTHEX_NO_OPEN=1 orthex -- node C:/path/to/aiagent/packages/cli/dist/cli.js mcp
```

Cursor (`~/.cursor/mcp.json`) and Claude Desktop (`claude_desktop_config.json`). Environment variables go in an `env` block (leave it out when you are logged in with `orthex login`):

```json
{
  "mcpServers": {
    "orthex": {
      "command": "node",
      "args": ["C:/path/to/aiagent/packages/cli/dist/cli.js", "mcp"],
      "env": { "ORTHEX_DEV_GATE": "1" }
    }
  }
}
```

Environment through hosts:

- A host starts `orthex mcp` with its own environment, which may not include your shell's variables. Pass what Orthex needs explicitly (`-e` in Claude Code, `env` in JSON).
- Model keys (`ANTHROPIC_API_KEY` and the others) may not reach Orthex either. Store the key once with `orthex config set-key <provider>`, or put it in the host's env for the server.
- When `orthex_task` attaches to a Orthex you already started, that process checks the login with its own environment: start it with `ORTHEX_DEV_GATE=1` too when you use the dev gate.
- Cursor and Claude Desktop do not start the server in your project folder, so the default `cwd` is not your project: always pass `cwd` there.

Tools:

- `orthex_task(prompt, cwd?)`: runs one task in the project folder `cwd` (absolute path, default: the folder the MCP server runs in). If a Orthex is already running for that folder (for example `orthex` in a terminal, or the desktop app), the task runs there and you can watch it in its window. Otherwise the MCP server starts one itself, registers it, and stops it when the host disconnects. It never starts one in your home folder or a drive root ("Refusing to start Orthex in your home folder or a drive root. Pass the project folder as cwd."); attaching to a Orthex you started there yourself is allowed. Returns the reply, the files changed, the commands run and the session id. A turn that fails on a model error comes back as a tool error starting with "Stopped:"; interrupted and step-limit turns are normal results with a "Stopped:" line.
- `orthex_status`: the login (LOCKED, DEV or HOLDER with a short wallet), model, permission mode, running instances and the result of the last task (whole, up to 10 000 characters, then "[…truncated]").

Permissions: a task never runs above `auto-edit`, whatever mode is set in Orthex. `full` is capped to `auto-edit`, and commands still ask. A capped turn ignores "always" approvals, so they are not remembered; the Orthex window then shows the mode with an MCP tag and offers only YES and NO. Approvals are given in the Orthex window. If nobody answers within 120 seconds, `orthex_task` returns "Waiting for your permission in the Orthex window ..." and the task keeps running. Approve or deny it in the window, then call `orthex_status` to read the result under "Last task".

If the host disconnects (or cancels the call), the turn that the MCP call started is interrupted. When `orthex_task` attached to a Orthex you started, turns started from that Orthex window are never touched. When the MCP server started the Orthex itself, closing the host closes that Orthex, which interrupts any turn on it, also one started from its window. A second `orthex_task` for a folder that is busy answers "Orthex is busy with another task. Try again when it finishes."

Host timeouts: a host may cancel a long call, which interrupts the task. Claude Code waits `MCP_TOOL_TIMEOUT` milliseconds for a tool (set it in the environment Claude Code starts with, for example `MCP_TOOL_TIMEOUT=600000`). Other hosts built on the TypeScript MCP SDK cancel after 60 seconds unless they reset the timeout on progress (`resetTimeoutOnProgress`; Orthex sends progress at least every 10 seconds when the host asks for it). Keep `ORTHEX_MCP_PERMISSION_TIMEOUT_MS` below the host timeout so an unanswered permission returns "waiting" instead of being cancelled.

Environment variables:

- `ORTHEX_NO_OPEN=1`: do not open a browser when the MCP server starts a Orthex.
- `ORTHEX_MCP_PERMISSION_TIMEOUT_MS`: how long a task waits for a permission answer before returning "waiting". Default 120000. A value that is not a positive whole number falls back to 120000 (120 s), with one line on stderr.

Try it once by hand (Claude Code):

1. `npm run build -w orthex-code`, then `claude mcp add -e ORTHEX_DEV_GATE=1 orthex -- node C:/path/to/aiagent/packages/cli/dist/cli.js mcp` (or log in with `orthex login` and leave out `-e ORTHEX_DEV_GATE=1`).
2. Start Claude Code in a project folder; `/mcp` should list `orthex` as connected.
3. Ask Claude to use `orthex_task` for something that runs a command, for example "use orthex_task to run the tests".
4. A browser tab opens with the Orthex CRT window (unless `ORTHEX_NO_OPEN=1`); watch the turn there. The MODE row shows the MCP tag.
5. Approve the command with Y in that window (only Y and N are offered).
6. Claude Code receives the reply, the files changed and the commands run. `orthex_status` shows the same result under "Last task".

Checked end to end (scratch folders, dev gate, fake model, a real stdio MCP client): with `orthex --no-open` already running in the folder, `orthex_task` attached (one instance file, owned by that process, whose WebSocket saw the prompt and the reply); with nothing running, `orthex_task` started one (`instances/<pid>-<port>.json` appeared) and the file was gone after the client closed.

## Where data lives

Under `~/.orthex` (or `ORTHEX_HOME`):

- `config.json`: provider, model, mode.
- `sessions/`: saved sessions.
- `instances/`: running instances.
- `auth.json`: the wallet login token from `orthex login` (file mode 0600).

## Publishing to npm

`packages/cli` publishes as `orthex-code` (command `orthex`; license `UNLICENSED`). The tarball holds `dist/cli.js`, `dist/ui/` and `README.md`, without source maps. The CLI bundles `@orthex/core` from source, so only `orthex-code` is published.

    npm run build -w orthex-code
    npm test -w orthex-code
    npm pack --dry-run -w orthex-code     check the file list
    npm publish -w orthex-code            needs `npm login` first

MCP registry: `packages/cli/server.json` lists the server as `io.github.orthex-code/orthex-mcp` (GitHub account `orthex-code`). It must match `mcpName` in `packages/cli/package.json`, and its `version` and the package `version` must match the npm version. Publish npm first, then `mcp-publisher login github` (as `orthex-code`) and `mcp-publisher publish` from `packages/cli`.

0.1.0 is an early preview: the login site is not deployed and `ORTHEX_SITE_URL` still defaults to `http://localhost:3000`, so only the dev gate unlocks it. Once the site is live, change that default in `packages/core/src/login.ts`, bump the version and publish again.

## Desktop app (part 4)

`apps/desktop` (`orthex-desktop`) is the CRT terminal in its own Electron window, one window per project folder. It runs the same core and server as the CLI in its own process; the window only shows that folder's local server.

Build and run:

    npm run build -w orthex-desktop       builds @orthex/ui, bundles the app into apps/desktop/dist
    npm run start -w orthex-desktop       start it (electron .)
    npm run dist -w orthex-desktop        builds first, then the Windows installer
    npm run smoke:packaged -w orthex-desktop    smoke test of the packaged app
    npm test -w orthex-desktop            unit tests only (no Electron, no build needed)
    npm run test:e2e -w orthex-desktop    builds first, then the Electron smoke test (needs a display)

The root `npm test` runs only the desktop unit tests. The Electron smoke test (`test/e2e.test.ts`) runs through `test:e2e`; it skips, with the reason in the suite name, when `apps/desktop/dist/main.js` is missing or `ORTHEX_SKIP_E2E=1` is set (for a machine without a display).

Installing: `electron` 45.4.1 has no install script, so `npm install` (root, site-only or CI) never downloads the Electron binary, and `ELECTRON_SKIP_BINARY_DOWNLOAD` is not needed (this version does not read it). The binary (about 100 MB) is downloaded the first time something resolves the `electron` package: `npm run start`, `npm run test:e2e` (`npx install-electron --no` does it ahead of time). `npm run dist` downloads its own copy through electron-builder's cache.

The installer is a per-user NSIS `Orthex Setup <version>.exe`, written to `apps/desktop/release/` (gitignored, never commit it). It is **unsigned**: Windows SmartScreen warns on it until a code-signing certificate exists.

Auto-update (`src/updates.ts`, electron-updater): packaged builds check GitHub Releases of `orthex-code/orthex` (the `publish` block in `electron-builder.yml`) a moment after the first window opens. A newer version downloads by itself, and its sha512 from `latest.yml` is checked. When it is ready a dialog offers Restart now or Later; Later installs it on the next quit. Help → Check for Updates… checks by hand and reports the result. Background failures (offline, no release yet) stay silent. `ORTHEX_NO_UPDATE=1` turns it off. Unpackaged runs never check. The builds are unsigned, so there is no publisher-signature check, only the hash.

Releasing a desktop version: bump `version` in `apps/desktop/package.json`, then `GH_TOKEN=<token with repo scope> npm run release -w orthex-desktop`. It builds and uploads `Orthex Setup <version>.exe`, its `.blockmap` and `latest.yml` to the release `v<version>` (electron-builder creates it, or fills a draft with that tag). Installed apps pick it up on their next start. `npm run dist` builds without uploading.

v0.1.0 was released on 2026-11-21 (repo `orthex-code/orthex`, public, default branch `main`; local `master` tracks `origin/main`). Its upload failed with `ECONNRESET` after the build, leaving the release with no files and no `latest.yml` written. The fix was to copy the files to dashed names (`Orthex-Setup-<v>.exe` and `.exe.blockmap`, the names `latest.yml` points to), write `latest.yml` by hand (`version`, `files[0].url/sha512/size`, `path`, `sha512`, `releaseDate`, with sha512 = base64 of the binary SHA-512), and run `gh release upload v<v> … --clobber`.

Testing an update without installing: run `electron-builder --win dir --publish never -c.extraMetadata.version=0.0.9 -c.directories.output=release-test`, then copy `resources/app-update.yml` from an NSIS build (the `dir` target doesn't write one). Launch it with `ORTHEX_DEV_GATE=1` and `--cwd=<folder>`; the check only runs once a window is open, and a bare folder argument just shows the picker. The update lands in `%LOCALAPPDATA%\orthex-desktop-updater\pending\` and is renamed from `temp-…` only after the sha512 check passes. Then force-kill the app. Don't click Restart now, and don't quit normally, because that installs. Delete that folder afterwards. On 2026-11-21 the 0.0.9 build found v0.1.0 in 5 s and finished the verified download in about 3 minutes.

Folders:

- `--cwd=<folder>` opens that folder (relative paths resolve against where you launched it). Without it the app opens the last folder it used, and if there is none, or it is gone, a folder picker. A `--cwd` that is refused opens the picker.
- One window per folder. Launching again for a folder that is already open focuses its window.
- A folder that another Orthex already serves (the CLI, MCP, another process) is refused: "This folder is already open in Orthex". At startup (the last folder or `--cwd`) the message is followed by the folder picker; the app quits only if you cancel the picker with no window open. Picking the same folder again is refused again.
- Your home folder and drive roots are refused, like in `orthex mcp`.

API keys: set in the app, they are encrypted with the OS (Electron `safeStorage`, DPAPI on Windows) in `~/.orthex/desktop-keys.bin` (`ORTHEX_HOME` if set). If encryption is not available the keys are not stored. If that file exists but cannot be read or decrypted (for example after moving it to another Windows user), saving a key fails with an error and the file is left as it is, so keys for other providers are never lost; delete the file to start over.

Where the app finds a key, first match wins:

1. The environment (`ANTHROPIC_API_KEY` and the others). The app gets the environment of whatever started it, so keys a launcher such as `orthex mcp` passes through override the keys stored in the app. Starting the app from the Start menu uses your user environment.
2. The app's own encrypted store (`desktop-keys.bin`).
3. Legacy keys in `~/.orthex/config.json` (set with `orthex config set-key`), read but never written by the app.

`orthex mcp`'s in-process fallback core (when the desktop app is not used) reads keys from the environment and `config.json` only: it cannot read the app's `safeStorage` keys.

Window security: isolated and sandboxed, no Node, no preload, no webviews. Every permission request and check is denied (set once on the session). A navigation of the window (or of any frame) away from the server's origin is blocked: it stays on the page and nothing opens. `window.open` and links that open a new window are denied as windows; when their URL is https, or http on localhost, 127.0.0.1 or [::1], it is opened in the system browser, and anything else is dropped. The local server's CSP has `frame-ancestors 'none'; frame-src 'none'`. DevTools only in unpackaged runs. The packaged binary has Electron fuses on: `runAsNode` and `NODE_OPTIONS` off, no `--inspect`, load only from the asar, asar integrity check, cookie encryption, no extra `file://` privileges.

`--remote-debugging-port` still works on the packaged app (no fuse turns it off). It exposes only the renderer (the CRT page and its server token) to processes of the same user on that machine, never the main process, so API keys never reach it. This is accepted: anything running as the same user can already read that user's files.

`orthex mcp` and the desktop app: the app writes `~/.orthex/desktop.json` (its exe, version, last folder). When `orthex_task` finds nothing running for a folder and the app is installed, it launches the app for that folder (`--cwd=<folder>`), waits up to 20 seconds for it to register, and attaches. If it does not start in time, it falls back to a browser tab. Closing the MCP host does not close the app. Set `ORTHEX_NO_DESKTOP=1` to turn this off.

## Landing rebrand (part 4)

The Next.js landing (`app/`, `components/`) is now Orthex: copy, metadata, favicon and wordmark. No Fresco, $FRSC or Ardor name appears in user-facing strings. `npm run test:brand` checks that (see "What part 1 is"). The mark (2026-12-01) is the Orthex hexagon: a white hexagon around a dot on a terracotta tile (`#D97757` to `#B4552D`): `app/icon.svg` is the source, `public/images/landing/orthex-mark.svg` and `OrthexMark` in `components/landing/chrome.tsx` copy it, `apps/desktop/build/icon.png` is rendered from it (`node apps/desktop/scripts/render-icon.mjs`), and the CRT UI draws a 10x14 pixel version (`packages/ui/src/engine/brand-mark.ts`, locked by `packages/ui/test/brand-mark.test.ts`).

## Checks done at the end of part 1

- `npm test`: all workspaces pass (core 141, ui 64, cli 31).
- `tsc --noEmit` passes at the root and in each package.
- `npm run build -w orthex-code` builds. `next build` passes (checked in a scratch copy).
- Real-provider check not run (no key provided). To run it yourself, with a key in your own shell:
  `ORTHEX_DEV_GATE=1 node packages/cli/dist/cli.js -p "list the files in this folder and read package.json" --mode ask` (bash), or
  `$env:ORTHEX_DEV_GATE=1; node packages/cli/dist/cli.js -p "list the files in this folder and read package.json" --mode ask` (PowerShell).
  Expect exit 0 and a sensible answer.

## Checks done at the end of part 2

- `npm test`: all workspaces pass (gate 86, core 186, cli 36, ui 77).
- `tsc --noEmit` passes at the root and in each package; eslint passes on `app` and `packages/*/src`.
- `npm run build -w orthex-code` builds. `next build` + `next start` pass in a scratch copy; `/login` and `/api/device/*` answer with `frame-ancestors 'none'` and `X-Frame-Options: DENY`.

## Checks done at the end of part 4

- `npm test` (with no desktop build): all workspaces pass (brand 7 and 1 skipped, cli 77, core 233, gate 86, ui 81, desktop unit 53). `npm run test:e2e -w orthex-desktop`: 11 Electron checks pass; without `dist/main.js` they skip with the reason.
- `tsc --noEmit` passes at the root (which excludes `packages` and `apps`) and in each package and in `apps/desktop`; eslint passes on `app`, `components`, `lib`, `packages/*/src` and `apps/desktop/src` (one existing warning in `packages/core/src/login.ts`).
- `npm run build -w orthex-code` and `npm run build -w orthex-desktop` build. After the final review fixes, `npm run dist -w orthex-desktop` built the installer (not run), `npx @electron/fuses read` showed the fuses (GrantFileProtocolExtraPrivileges disabled), `npm run smoke:packaged -w orthex-desktop` passed, and `apps/desktop/release` was deleted.
- `git status` shows no `.env.local` and no `release/`.

## Not built yet

- A signed desktop installer: the unsigned NSIS build exists (`npm run dist -w orthex-desktop`); signing needs a code-signing certificate.
- macOS and Linux desktop builds (Windows only).

## Live web demo (2026-11-21)

`/terminal` stays the offline demo, plus a **GO LIVE (HOLDERS)** button when `/api/sandbox` says the feature is on.
A holder signs in with their wallet in the page (the device-code flow run end to end in one page), the broker
(`packages/gate/src/sandbox.ts`, route `app/api/sandbox`) checks the JWT and the balance again, and starts a sandbox
running the hidden `orthex remote-serve` command in a copy of `infra/sandbox/sample-project`. The engine is then
rebuilt on a `WsClient` straight to that sandbox. The model key goes browser -> sandbox only and lives in a
`memoryKeyStore`. Limits: 15 min, one live sandbox per wallet, 6 per wallet per day, 20 in total; `remote-serve` exits
on its own after 3 idle minutes. Design: `docs/design/specs/2026-11-21-live-web-demo-design.md`. Deploy steps
(npm release with `remote-serve`, E2B template, env): `infra/sandbox/README.md`. Development: `ORTHEX_SANDBOX_DRIVER=local`
in `.env.local` after `npm run build -w orthex-code`. In `next dev`, a hot reload forgets the live sandboxes; they still
stop on their own when idle.

## Minimum, /admin, mainnet and domain (2026-11-21)

- **Minimum hold: $10 of $ORTHEX** (`ORTHEX_MIN_HOLD_USD`, default 10), valued at login from the DEX price:
  DexScreener (`tokens/v1/robinhood/<ca>`, most liquid pair where $ORTHEX is the base), then GeckoTerminal, cached a
  minute (`packages/gate/src/price.ts`). No price = the login answers 502 and the user retries. `ORTHEX_MIN_HOLD` alone
  switches back to a token count. Dev: `ORTHEX_GATE_FAKE_PRICE`.
- **Contract address from /admin.** `/admin` signs in with SIWE (statement "Sign in to the Orthex admin"); only
  `ORTHEX_ADMIN_WALLETS` (default the owner's `0xda3f19ac807868dd960e04e584fdac94d46eabb6`) get the 1 h httpOnly cookie.
  The address is saved to `ORTHEX_DATA_DIR/site-settings.json` (default `./.data`, gitignored; keep it on persistent
  disk) and wins over `ORTHEX_TOKEN_ADDRESS`. The gate, the sandbox broker, the footer (`/api/site`) and the whitepaper
  read it on every request. Until it is set they say "To be announced" and the gate answers "$ORTHEX is not live yet".
- **Teams tier removed** from the access tiers.
- **Mainnet by default:** chain 4663 (`ORTHEX_CHAIN_ID`, `NEXT_PUBLIC_ORTHEX_CHAIN_ID`; testnet 46630). `ORTHEX_RPC_URL`
  must point at a mainnet RPC.
- **Domain orthex.codes:** `APP_DOMAIN=orthex.codes` in `.env.example`, `metadataBase`, and the CLI/desktop default
  `ORTHEX_SITE_URL` (`packages/core/src/login.ts`). The CLI default only reaches users with the next npm release.

## Live agent in the browser (2026-11-21, replaces E2B for going live)

GO LIVE on `/terminal` now runs the agent in the tab: after the wallet sign-in (device flow in the page) it builds a
`BrowserAgent` (`@orthex/core/browser`) and a `BrowserClient` (`@orthex/ui`). Same loop as the CLI (`agent-loop.ts`,
Node-free; `agent.ts` adds the Node tools for the CLI), over `MemoryFs` with the CLI's file tools and no
`run_command`. The holder's key stays in tab memory and goes straight to the provider (Anthropic with its
browser-access header, OpenAI, Google, OpenRouter; Ollama refused). The pass is checked before every turn.
OPEN FOLDER reads text files (200 KB each, 2 MB total, nothing uploaded); DOWNLOAD CHANGES saves
`orthex-changes.patch`; END reloads the page. `browser-imports.test.ts` keeps `src/browser` free of Node modules.
The E2B broker (`/api/sandbox`, `packages/gate/src/sandbox*.ts`, `remote-serve`) stays in the repo, switched off.
Spec: `docs/design/specs/2026-11-21-browser-live-agent-design.md`.
