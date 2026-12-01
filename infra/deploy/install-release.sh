#!/usr/bin/env bash
# Installs a Orthex website release on a shared VPS (Caddy in front, other sites on the same box).
# Usage (as root, from the folder holding the tarball):  bash install-release.sh orthex-release.tgz
# Creates only Orthex's own things: user `orthex`, /opt/orthex, /var/lib/orthex, orthex-web.service on 127.0.0.1:5350.
# The env file /etc/orthex/orthex.env is written separately (it holds the gate private key).
set -euo pipefail

TARBALL="${1:?usage: install-release.sh <release.tgz>}"
NODE_BIN="$(command -v node)"
NOLOGIN="$(command -v nologin || echo /sbin/nologin)"
# Small shared box: Orthex gets a hard memory ceiling, so the kernel stops Orthex, never the other sites.
MEMORY_MAX="${ORTHEX_MEMORY_MAX:-180M}"
HEAP_MB="${ORTHEX_HEAP_MB:-128}"
APP=/opt/orthex
DATA=/var/lib/orthex
STAMP="$(date +%Y%m%d-%H%M%S)"
RELEASE="$APP/releases/$STAMP"

id orthex >/dev/null 2>&1 || useradd --system --home-dir "$APP" --shell "$NOLOGIN" orthex
install -d -o root -g root -m 755 "$APP" "$APP/releases"
install -d -o orthex -g orthex -m 700 "$DATA"
install -d -o root -g root -m 755 /etc/orthex

mkdir -p "$RELEASE"
# Low CPU and disk priority, so unpacking never starves the other sites.
nice -n 19 ionice -c 3 tar -xzf "$TARBALL" -C "$RELEASE"
chown -R root:root "$RELEASE"
chmod -R a+rX "$RELEASE"
ln -sfn "$RELEASE" "$APP/current"

cat > /etc/systemd/system/orthex-web.service <<UNIT
[Unit]
Description=Orthex site (orthex.codes) on 127.0.0.1:5350
After=network-online.target
Wants=network-online.target
# A crash loop (for example the memory ceiling hit again and again) stops after 5 tries in 5 minutes.
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
User=orthex
Group=orthex
WorkingDirectory=/opt/orthex/current
EnvironmentFile=/etc/orthex/orthex.env
Environment=NODE_ENV=production PORT=5350 HOSTNAME=127.0.0.1 NODE_OPTIONS=--max-old-space-size=$HEAP_MB
ExecStart=$NODE_BIN server.js
Restart=on-failure
RestartSec=3
MemoryMax=$MEMORY_MAX
# The same ceiling on cgroup v1 hosts (Ubuntu 20.04 and older), where MemoryMax= may not apply.
MemoryLimit=$MEMORY_MAX
MemorySwapMax=0
CPUWeight=50
Nice=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/orthex

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable orthex-web >/dev/null 2>&1
systemctl restart orthex-web

# Keep the 3 newest releases.
ls -1dt "$APP"/releases/*/ | tail -n +4 | xargs -r rm -r --

echo "installed $RELEASE ($(cat "$RELEASE/REVISION" 2>/dev/null || echo unknown))"
