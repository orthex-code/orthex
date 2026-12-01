# Deploying orthex.codes

## Launch on a new VPS (checklist)

1. Domain: register it and point an `A` record (and `www`) at the VPS. If it is not `orthex.codes`, change it in
   `app/layout.tsx` (metadataBase), `lib/landing/content.ts` (siteUrl), `packages/core/src/login.ts` (CLI default),
   `packages/ui/src/engine/content.ts`, `Caddyfile.orthex` and `install-release.sh`.
2. Server: Node.js 20.19+ and Caddy installed; append `Caddyfile.orthex` to `/etc/caddy/Caddyfile`, reload Caddy.
3. Env: copy `orthex.env.example` to `/etc/orthex/orthex.env` (root, chmod 600) and fill `APP_DOMAIN` and
   `ORTHEX_GATE_PRIVATE_KEY`.
4. Release: `node scripts/package-release.mjs` on the workstation, then
   `scp -l 16000 orthex-release.tgz infra/deploy/install-release.sh <server>:~` and on the server
   `sudo bash install-release.sh orthex-release.tgz`.
5. Token: once $ORTHEX is live, sign in at `/admin` and set the contract address and the X account.
6. CLI and desktop: publish `orthex-code` to npm and the desktop installer to the `orthex-code/orthex` GitHub releases.

The notes below describe the first deployment (a small shared VPS); the same files apply to any VPS.

The site runs on a small shared VPS next to other sites: 103.247.8.52 (Ubuntu 20.04, 1 CPU, 477 MB RAM, many other
apps). Caddy owns ports 80/443 and terminates TLS; Orthex is one more systemd service behind it, with a hard memory
ceiling so the kernel stops Orthex, never the other sites. Moved here on 2026-11-21 after the first VPS
(202.155.16.39, AlmaLinux) was suspended by its provider during a deploy, most likely for memory pressure.

| What | Where |
|---|---|
| Service | `orthex-web.service`, user `orthex`, `node server.js` on `127.0.0.1:5350`; MemoryMax/MemoryLimit 180M, no swap, heap 128 MB, CPUWeight 50; 5 restarts per 5 min at most |
| Code | `/opt/orthex/releases/<stamp>`, `/opt/orthex/current` → the live one (3 kept) |
| Env (secrets) | `/etc/orthex/orthex.env`, root-only (`APP_DOMAIN`, chain, `$10` minimum, `ORTHEX_GATE_PRIVATE_KEY`, `ORTHEX_RPC_URL`, `ORTHEX_ADMIN_WALLETS` for /admin) |
| Data | `/var/lib/orthex/site-settings.json` (contract address from `/admin`) |
| Caddy | block from `Caddyfile.orthex`, appended to `/etc/caddy/Caddyfile` (backups `Caddyfile.bak-*`) |
| SSH | key login: host alias `orthex` in `~/.ssh/config`, key `~/.ssh/orthex_deploy` on the owner's workstation |

## Ship a new release

The VPS has too little memory for `next build`: build on the workstation (`output: "standalone"` in `next.config.ts`).

```bash
npm run build
```

Then stage `.next/standalone` + `.next/static` (into `.next/static`) + `public`, drop
`node_modules/@img/sharp-win32-x64` (no `next/image` here), write `REVISION`, and tar it. Upload the tarball and
`install-release.sh`, then on the server:

```bash
bash install-release.sh orthex-release.tgz
```

It extracts a new release at low CPU and disk priority, points `current` at it, rewrites the unit and restarts
`orthex-web`. Upload with a bandwidth cap (`scp -l 16000`) so the other sites keep their bandwidth. The script must
have LF line endings (`.gitattributes` keeps `*.sh` LF); a CRLF copy fails at `set -o pipefail`. Roll back by
pointing `/opt/orthex/current` at the previous release and `systemctl restart orthex-web`.

Never ship a `.env*` file in the tarball; the server reads only `/etc/orthex/orthex.env`.

## Checks

```bash
ssh orthex 'systemctl is-active orthex-web caddy && curl -s http://127.0.0.1:5350/api/site'
```

Logs: `journalctl -u orthex-web -n 100`.

## Not on yet

- Cloud sandboxes (`ORTHEX_SANDBOX_DRIVER=e2b`) are off: GO LIVE runs the agent in the browser instead and needs
  nothing on the server. If they are ever turned on, the standalone build does not trace the `e2b` SDK (imported
  lazily), so add it to the release (`npm i e2b` in the release folder).
