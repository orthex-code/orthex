# Live web demo: holder sandbox (design)

Date: 2026-11-21. Status: approved by the owner ("langsung jalan aja, anggap untuk holder"); the owner skipped the
question round, so every call below not quoted from the owner is the builder's call.

## Intent

The landing's "Open web demo" (`/terminal`) runs the offline `DemoClient` today. Holders who do not want to install
the CLI or the desktop app should be able to use the real Orthex agent from the browser. Target user: a **holder**
(owner's words). Non-holders keep the offline demo.

## Goals

- A holder logs in with their wallet on `/terminal`, gets a private cloud sandbox running the real Orthex core, pastes
  their own model key, and works in the same CRT UI.
- The key goes browser -> sandbox only (TLS WebSocket). The Next server never sees it. It is held in memory in the
  sandbox and is gone when the sandbox ends.
- A sandbox lives at most 15 minutes, one per wallet at a time, a few per wallet per day, and a global cap.

## Non-goals

- Persistent workspaces, GitHub import, file upload/download (a later step).
- Paying for a model for visitors (the owner provides no model; spec section 1).
- Non-holders getting a live sandbox.

## Anti-goals

- The owner's server or logs ever holding a visitor's model key.
- Anyone without a gate login able to start a sandbox (free compute for the internet).
- The local CLI/desktop server becoming reachable from other machines: remote mode is opt-in and only used inside
  the sandbox.

## Approaches considered

- **A. Public demo on the owner's key**: breaks BYOK, costs money, abused. Rejected.
- **B. Holder sandbox (picked by the owner)**: gate first, then an ephemeral sandbox per holder.
- **C. Replayed recordings**: free, but not live. Not picked.

Inside B, the sandbox host is the builder's call: **E2B** (Firecracker microVMs built for agent code, per-port
public TLS hosts, `timeoutMs` auto-kill). A **local driver** (child process on this machine) is for development and
tests only and is refused in production.

## Design

### Login (no new gate endpoint)

The existing device-code flow runs inside one page: `/terminal` calls `POST /api/device/start`, then
`GET /api/device/nonce`, has the wallet sign the SIWE message, `POST /api/device/verify`, then `POST /api/device/poll`
returns the 24 h gate JWT. The JWT stays in page memory (not storage).

### Broker: `POST /api/sandbox`, `DELETE /api/sandbox`

`packages/gate/src/sandbox.ts`, mounted by `app/api/sandbox/route.ts`.

- `Authorization: Bearer <gate JWT>`, verified with the public key derived from `ORTHEX_GATE_PRIVATE_KEY`.
- The balance is checked again on every new sandbox (CLAUDE.md: "Saldo dicek ulang tiap sesi baru").
- Limits (in memory, single instance, same as the gate's rate limiter): one live sandbox per wallet (a second POST
  returns the live one, so a reload reconnects), `ORTHEX_SANDBOX_DAILY` (default 6) per wallet per 24 h,
  `ORTHEX_SANDBOX_MAX` (default 20) live in total, plus the per-IP limit.
- Starts the sandbox with env `ORTHEX_GATE_TOKEN` (the JWT), `ORTHEX_REMOTE_TOKEN` (fresh 32 random bytes),
  `ORTHEX_REMOTE_ORIGIN` (the site origin), `ORTHEX_REMOTE_TTL_MS`, and runs `orthex remote-serve` in the sample
  project. Returns `{ wsUrl, token, expiresAt }`.
- `DELETE` kills the caller's sandbox ("END SESSION" and `pagehide` beacon).
- Drivers: `e2bDriver` (needs `E2B_API_KEY`, `ORTHEX_SANDBOX_TEMPLATE`) and `localDriver` (dev).
  `ORTHEX_SANDBOX_DRIVER=e2b|local`; unset = feature off (`/terminal` hides "GO LIVE").

### Inside the sandbox: `orthex remote-serve` (hidden CLI command)

- `startServer` gets a `remote` option: listens on `0.0.0.0`, accepts any Host (the E2B proxy terminates TLS),
  accepts only the configured Origin, and uses the given token. `login`/`loginCancel` messages are refused.
- Keys: a new `memoryKeyStore()`; nothing is written to disk.
- Gate: `checkGate` reads `ORTHEX_GATE_TOKEN` before `auth.json`.
- The process exits at `ORTHEX_REMOTE_TTL_MS` and after 3 minutes with no connected socket; E2B's `timeoutMs`
  is the hard stop.
- Workspace: `infra/sandbox/sample-project` (a small TypeScript repo with the `isLeapYear` bug the landing quotes).

### `/terminal`

- A small DOM bar over the canvas: `DEMO` + `GO LIVE (HOLDERS)` when the feature is on.
- GO LIVE: connect wallet, sign, "Starting your sandbox...", then the engine is rebuilt with `WsClient(wsUrl)`
  (intro skipped). The bar then shows `LIVE` + time left + `END SESSION`.
- Copy next to the key prompt: "Your key goes only to your sandbox, kept in memory, deleted when it ends."

## Left to the builder

E2B template build and the npm release of `orthex-code` with `remote-serve` are deploy steps for the owner (needs an
E2B account and API key); `infra/sandbox/README.md` lists them.
