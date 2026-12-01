# Live web demo sandbox

Design: `docs/design/specs/2026-11-21-live-web-demo-design.md`.

Each holder who presses GO LIVE on `/terminal` gets one sandbox that runs `orthex remote-serve` in
`/home/user/project` (a copy of `sample-project/`). The browser sends the holder's model key straight to that
sandbox; the website never sees it.

## Local development (no cloud)

```bash
npm run build -w orthex-code
```

Then in `.env.local`: `ORTHEX_SANDBOX_DRIVER=local` plus the usual gate settings (`ORTHEX_GATE_PRIVATE_KEY`, and
`ORTHEX_GATE_FAKE_BALANCE=30000` or `GATE_ALLOWLIST=<your wallet>`). The local driver runs the agent as a normal
process on your machine: it is refused when `NODE_ENV=production`.

## Production (E2B)

1. Publish a `orthex-code` release that includes `remote-serve` (bump to 0.2.0, `npm publish -w orthex-code`).
2. Install the E2B CLI and log in: `npm i -g @e2b/cli`, `e2b auth login`.
3. From this folder: `e2b template build --name orthex-live --dockerfile e2b.Dockerfile`.
4. Set on the website server: `ORTHEX_SANDBOX_DRIVER=e2b`, `E2B_API_KEY=...`, optionally
   `ORTHEX_SANDBOX_TEMPLATE=orthex-live`, `ORTHEX_SANDBOX_MAX=20`, `ORTHEX_SANDBOX_DAILY=6`.

Limits: 15 minutes per sandbox (E2B kills the VM one minute later), one live sandbox per wallet, the balance is
checked again for each new sandbox. State is in memory: run one website instance.
