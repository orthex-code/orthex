import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/cli.js");
const KEY_VARS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "OPENROUTER_API_KEY"];

let home: string;
let project: string;
let fakeModel: string;
const children: ChildProcess[] = [];

beforeAll(() => {
  if (!fs.existsSync(CLI)) throw new Error(`Build the CLI first (npm run build -w orthex-code): ${CLI} is missing`);
});

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-cli-home-"));
  project = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-cli-proj-"));
  fs.writeFileSync(path.join(project, "a.txt"), "alpha\n");
  fakeModel = path.join(home, "fake-model.json");
  fs.writeFileSync(
    fakeModel,
    JSON.stringify([
      [{ tool: { name: "edit_file", input: { path: "a.txt", old_string: "alpha", new_string: "beta" } } }],
      [{ text: "ok" }],
    ]),
  );
});

afterEach(async () => {
  // Windows keeps the project folder locked while a child still runs in it.
  await Promise.all(
    children.splice(0).map((c) =>
      c.exitCode !== null || c.signalCode !== null
        ? undefined
        : new Promise<void>((resolve) => {
            c.once("exit", () => resolve());
            c.kill();
          }),
    ),
  );
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(project, { recursive: true, force: true });
});

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

function env(extra: Record<string, string>): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = { ...process.env, ORTHEX_HOME: home };
  for (const k of ["ORTHEX_DEV_GATE", "ORTHEX_FAKE_MODEL", "FORCE_COLOR", ...KEY_VARS]) delete e[k];
  return { ...e, ...extra };
}

function start(args: string[], extra: Record<string, string> = {}): ChildProcess {
  const child = spawn(process.execPath, [CLI, ...args], { cwd: project, env: env(extra), stdio: "pipe" });
  children.push(child);
  return child;
}

function run(args: string[], extra: Record<string, string> = {}, stdin = ""): Promise<Run> {
  const child = start(args, extra);
  let stdout = "";
  let stderr = "";
  child.stdout!.on("data", (d) => (stdout += String(d)));
  child.stderr!.on("data", (d) => (stderr += String(d)));
  child.stdin!.end(stdin);
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, stdout, stderr })));
}

const devGate = () => ({ ORTHEX_DEV_GATE: "1", ORTHEX_FAKE_MODEL: fakeModel });
const readA = () => fs.readFileSync(path.join(project, "a.txt"), "utf8");
const readConfig = () => JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"));

describe("orthex -p", () => {
  it("applies the edit in auto-edit mode and exits 0", async () => {
    const r = await run(["-p", "change a", "--mode", "auto-edit"], devGate());
    expect(r.stderr).toBe("DEV GATE\n");
    expect(r.code).toBe(0);
    expect(r.stdout).not.toContain("DEV GATE");
    expect(r.stdout).toContain("✓ edit a.txt");
    expect(r.stdout).toContain("ok");
    expect(r.stdout).not.toContain("\x1b[");
    expect(readA()).toBe("beta\n");
    // --mode applies to this run only.
    expect(fs.existsSync(path.join(home, "config.json"))).toBe(false);
  });

  it("refuses the edit without a TTY in ask mode and exits 2", async () => {
    const r = await run(["-p", "change a", "--mode", "ask"], devGate());
    expect(r.code).toBe(2);
    expect(r.stdout).toContain("+beta");
    expect(r.stdout).toContain("no TTY");
    expect(readA()).toBe("alpha\n");
  });

  it("exits 3 when the gate is locked", async () => {
    const r = await run(["-p", "change a", "--mode", "auto-edit"], { ORTHEX_FAKE_MODEL: fakeModel });
    expect(r.code).toBe(3);
    expect(r.stdout + r.stderr).not.toContain("DEV GATE");
    expect(r.stdout + r.stderr).toContain("Orthex is locked");
    expect(readA()).toBe("alpha\n");
  });

  it("warns on stderr when the permission mode is full", async () => {
    const r = await run(["-p", "change a", "--mode", "full"], devGate());
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("WARNING: permission mode is FULL — edits and commands run without asking.");
    expect(r.stdout).not.toContain("WARNING");
    const ask = await run(["-p", "hi", "--mode", "ask"], devGate());
    expect(ask.stderr).not.toContain("WARNING");
  });

  it("exits 1 when the model fails", async () => {
    fs.writeFileSync(fakeModel, JSON.stringify([[{ error: "overloaded", status: 529 }]]));
    const r = await run(["-p", "hi"], devGate());
    expect(r.code).toBe(1);
  });
});

describe("orthex usage and subcommands", () => {
  it("exits 64 on a usage error", async () => {
    const r = await run(["--mode", "yolo"]);
    expect(r.code).toBe(64);
    expect(r.stderr).toContain("--mode");
  });

  it("logout", async () => {
    fs.writeFileSync(path.join(home, "auth.json"), JSON.stringify({ token: "x" }));
    const logout = await run(["logout"]);
    expect(logout.code).toBe(0);
    expect(fs.existsSync(path.join(home, "auth.json"))).toBe(false);
  });

  it("config set-key reads stdin and config show masks it", async () => {
    const set = await run(["config", "set-key", "openai"], {}, "sk-test-abcd1234\n");
    expect(set.code).toBe(0);
    expect(set.stdout).not.toContain("sk-test-abcd1234");
    expect(readConfig().keys.openai).toBe("sk-test-abcd1234");
    const show = await run(["config", "show"]);
    expect(show.code).toBe(0);
    expect(show.stdout).toContain("sk-…1234");
    expect(show.stdout).not.toContain("sk-test-abcd1234");
  });

  it("config set validates the value", async () => {
    expect((await run(["config", "set", "mode", "auto-edit"])).code).toBe(0);
    expect(readConfig().mode).toBe("auto-edit");
    expect((await run(["config", "set", "mode", "yolo"])).code).toBe(64);
    expect((await run(["config", "set", "provider", "acme"])).code).toBe(64);
    expect((await run(["config", "set-key", "openai"], {}, "")).code).toBe(64);
    expect((await run(["config", "set-key", "openai"], {}, "sk-test-one\nsk-test-two\n")).code).toBe(64);
    expect((await run(["config", "set-key", "openai"], {}, "sk-test one")).code).toBe(64);
    expect(readConfig().keys).toEqual({});
    expect(readConfig().mode).toBe("auto-edit");
  });
});

/** Starts `orthex` (UI mode) and resolves once it prints its url. */
async function startUi(
  args: string[],
): Promise<{ child: ChildProcess; url: string; output: () => string; errors: () => string }> {
  const child = start(args, devGate());
  child.stdin!.end();
  let out = "";
  let err = "";
  child.stderr!.on("data", (d) => (err += String(d)));
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no url in: ${out}`)), 15_000);
    child.stdout!.on("data", (d) => {
      out += String(d);
      const m = /Orthex running at (http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]{64})/.exec(out);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]!);
      }
    });
  });
  return { child, url, output: () => out, errors: () => err };
}

describe("orthex (ui)", () => {
  it("serves the UI, registers the instance, and a second launch reuses it", async () => {
    const { child, url, output, errors } = await startUi(["--no-open"]);
    expect(output()).toContain("Ctrl+C to stop");
    expect(errors()).not.toContain("WARNING");
    const files = fs.readdirSync(path.join(home, "instances"));
    expect(files).toEqual([`${child.pid}-${new URL(url).port}.json`]);
    const info = JSON.parse(fs.readFileSync(path.join(home, "instances", files[0]!), "utf8"));
    expect(info).toMatchObject({ pid: child.pid, desktop: false });
    const html = await (await fetch(url)).text();
    expect(html).toContain("<canvas");
    const font = await fetch(new URL("/fonts/Terminal-VT323.woff2", url));
    expect(font.status).toBe(200);

    const again = await run(["--no-open", "--mode", "ask"], devGate());
    expect(again.code).toBe(0);
    expect(again.stdout).toContain(url);
    expect(again.stdout).toContain("Ignored --mode");
  }, 30_000);

  it("never persists run-only flags when the UI saves a key", async () => {
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ provider: "anthropic", model: "m", mode: "ask", keys: {} }));
    const { url, errors } = await startUi(["--no-open", "--mode", "full", "--provider", "openai", "--model", "gpt-run-only"]);
    expect(errors()).toContain("WARNING: permission mode is FULL — edits and commands run without asking.");
    const { port, searchParams } = new URL(url);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${searchParams.get("token")}`, {
      origin: `http://127.0.0.1:${port}`,
    });
    const hello = await new Promise<{ state: { mode: string } }>((resolve, reject) => {
      ws.once("message", (d) => resolve(JSON.parse(String(d))));
      ws.once("error", reject);
    });
    expect(hello.state.mode).toBe("full");
    ws.send(JSON.stringify({ type: "setKey", provider: "openai", key: "sk-test-ui" }));
    const deadline = Date.now() + 5_000;
    while (readConfig().keys.openai !== "sk-test-ui" && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    ws.close();
    expect(readConfig()).toEqual({ provider: "anthropic", model: "m", mode: "ask", keys: { openai: "sk-test-ui" } });
  }, 30_000);
});
