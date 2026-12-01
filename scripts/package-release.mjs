#!/usr/bin/env node
// Builds the site and packs the release tarball the VPS installs (infra/deploy/README.md):
// .next/standalone + .next/static + public, without any .env* file and without sharp's native Windows binary.
//   node scripts/package-release.mjs            -> orthex-release.tgz in the repo root
//   node scripts/package-release.mjs --no-build -> pack the last build
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (cmd) => execSync(cmd, { cwd: root, stdio: "inherit", shell: true });

if (!process.argv.includes("--no-build")) run("npm run build");

const standalone = path.join(root, ".next", "standalone");
if (!fs.existsSync(path.join(standalone, "server.js"))) {
  console.error("No .next/standalone/server.js: run npm run build first (next.config.ts has output: standalone).");
  process.exit(1);
}

const stage = path.join(root, ".release");
fs.rmSync(stage, { recursive: true, force: true });
fs.cpSync(standalone, stage, { recursive: true });
fs.cpSync(path.join(root, ".next", "static"), path.join(stage, ".next", "static"), { recursive: true });
fs.cpSync(path.join(root, "public"), path.join(stage, "public"), { recursive: true });

// Never ship secrets: the server reads only /etc/orthex/orthex.env.
const removed = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" && dir === stage) {
        for (const img of ["@img/sharp-win32-x64", "@img/sharp-win32-ia32"]) fs.rmSync(path.join(p, img), { recursive: true, force: true });
      }
      walk(p);
    } else if (/^\.env/.test(e.name)) {
      fs.rmSync(p);
      removed.push(path.relative(stage, p));
    }
  }
};
walk(stage);

let rev = "unknown";
try {
  rev = execSync("git rev-parse --short HEAD", { cwd: root }).toString().trim();
} catch {
  /* not a git checkout */
}
fs.writeFileSync(path.join(stage, "REVISION"), `${rev}\n${new Date().toISOString()}\n`);

const out = path.join(root, "orthex-release.tgz");
fs.rmSync(out, { force: true });
// Relative paths: GNU tar (Git Bash) reads "C:\..." as a remote host.
run(`tar -czf orthex-release.tgz -C .release .`);
fs.rmSync(stage, { recursive: true, force: true });
console.log(`\nWrote ${path.relative(root, out)} (revision ${rev}, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB).`);
if (removed.length) console.log(`Left out: ${removed.join(", ")}`);
console.log("Next: scp -l 16000 orthex-release.tgz infra/deploy/install-release.sh <server>:~ && ssh <server> 'sudo bash install-release.sh orthex-release.tgz'");
