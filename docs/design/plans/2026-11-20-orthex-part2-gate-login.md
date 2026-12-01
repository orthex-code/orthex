# Orthex Part 2 — Holder Gate + Device-Flow Login Implementation Plan


**Goal:** A $ORTHEX holder runs `orthex login` (or `/login` in the CRT UI), signs a gas-free SIWE message in their browser wallet on the Orthex site, and the CLI receives a 24 h ES256 JWT that unlocks the agent — no `ORTHEX_DEV_GATE` needed.

**Architecture:**
- **Login flow.** Pure server logic lives in a new workspace package `@orthex/gate`: SIWE verification, balance check, device-code store, JWT issuer, rate limits. Thin Next route handlers in `app/api/device/*` and a wagmi-based `app/login` page use it.
- **Clients.** `@orthex/core` gets a device-flow client and real JWT verification. `orthex-code` (CLI) and `@orthex/ui` (CRT UI) start the flow and show the code.
- **Tests.** Every test uses a fake chain: an injected balance reader and viem local test accounts.

**Tech Stack:**
- Node ≥ 20.19, TypeScript 5, npm workspaces
- viem 2 (`viem/siwe`, `erc20Abi`), jose 6, zod 4, vitest
- Next.js 15 App Router, wagmi 2 + @tanstack/react-query 5 (injected connector only)
- Playwright for the login-page smoke test

**Spec:** `docs/design/specs/2026-11-20-orthex-design.md` — read §3, §5.4 and §8. Part 1 is merged on `master`; read `NOTES.md` for how to build and run.

## Global Constraints

- **Brand:** Orthex, $ORTHEX. No "Fresco", "$FRSC" or "Ardor" in user-facing strings. Disclaimer (exact): "Not financial advice. $ORTHEX carries no promise of value. Not affiliated with Robinhood Markets, Inc."
- **Colours:** up = blue `#7CC4FF`, down/error = `#FF8466`. Never green or red.
- **What the server sees:** only the wallet address, the SIWE message and signature, and the device code. Never prompts, code or API keys.
- **Signing key:** `ORTHEX_GATE_PRIVATE_KEY` (PKCS8 PEM) exists only in server env or `.env.local`. It is never committed, never logged, and never in test fixtures. Tests generate their own key pairs at runtime.
- **JWT:**
  - ES256, `iss "orthex-gate"`, `aud "orthex-cli"`
  - `sub` = lowercase 0x address, `iat`, `exp = iat + 86400`
  - `chain` (number) and `min` (whole tokens, number)
- **Device code:**
  - 8 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, displayed `XXXX-XXXX`; input is accepted with or without the dash, case-insensitive.
  - `expiresIn` 600 s, poll `interval` 3 s.
  - `pollToken` is 32 random bytes as hex. An approved token is returned by poll **once**, then the entry is deleted.
- **SIWE checks:**
  - domain = `APP_DOMAIN`; in production a missing `APP_DOMAIN` is a server error.
  - `chainId` = `ORTHEX_CHAIN_ID`, default 46630.
  - The nonce is the one issued for that code: single use, 5 min.
  - The statement contains the code; message age is ≤ 10 min; the message is ≤ 2000 chars.
  - Signature check uses viem `verifyMessage`, with a fallback to `publicClient.verifyMessage` for ERC-1271 when an RPC is configured.
- **Rate limits per IP:** start 10/min, nonce 30/min, verify 10/min, poll 60/min.
  - Client IP follows newbrand's rules: `TRUST_CF_IP=true` uses `CF-Connecting-IP`, `TRUST_PROXY_IP=true` uses `X-Real-IP`; otherwise `"unknown"`.
  - A limited request returns 429 with a `Retry-After` header.
- **Server env:**
  - `ORTHEX_CHAIN_ID` (default 46630), `ORTHEX_RPC_URL`
  - `ORTHEX_TOKEN_ADDRESS`, `ORTHEX_MIN_HOLD` (whole tokens, default 25000)
  - `GATE_ALLOWLIST`, `APP_DOMAIN`, `ORTHEX_GATE_PRIVATE_KEY`
  - `ORTHEX_GATE_FAKE_BALANCE` (whole tokens). It is ignored and logged once as refused when `NODE_ENV=production`.
- **Token not live:** with no token address and no fake balance, only allowlisted wallets pass. Everyone else is denied with `"$ORTHEX is not live yet."`.
- **CLI:**
  - `ORTHEX_SITE_URL` (default `http://localhost:3000`).
  - `auth.json` is written with mode 0600 inside a 0700 dir.
  - `orthex login` exits 0 when approved, 1 when denied, expired or on a network error. `--no-open` is supported.
- **Unchanged from part 1:** never change the logic of `renderer.ts`, `shaders.ts`, `intro.ts`, `world3d.ts` or `char-grid.ts`. No npm publish, no public deploy (spec §7).
- **Builds:** never run `next build` inside the repo, because the owner's dev server may be running on :3400. Build in a scratchpad copy.

## Review Focus

1. **Replay or relay of a signature.**
   - A signature made for another domain, another chain, another code, or reusing a consumed nonce must be refused.
   - Tests: Task 1 (domain/chain/statement) and Task 2 (nonce single-use, nonce bound to code).
2. **Someone who only knows the code** (shown on screen, or shoulder-surfed) must never be able to collect the JWT. Only the `pollToken` holder can. Test in Task 2.
3. **RPC down or slow during verify** must deny with a retryable message (`"Could not read the token balance. Try again."`), not crash, and must not mark the code as denied permanently. Tests in Task 1 and Task 3.
4. **The browser tab closes or the user never signs:** the CLI stops at expiry with exit 1 and a clear message, and doesn't spin forever. Test in Task 6.
5. **A malformed JWT, a wrong `iss`/`aud`, a token from another key, or an expired token** in `auth.json` must lock the agent with `invalid`/`expired`, never crash. Test in Task 5.

---

## File Structure

```
packages/gate/                      (new: @orthex/gate, ESM, private)
  package.json tsconfig.json vitest.config.ts
  src/index.ts                      public exports
  src/settings.ts                   readSettings(env) → GateSettings
  src/siwe.ts                       verifyLogin()           (port of newbrand siwe.ts)
  src/balance.ts                    BalanceReader, viemBalanceReader, fakeBalanceReader, passesGate, isAllowlisted
  src/codes.ts                      DeviceCodeStore         (in-memory, injectable clock)
  src/jwt.ts                        issueToken()
  src/ratelimit.ts                  createRateLimiter, clientIp (port)
  src/handlers.ts                   createGateHandlers(deps) → {start, nonce, verify, poll}(Request) → Response
  test/*.test.ts
app/api/device/{start,nonce,verify,poll}/route.ts   thin wrappers
app/login/page.tsx + app/login/login-client.tsx + app/login/wallet.tsx
scripts/gen-gate-key.mjs
packages/core/src/gate-public-key.ts                (generated public key)
packages/core/src/gate.ts                           (modify: real key, iss/aud, env override)
packages/core/src/login.ts                          (device-flow client)
packages/core/src/{core.ts,server.ts,events.ts}     (login protocol)
packages/cli/src/login-cmd.ts, packages/cli/src/cli.ts
packages/ui/src/client.ts, engine/commands.ts, screens/agent-dialogs.ts
NOTES.md, .env.example
```

---

### Task 1: `@orthex/gate` — settings, SIWE verify, balance check

**Files:**
- Create: `packages/gate/{package.json,tsconfig.json,vitest.config.ts}`, `src/index.ts`, `src/settings.ts`, `src/siwe.ts`, `src/balance.ts`
- Test: `packages/gate/test/siwe.test.ts`, `packages/gate/test/balance.test.ts`, `packages/gate/test/settings.test.ts`

**Interfaces:**
- Produces:
  - `interface GateSettings { chainId: number; rpcUrl?: string; tokenAddress?: `0x${string}`; minHold: number; allowlist: string[]; appDomain?: string; privateKeyPem?: string; fakeBalance?: number; production: boolean }`
  - `readSettings(env: NodeJS.ProcessEnv): GateSettings`
    - lowercases the allowlist and drops invalid addresses;
    - ignores `ORTHEX_GATE_FAKE_BALANCE` when `NODE_ENV === "production"`;
    - rejects a malformed token address by treating it as unset;
    - turns literal `\n` sequences in `ORTHEX_GATE_PRIVATE_KEY` into newlines (tested).
  - `verifyLogin(i: { message: string; signature: `0x${string}`; expectedNonce: string; expectedDomain: string; expectedChainId: number; expectedCode: string; now?: Date; client?: PublicClient | null }): Promise<{ ok: true; address: `0x${string}`; chainId: number } | { ok: false; reason: string }>`
    - Port newbrand `siwe.ts`.
    - Add: the statement must contain `expectedCode` in its normalized `XXXX-XXXX` form.
  - `type BalanceReader = (address: `0x${string}`) => Promise<{ raw: bigint; decimals: number }>`
  - `viemBalanceReader(client: PublicClient, token: `0x${string}`): BalanceReader`
  - `fakeBalanceReader(wholeTokens: number): BalanceReader` returns 18 decimals.
  - `passesGate(b, minHold: number): boolean` (port).
  - `isAllowlisted(address: string, allowlist: string[]): boolean`

- [ ] **Step 1: Scaffold the package.** Copy `packages/core`'s package/tsconfig/vitest conventions (ESM, `types` → `src/index.ts`). Install deps: `npm i -w @orthex/gate viem@2 zod@4 jose@6` and dev deps `vitest typescript @types/node`.
- [ ] **Step 2: Write failing tests.** In `siwe.test.ts`, use `privateKeyToAccount(generatePrivateKey())` and `createSiweMessage` with domain `orthex.test`, chain 46630, a nonce, the statement `Log in to Orthex CLI with code ABCD-EFGH`, and `issuedAt` = now.
  - valid → ok, with the lowercase or checksummed address returned;
  - wrong domain → `ok:false`;
  - wrong chain → `"Wrong chain"`;
  - wrong nonce → `ok:false`;
  - statement without the code, or with another code → `ok:false`;
  - `issuedAt` 11 min ago → `"Sign-in message is too old"`;
  - a signature from another account → `"Invalid signature"`;
  - a message of 2001 chars → `"Message too long"`.

  In `balance.test.ts`:
  - `passesGate({raw: parseUnits("25000",18), decimals:18}, 25000)` → true;
  - one wei less → false;
  - `fakeBalanceReader(10)` gives a raw of `10n*10n**18n`;
  - `isAllowlisted` is case-insensitive.

  In `settings.test.ts`:
  - defaults: chain 46630, min 25000;
  - fake balance ignored in production;
  - bad token address → undefined;
  - allowlist trimming and filtering.
- [ ] **Step 3:** Run `npm test -w @orthex/gate`. Expected: FAIL (modules missing).
- [ ] **Step 4: Implement** the four source files.
- [ ] **Step 5:** Run `npm test -w @orthex/gate` and `npx tsc --noEmit -p packages/gate`. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(gate): settings, SIWE verification and balance check`.

### Task 2: Device codes, JWT issuer, rate limits

**Files:**
- Create: `packages/gate/src/codes.ts`, `src/jwt.ts`, `src/ratelimit.ts`
- Test: `packages/gate/test/codes.test.ts`, `test/jwt.test.ts`, `test/ratelimit.test.ts`

**Interfaces:**
- Produces:
  - `type CodeStatus = "pending" | "approved" | "denied" | "expired"`
  - `class DeviceCodeStore` with `constructor(o?: { now?: () => number; ttlMs?: number = 600_000 })` and these methods:
    - `create(): { code: string; pollToken: string; expiresIn: number; interval: number }`
    - `issueNonce(code: string): string | null` returns null for an unknown, expired or non-pending code. A new nonce replaces the previous one. Valid 5 min.
    - `consumeNonce(code: string, nonce: string): boolean` is single use: true only once for the current nonce.
    - `approve(code: string, token: string, wallet: string): void`
    - `deny(code: string, reason: string): void`
    - `poll(pollToken: string): { status: "pending" } | { status: "approved"; token: string } | { status: "denied"; reason: string } | { status: "expired" }`. An approved result is returned once, then the entry is deleted; an unknown pollToken returns `expired`.
    - `normalizeCode(input: string): string | null` turns `abcdefgh` / `ABCD-EFGH` into `ABCD-EFGH`.
    - `size(): number`. The store sweeps expired entries on every `create`.
  - `issueToken(o: { privateKeyPem: string; wallet: string; chainId: number; minHold: number; now?: number }): Promise<string>`
  - `createRateLimiter(limit, windowMs)` and `clientIp(h: Headers, env?)`, ported from newbrand.

- [ ] **Step 1: Write failing tests.** Codes:
  - format `/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/`;
  - `pollToken` is 64 hex chars;
  - `issueNonce` on an unknown code → null;
  - `consumeNonce` true then false (single use);
  - a stale nonce (replaced by a newer one) → false;
  - a nonce older than 5 min (fake clock) → false;
  - `poll` before approval → pending;
  - after `approve` → approved with the token once, then `expired`;
  - after `deny` → denied with the reason;
  - after 600 s (fake clock) → expired;
  - knowing the code alone gives no way to get the token: no API takes a code and returns a token, and `poll(code)` → expired;
  - normalize accepts lowercase and a missing dash, and rejects `I`/`O`/`0`/`1`.

  JWT: generate a P-256 pair with jose at test time, issue, verify with `jwtVerify`:
  - `iss "orthex-gate"`, `aud "orthex-cli"`;
  - `sub` = lowercase address;
  - `exp - iat === 86400`;
  - `chain`, `min` present.

  Rate limiter: the 11th call within the window → `ok:false`, with `retryAfterMs > 0`. `clientIp` follows the env rules.
- [ ] **Step 2:** Run `npm test -w @orthex/gate`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use `crypto.randomInt` over the alphabet for codes, and `crypto.randomBytes` for tokens and nonces (nonce: 16 bytes hex, which SIWE accepts as alphanumeric).
- [ ] **Step 4:** Run the tests and tsc. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(gate): device codes, JWT issuer and rate limits`.

### Task 3: Request handlers + Next routes

**Files:**
- Create: `packages/gate/src/handlers.ts`; `app/api/device/start/route.ts`, `nonce/route.ts`, `verify/route.ts`, `poll/route.ts`
- Modify: `next.config.ts` (`transpilePackages` += `"@orthex/gate"`), root `package.json` (dependency `"@orthex/gate": "*"`), `.env.example` (all server env vars from Global Constraints, with comments; no real values)
- Test: `packages/gate/test/handlers.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces:
  - `createGateHandlers(deps: { settings: GateSettings; store: DeviceCodeStore; balanceReader: BalanceReader | null; client?: PublicClient | null; siteUrl: string; now?: () => Date; limits?: {...} }): { start(req: Request): Promise<Response>; nonce(req: Request): Promise<Response>; verify(req: Request): Promise<Response>; poll(req: Request): Promise<Response> }`
  - `gateHandlersFromEnv(): ReturnType<typeof createGateHandlers>` is a module singleton:
    - reads `readSettings(process.env)`;
    - builds a viem `publicClient` when `ORTHEX_RPC_URL` is set;
    - picks `fakeBalanceReader` when `fakeBalance` is set, otherwise `viemBalanceReader` when a token and RPC exist, otherwise `null`;
    - `siteUrl` comes from `APP_DOMAIN` (https) or the request origin in dev.
- **Responses:** all JSON with `cache-control: no-store`.
  - `POST /api/device/start` → 200 `{code, pollToken, url, expiresIn, interval}`, where `url = <siteUrl>/login?code=<code>`.
  - `GET /api/device/nonce?code=` → 200 `{nonce, domain, chainId, statement}` with `statement = "Log in to Orthex CLI with code <code>"`; 404 `{error:"Unknown or expired code"}`.
  - `POST /api/device/verify` body `{code, message, signature}` (zod, message ≤ 2000, signature hex ≤ 4000) → 200 `{status:"approved", wallet}` or 403 `{status:"denied", reason}`.
    - A balance read error returns 502 `{error:"Could not read the token balance. Try again."}` and leaves the code pending.
    - A SIWE failure returns 401 `{error: reason}` and the code stays pending, so the user can retry.
    - The nonce is consumed only once a signature verifies.
  - `POST /api/device/poll` `{pollToken}` → 200 with the store's poll result.
  - **Errors:** 400 for bad input; 429 with `Retry-After` (seconds) when rate limited; 500 `{error:"Login is not configured"}` when `privateKeyPem` is missing or (in production) `appDomain` is missing.
  - The deny reason for "below minimum" is `"This wallet holds less than <min> $ORTHEX."`.
- Route files (`export const runtime = "nodejs"; export const dynamic = "force-dynamic";`) each call the matching singleton handler.

- [ ] **Step 1: Write failing handler tests.** Use a test P-256 key, a fake balance reader and a viem local account. Cover:
  - full happy path: start → nonce → sign → verify 200 → poll returns a token that verifies with the public key and has `sub` = the account;
  - balance below the minimum → 403 denied, and poll shows denied with the exact reason;
  - allowlisted wallet with `balanceReader: null` → approved;
  - non-allowlisted wallet with `balanceReader: null` → denied `"$ORTHEX is not live yet."`;
  - balance reader throws → 502 and the code stays pending: a second verify with a fresh nonce succeeds once the reader works;
  - nonce reuse → 401;
  - a signature for code A submitted to code B → 401;
  - wrong domain → 401;
  - 11 starts from one IP within 1 min → 429 with `Retry-After`;
  - missing private key → 500;
  - production with no `appDomain` → 500;
  - the response bodies of start and poll never contain the private key PEM.
- [ ] **Step 2:** Run `npm test -w @orthex/gate`. Expected: FAIL.
- [ ] **Step 3: Implement** `handlers.ts` and the routes. Run `npm install` at the root to link the workspace.
- [ ] **Step 4:** Run `npm test -w @orthex/gate`, root `npx tsc --noEmit`, `npx tsc --noEmit -p packages/gate`, and eslint. Expected: clean.
- [ ] **Step 5:** Commit: `feat(gate): device-flow handlers and API routes`.

### Task 4: Login page with an injected wallet

**Files:**
- Create: `app/login/page.tsx` (server component with metadata: title "Orthex — Log in", `robots: noindex`), `app/login/login-client.tsx` (`"use client"`), `app/login/wallet.tsx` (wagmi config + providers)
- Modify: root `package.json` (deps `wagmi@2`, `@tanstack/react-query@5`, `viem@2`)

**Interfaces:**
- Consumes: the Task 3 routes.
- **Page flow:**
  1. Read `code` from the query (editable input if absent), normalized like `normalizeCode`.
  2. "Connect wallet" uses wagmi's `injected()` connector. Without `window.ethereum`, show "No browser wallet found. Install MetaMask or Rabby."
  3. `GET /api/device/nonce?code=` → `createSiweMessage({ domain, address, statement, uri: location.origin, version: "1", chainId, nonce, issuedAt: new Date() })`.
  4. `signMessage` → `POST /api/device/verify`.
  5. Show the result: approved → "Done. Go back to your terminal." (blue); denied → the reason (`#FF8466`); expired or 404 → "This code expired. Run orthex login again."
- **Look:** black background, orange `#FF8C33` text, VT323 font from `/fonts/terminal/Terminal-VT323.woff2`. Footer has the exact disclaimer. The page never asks for chain switching.

- [ ] **Step 1: Write a failing Playwright smoke script**, `scratchpad/t4/login-smoke.mjs`, against a scratch build.
  - Inject a fake EIP-1193 provider before page scripts (`page.addInitScript`). It answers `eth_requestAccounts`/`eth_accounts`/`eth_chainId` and `personal_sign` by signing with a viem `privateKeyToAccount` test key passed into the page. Expose it as `window.ethereum`.
  - Server env: `ORTHEX_GATE_FAKE_BALANCE=30000`, a generated `ORTHEX_GATE_PRIVATE_KEY`, `APP_DOMAIN=127.0.0.1:3914`.
  - Script steps: `POST /api/device/start` → open the url → click Connect → click Sign → expect "Done. Go back to your terminal." → `POST /api/device/poll` → approved token.
  - Second run with `ORTHEX_GATE_FAKE_BALANCE=10` → the denied reason is shown.
  - No console errors.
- [ ] **Step 2:** Run it against a scratch build without the page. Expected: FAIL (404).
- [ ] **Step 3: Implement** the page. Install the deps.
- [ ] **Step 4:** Run root tsc and eslint, `next build` in a scratch copy, `next start -p 3914`, and the smoke script. Expected: both runs as described; screenshots saved in the scratchpad.
- [ ] **Step 5:** Commit: `feat(site): wallet login page for the device flow`.

### Task 5: Real gate key in core

**Files:**
- Create: `scripts/gen-gate-key.mjs`, `packages/core/src/gate-public-key.ts`
- Modify: `packages/core/src/gate.ts`, `.gitignore` (ensure `.env*.local` is ignored)
- Test: `packages/core/test/gate.test.ts` (extend)

**Interfaces:**
- **`scripts/gen-gate-key.mjs`:**
  - generates a P-256 pair with jose;
  - writes `packages/core/src/gate-public-key.ts` (`export const ORTHEX_GATE_PUBLIC_KEY = \`…\``);
  - writes or replaces `ORTHEX_GATE_PRIVATE_KEY="…"` (newlines escaped as `\n`) in `.env.local`, creating the file if needed;
  - prints only the public key and the file paths, never the private key;
  - refuses to overwrite an existing `.env.local` key unless `--force`.
- **`gate.ts`:**
  - imports the key from `gate-public-key.ts`;
  - `process.env.ORTHEX_GATE_PUBLIC_KEY` overrides it when set;
  - `jwtVerify` adds `issuer: "orthex-gate"` and `audience: "orthex-cli"`;
  - the rest is unchanged (dev gate, reasons).
  - (The `\n` unescaping of the private key belongs to Task 1's `readSettings`.)

- [ ] **Step 1: Write failing tests**, all with keys generated at test time:
  - a token with the wrong `iss` → `invalid`;
  - the wrong `aud` → `invalid`;
  - a token issued by `@orthex/gate`'s `issueToken` with the matching key → ok, with the wallet;
  - the env override key is used when set (try/finally);
  - garbage in `auth.json` (`{"token": 42}`, non-JSON, empty) → `login_required` or `invalid`, never a throw.
- [ ] **Step 2:** Run `npm test -w @orthex/core`. Expected: FAIL.
- [ ] **Step 3: Implement.** Run `node scripts/gen-gate-key.mjs` once, which creates the dev pair. Commit only `gate-public-key.ts`, never `.env.local`, and verify with `git status`.
- [ ] **Step 4:** Run the core tests and tsc. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): real gate public key with issuer/audience checks; key generator script`.

### Task 6: Device-flow client + `orthex login`

**Files:**
- Create: `packages/core/src/login.ts`, `packages/cli/src/login-cmd.ts`
- Modify: `packages/core/src/index.ts`, `packages/cli/src/cli.ts`, `packages/cli/src/args.ts` (`login [--no-open]`)
- Test: `packages/core/test/login.test.ts`, `packages/cli/test/login-cmd.test.ts`

**Interfaces:**
- Produces in core:
  - `siteUrl(): string` returns `process.env.ORTHEX_SITE_URL ?? "http://localhost:3000"` without a trailing slash.
  - `startDeviceLogin(o: { fetch?: typeof fetch; site?: string; signal?: AbortSignal; onCode: (c: { code: string; url: string; expiresIn: number }) => void; sleep?: (ms: number) => Promise<void> }): Promise<{ ok: true; wallet: string } | { ok: false; reason: string }>`
    - posts start;
    - calls `onCode`;
    - polls with `interval`, using the server's interval and never faster than 1 s;
    - on approved, writes `auth.json` (`{ token }`, mode 0600, dir 0700) and returns the wallet from the JWT `sub` (decode without verifying; `checkGate` verifies);
    - on denied, returns the reason;
    - on expired or time past `expiresIn`, returns `"The code expired. Run orthex login again."`;
    - on a network error, retries up to 3 times in a row, then returns `"Could not reach <site>."`;
    - on abort, returns `"Login cancelled."`.
- **CLI `orthex login`:**
  - prints `Open <url> and sign with your wallet.` and `Code: <code>`;
  - opens the url unless `--no-open`;
  - on success prints `Logged in as 0x12…abcd.` and exits 0;
  - on failure prints the reason to stderr and exits 1;
  - Ctrl+C aborts.

- [ ] **Step 1: Write failing tests.** Core, with a fake `fetch` and an instant `sleep`:
  - approved after 2 pendings → `auth.json` has the token with mode 0600 (POSIX only) and the wallet is returned;
  - denied → the reason;
  - always pending until past `expiresIn` → the expiry message, after a bounded number of polls;
  - 3 network errors → `Could not reach …`;
  - abort → cancelled;
  - interval 0 from the server is clamped to 1000 ms.

  CLI: run against an in-process fake site (a `node:http` server implementing start/poll):
  - `orthex login --no-open` → exit 0, stdout has the code and `Logged in as`;
  - denied → exit 1 with the reason on stderr.
- [ ] **Step 2:** Run `npm test -w @orthex/core` and `npm test -w orthex-code`. Expected: FAIL.
- [ ] **Step 3: Implement.** Remove the old "arrives in the next release" stub text.
- [ ] **Step 4:** Rebuild with `npm run build -w orthex-code`, then run both suites. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(cli): orthex login device flow`.

### Task 7: `/login` in the CRT UI

**Files:**
- Modify: `packages/core/src/events.ts` (login event), `core.ts` (`startLogin()`), `server.ts` (WS `{type:"login"}` and `{type:"loginCancel"}`), `packages/ui/src/client.ts` (`login()`, `cancelLogin()` on AgentClient/WsClient; DemoClient: no-op that logs "Wallet login works in the local app."), `packages/ui/src/engine/commands.ts` (`/login`), `packages/ui/src/screens/agent-dialogs.ts` (login dialog)
- Test: `packages/core/test/core.test.ts`, `packages/core/test/server.test.ts`, `packages/ui/test/session.test.ts`

**Interfaces:**
- `AgentEvent` += `{ type: "login"; status: "waiting"; code: string; url: string } | { type: "login"; status: "ok"; wallet: string } | { type: "login"; status: "failed"; reason: string }`.
- `OrthexCore.startLogin(): void`
  - runs `startDeviceLogin` with its own AbortController and emits the login events;
  - on ok, re-runs `checkGate()`, updates `state().gate` and emits state;
  - ignored while a login is already running.
- `OrthexCore.cancelLogin(): void`
- **UI:**
  - `/login` → `client.login()`.
  - On `waiting`, open the dialog `LOGIN / WALLET` showing `CODE  XXXX-XXXX`, the url, `[O] OPEN PAGE` (calls `window.open(url, "_blank", "noopener")`) and `[ESC] CANCEL`. The page also opens automatically once.
  - On `ok`, close the dialog and log `Logged in as 0x12…abcd.`.
  - On `failed`, show the reason in the dialog with `[ESC] CLOSE`.
  - The ACCESS status row then reads `HOLDER 0x12…abcd`.

- [ ] **Step 1: Write failing tests.**
  - Core: inject a fake device-login function (constructor option `loginFn` for tests) → events waiting → ok; gate state ok with the wallet; a second `startLogin` while running is ignored; cancel → failed `"Login cancelled."`.
  - Server: a WS `login` message reaches `core.startLogin`, and the login events are broadcast.
  - UI: a `waiting` event opens the dialog with the code; `ok` closes it and logs; DemoClient `/login` logs the local-app message; `O` calls `window.open` (stubbed).
- [ ] **Step 2:** Run the suites. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run core, ui and cli suites, all tsc, and eslint. Expected: clean.
- [ ] **Step 5:** Commit: `feat: wallet login from the CRT UI`.

### Task 8: End-to-end check + docs

**Files:**
- Modify: `NOTES.md` (login section, server env, key script, `ORTHEX_SITE_URL`, "dev gate still works for offline development"), `.env.example`
- Create: `scratchpad/t8/e2e-login.mjs` (not committed)

- [ ] **Step 1: E2E in a scratch copy.**
  1. `node scripts/gen-gate-key.mjs` in the copy.
  2. `next build` + `next start -p 3915` with `ORTHEX_GATE_FAKE_BALANCE=30000` and `APP_DOMAIN=127.0.0.1:3915`.
  3. Build the CLI with that copy's public key.
  4. Start `orthex login --no-open` with `ORTHEX_SITE_URL=http://127.0.0.1:3915` and a temp `ORTHEX_HOME`. Read the url from stdout.
  5. Drive `/login` with Playwright and the fake injected wallet (Task 4's provider).
  6. Expect the CLI to exit 0, then `orthex -p "hi"` **without** `ORTHEX_DEV_GATE`, with `ORTHEX_FAKE_MODEL` → exit 0 (not 3).
  7. Repeat with `ORTHEX_GATE_FAKE_BALANCE=10` → CLI exit 1 with the "holds less than" reason, and `-p` exits 3.

  Record the commands and output in the report.
- [ ] **Step 2: Update NOTES.md and `.env.example`** with exact env names and the steps to generate keys. State that the live chain check has not been run (fake chain only), and that the Robinhood RPC may need the VPS or 1.1.1.1.
- [ ] **Step 3: Full verification.** Run `npm test` (all workspaces), every tsc, eslint, and `npm run build -w orthex-code`. Check `git status` shows no `.env.local` and no private key anywhere: `git grep -n "BEGIN PRIVATE KEY"` returns nothing.
- [ ] **Step 4:** Commit: `docs: wallet login and gate server notes`.
