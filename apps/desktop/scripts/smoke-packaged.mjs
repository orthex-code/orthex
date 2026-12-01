/**
 * Smoke test of the packaged app, release/win-unpacked/Orthex.exe (run `npm run dist -w orthex-desktop` first):
 * it boots on a folder, answers a prompt with the fake model, registers a desktop instance and removes it on quit.
 * Then it checks that the fuses hold:
 * - EnableNodeCliInspectArguments off: `--inspect` starts no Node inspector. Playwright's `_electron.launch` attaches
 *   through that inspector, so the checks above drive the window over Chromium's remote debugging port instead.
 * - RunAsNode off: ELECTRON_RUN_AS_NODE=1 does not turn Orthex.exe into Node (the dev Electron binary, whose fuses
 *   are untouched, is the positive control).
 * Never runs the installer.
 *
 * Usage: npm run smoke:packaged -w orthex-desktop. Not part of `npm test`: it needs a fresh installer build.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const require = createRequire(import.meta.url);
const exe = fileURLToPath(new URL("../release/win-unpacked/Orthex.exe", import.meta.url));
const mainJs = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const devElectron = require("electron");
const FAKE_ANSWER = "hello from the fake model";

/** Kills a process and everything it started (Electron's GPU, renderer and utility processes). */
function killTree(pid) {
  if (pid) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(check, what, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function check(ok, what) {
  if (!ok) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
}

const instanceFiles = (home) => {
  const dir = path.join(home, "instances");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
};

/** The environment with no real keys or provider settings, plus the test's own. */
function cleanEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || /_API_KEY$|^ORTHEX_|^ELECTRON_RUN_AS_NODE$/.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

/** A fresh folder, ORTHEX_HOME and Chromium profile for one launch. */
function sandbox(tmp, name) {
  const s = {
    project: path.join(tmp, `${name}-proj`),
    home: path.join(tmp, `${name}-home`),
    userData: path.join(tmp, `${name}-user-data`),
  };
  fs.mkdirSync(s.project);
  return s;
}

/** Pids to kill at the end, unless the app was seen exiting by itself (its pids may be reused afterwards). */
const toKill = new Set();
function killAll() {
  for (const pid of toKill) killTree(pid);
  toKill.clear();
}
/** Records the main process pid of every desktop instance registered in `home`. */
function trackInstances(home) {
  for (const i of instanceFiles(home)) if (typeof i.pid === "number") toKill.add(i.pid);
}

/**
 * Starts `bin` with ELECTRON_RUN_AS_NODE=1 and a Node script that writes `marker`; true if the marker appeared.
 * The script is a file passed first (as Node, the app flags after it are the script's own arguments; `-e` would
 * reject them as unknown Node options), so the same command line also starts the app on a temp folder.
 */
async function runsAsNode(bin, tmp, name) {
  const s = sandbox(tmp, name);
  const marker = path.join(tmp, `${name}.marker`);
  const script = path.join(tmp, `${name}.cjs`);
  fs.writeFileSync(script, `require("fs").writeFileSync(${JSON.stringify(marker)}, "node");\n`);
  const child = spawn(bin, [script, `--cwd=${s.project}`, `--user-data-dir=${s.userData}`], {
    env: cleanEnv({ ELECTRON_RUN_AS_NODE: "1", ORTHEX_HOME: s.home, ORTHEX_DEV_GATE: "1" }),
    stdio: "ignore",
  });
  toKill.add(child.pid);
  // As Node it writes the marker and exits at once; as the app it registers a desktop instance for the folder.
  await until(
    () => fs.existsSync(marker) || instanceFiles(s.home).some((i) => i.desktop === true),
    `${name} to start as Node or as the app`,
  );
  trackInstances(s.home);
  killAll();
  return fs.existsSync(marker);
}

/**
 * Starts the app (`bin` plus `script` for the dev binary) with `--inspect=0`; true if the Node inspector started.
 * Electron prints "Debugger listening on" at startup, before the app registers its desktop instance.
 */
async function inspectorStarts(bin, script, tmp, name) {
  const s = sandbox(tmp, name);
  const child = spawn(bin, [...script, "--inspect=0", `--cwd=${s.project}`, `--user-data-dir=${s.userData}`], {
    env: cleanEnv({ ORTHEX_HOME: s.home, ORTHEX_DEV_GATE: "1" }),
    stdio: ["ignore", "ignore", "pipe"],
  });
  toKill.add(child.pid);
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  await until(() => instanceFiles(s.home).some((i) => i.desktop === true), `${name} to register its instance`);
  trackInstances(s.home);
  killAll();
  return /Debugger listening on ws:\/\//.test(stderr);
}

if (process.platform !== "win32") throw new Error("The packaged smoke test is Windows-only.");
if (!fs.existsSync(exe)) throw new Error(`Missing ${exe}: run \`npm run dist -w orthex-desktop\` first.`);

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "orthex-packaged-")));
let browser;
try {
  const { project, home, userData } = sandbox(tmp, "main");
  const fakeModel = path.join(tmp, "fake-model.json");
  fs.writeFileSync(fakeModel, JSON.stringify([[{ text: FAKE_ANSWER }]]));

  const child = spawn(exe, [`--cwd=${project}`, `--user-data-dir=${userData}`, "--remote-debugging-port=0"], {
    env: cleanEnv({ ORTHEX_HOME: home, ORTHEX_DEV_GATE: "1", ORTHEX_FAKE_MODEL: fakeModel }),
    stdio: ["ignore", "ignore", "pipe"],
  });
  toKill.add(child.pid);
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  await until(() => /DevTools listening on ws:\/\//.test(stderr), "Orthex.exe's remote debugging endpoint");
  const ws = /DevTools listening on (ws:\/\/\S+)/.exec(stderr)[1];
  browser = await chromium.connectOverCDP(ws);
  const context = browser.contexts()[0];
  await until(() => context.pages().some((p) => p.url().startsWith("http://127.0.0.1:")), "the app window");
  const page = context.pages().find((p) => p.url().startsWith("http://127.0.0.1:"));

  check(/^http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]{64}$/.test(page.url()), `opens the folder's local server (${new URL(page.url()).origin})`);

  await page.waitForFunction(() => globalThis.__orthex?.status.ready === true, undefined, { timeout: 30_000 });
  check(true, "boots the CRT");

  const input = page.locator("#terminal-input");
  await input.fill("say hello", { force: true });
  await input.press("Enter");
  await page.waitForFunction(
    (answer) => (globalThis.__orthex?.status.transcript ?? []).join("\n").includes(answer),
    FAKE_ANSWER,
    { timeout: 30_000 },
  );
  check(true, "answers a prompt with the fake model");

  const list = instanceFiles(home);
  check(list.length === 1 && list[0].desktop === true && list[0].cwd === project, "registers one desktop instance for the folder");
  const mainPid = list[0].pid;
  toKill.add(mainPid);

  const desktopFile = JSON.parse(fs.readFileSync(path.join(home, "desktop.json"), "utf8"));
  check(path.resolve(desktopFile.exe) === path.resolve(exe) && desktopFile.args === undefined, "desktop.json points at Orthex.exe, packaged");

  // Quit the way a user does: close the only window (the app quits when its last window closes).
  spawnSync("taskkill", ["/PID", String(mainPid)], { stdio: "ignore" }); // WM_CLOSE to its windows, no /F
  await until(() => child.exitCode !== null && !alive(mainPid), "the app to exit");
  await browser.close().catch(() => {});
  browser = undefined;
  toKill.clear();
  check(instanceFiles(home).length === 0, "quitting removes the instance file");

  check(await inspectorStarts(devElectron, [mainJs], tmp, "dev-inspect"), "control: the dev Electron starts the Node inspector with --inspect");
  check(!(await inspectorStarts(exe, [], tmp, "packaged-inspect")), "Orthex.exe ignores --inspect (NodeCliInspectArguments fuse off)");

  check(await runsAsNode(devElectron, tmp, "dev-electron"), "control: the dev Electron runs as Node with ELECTRON_RUN_AS_NODE=1");
  check(!(await runsAsNode(exe, tmp, "packaged")), "Orthex.exe ignores ELECTRON_RUN_AS_NODE=1 (RunAsNode fuse off)");

  console.log("packaged smoke: all checks passed");
} finally {
  await browser?.close().catch(() => {});
  killAll();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
