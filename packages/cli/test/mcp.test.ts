import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ReadBuffer, serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { findInstance, OrthexRemote, type AgentEvent } from "@orthex/core";
import { clip, formatDone } from "../src/mcp";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/cli.js");
const KEY_VARS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "OPENROUTER_API_KEY"];

const LOCKED = "Orthex is locked. Run orthex login.";
const BUSY = "Orthex is busy with another task. Try again when it finishes.";
const CWD_ERROR = "cwd must be an absolute path to an existing folder.";
const HOME_OR_ROOT = "Refusing to start Orthex in your home folder or a drive root. Pass the project folder as cwd.";
/** Makes `dir` the home folder of the spawned process (os.homedir() reads USERPROFILE on Windows, HOME elsewhere). */
const homeAt = (dir: string): Record<string, string> => ({ HOME: dir, USERPROFILE: dir });

let home: string;
let project: string;
let fakeModel: string;
const clients: Client[] = [];
const children: ChildProcess[] = [];

beforeAll(() => {
  if (!fs.existsSync(CLI)) throw new Error(`Build the CLI first (npm run build -w orthex-code): ${CLI} is missing`);
});

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-mcp-home-"));
  project = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-mcp-proj-"));
  fs.writeFileSync(path.join(project, "a.txt"), "alpha\n");
  fakeModel = path.join(home, "fake-model.json");
  writeFake([[{ text: "hello from fake" }]]);
});

afterEach(async () => {
  // Closing ends the server's stdin; the server must then exit on its own (the transport kills it after 2 s).
  await Promise.all(clients.splice(0).map((c) => c.close()));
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

function writeFake(steps: unknown[][]): void {
  fs.writeFileSync(fakeModel, JSON.stringify(steps));
}

function env(extra: Record<string, string>): Record<string, string> {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) e[k] = v;
  const drop = ["ORTHEX_DEV_GATE", "ORTHEX_FAKE_MODEL", "ORTHEX_MCP_PERMISSION_TIMEOUT_MS", "ORTHEX_NO_DESKTOP", "ORTHEX_DESKTOP_WAIT_MS", "ELECTRON_RUN_AS_NODE", "FORCE_COLOR"];
  for (const k of [...drop, ...KEY_VARS]) delete e[k];
  return { ...e, ORTHEX_HOME: home, ORTHEX_NO_OPEN: "1", ...extra };
}

const devGate = (): Record<string, string> => ({ ORTHEX_DEV_GATE: "1", ORTHEX_FAKE_MODEL: fakeModel });

async function connect(extra: Record<string, string> = devGate()): Promise<{ client: Client; transport: StdioClientTransport; stderr: () => string }> {
  const transport = new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp"], cwd: project, env: env(extra), stderr: "pipe" });
  let err = "";
  transport.stderr!.on("data", (d) => (err += String(d)));
  const client = new Client({ name: "orthex-test", version: "0.0.0" });
  await client.connect(transport);
  clients.push(client);
  return { client, transport, stderr: () => err };
}

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };
const textOf = (r: unknown): string => (r as ToolResult).content.map((c) => c.text).join("\n");

async function status(client: Client): Promise<string> {
  return textOf(await client.callTool({ name: "orthex_status", arguments: {} }));
}

async function waitForStatus(client: Client, re: RegExp, ms = 10_000): Promise<string> {
  const deadline = Date.now() + ms;
  let s = await status(client);
  while (!re.test(s) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    s = await status(client);
  }
  return s;
}

const instanceFiles = (): string[] => {
  try {
    return fs.readdirSync(path.join(home, "instances"));
  } catch {
    return [];
  }
};

describe("orthex mcp", () => {
  it("lists exactly orthex_task and orthex_status", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["orthex_status", "orthex_task"]);
    expect(client.getServerVersion()?.name).toBe("orthex");
  });

  it("runs a task in a started core that registers its instance", async () => {
    const { client, transport } = await connect();
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toMatch(/^hello from fake\n\nSession: \S+$/);
    const files = instanceFiles();
    expect(files).toHaveLength(1);
    const info = JSON.parse(fs.readFileSync(path.join(home, "instances", files[0]!), "utf8"));
    expect(files[0]).toBe(`${transport.pid}-${info.port}.json`);
    expect(info).toMatchObject({ pid: transport.pid, desktop: false });
    expect(info.cwd).toBe(fs.realpathSync.native(project));
    // The token never reaches tool results.
    expect(textOf(r)).not.toContain(info.token);
  }, 30_000);

  it("registers one instance file per started core when serving two folders", async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-mcp-proj2-"));
    const saved = process.env.ORTHEX_HOME;
    try {
      const { client, transport } = await connect();
      for (const cwd of [project, other]) {
        const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi", cwd } })) as ToolResult;
        expect(textOf(r)).toMatch(/^hello from fake/);
      }
      const files = instanceFiles();
      expect(files).toHaveLength(2);
      for (const f of files) expect(f).toMatch(new RegExp(`^${transport.pid}-\\d+\\.json$`));
      process.env.ORTHEX_HOME = home;
      const a = findInstance(project);
      const b = findInstance(other);
      expect(a?.pid).toBe(transport.pid);
      expect(b?.pid).toBe(transport.pid);
      expect(a?.port).not.toBe(b?.port);
      await client.close();
      expect(instanceFiles()).toEqual([]);
    } finally {
      if (saved === undefined) delete process.env.ORTHEX_HOME;
      else process.env.ORTHEX_HOME = saved;
      fs.rmSync(other, { recursive: true, force: true });
    }
  }, 30_000);

  it("caps the turn at auto-edit and returns the waiting text when a permission stays unanswered", async () => {
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ provider: "anthropic", model: "m", mode: "full", keys: {} }));
    writeFake([[{ tool: { name: "run_command", input: { command: "node -e 1" } } }], [{ text: "ran" }]]);
    const { client } = await connect({ ...devGate(), ORTHEX_MCP_PERMISSION_TIMEOUT_MS: "300" });
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "run it" } })) as ToolResult;
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toBe(
      "Waiting for your permission in the Orthex window (run_command: node -e 1). The task keeps running; call orthex_status to see the result.",
    );
    // The turn is still running in the core: a second task is refused as busy.
    const again = (await client.callTool({ name: "orthex_task", arguments: { prompt: "another" } })) as ToolResult;
    expect(again.isError).toBe(true);
    expect(textOf(again)).toBe(BUSY);
    expect(await status(client)).toMatch(/\(busy\)/);
  }, 30_000);

  it("refuses to start a core in the home folder or a drive root", async () => {
    const { client } = await connect({ ...devGate(), ...homeAt(project) });
    const atHome = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(atHome.isError).toBe(true);
    expect(textOf(atHome)).toBe(HOME_OR_ROOT);
    const root = path.parse(project).root;
    const atRoot = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi", cwd: root } })) as ToolResult;
    expect(atRoot.isError).toBe(true);
    expect(textOf(atRoot)).toBe(HOME_OR_ROOT);
    expect(instanceFiles()).toEqual([]);
  }, 30_000);

  it("returns a failed model call as a tool error", async () => {
    writeFake([[{ error: "overloaded", status: 400 }]]);
    const { client } = await connect();
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/^Stopped: /);
  }, 30_000);

  it("shows the last task whole in orthex_status, up to 10 000 characters", async () => {
    const long = "a".repeat(300);
    const huge = "b".repeat(12_000);
    writeFake([[{ text: long }], [{ text: huge }]]);
    const { client } = await connect();
    await client.callTool({ name: "orthex_task", arguments: { prompt: "one" } });
    expect(await status(client)).toContain(`\nLast task: ${long}\n\nSession: `);
    await client.callTool({ name: "orthex_task", arguments: { prompt: "two" } });
    expect((await status(client)).endsWith(`\nLast task: ${"b".repeat(10_000)}[…truncated]`)).toBe(true);
  }, 30_000);

  it("logs one line to stderr when the permission timeout is invalid", async () => {
    const { client, stderr } = await connect({ ...devGate(), ORTHEX_MCP_PERMISSION_TIMEOUT_MS: "2m" });
    await client.listTools();
    expect(stderr()).toContain("ORTHEX_MCP_PERMISSION_TIMEOUT_MS must be a positive number of milliseconds; using 120000.");
  });

  it("rejects a relative cwd", async () => {
    fs.mkdirSync(path.join(project, "src"));
    const { client } = await connect();
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi", cwd: "src" } })) as ToolResult;
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe(CWD_ERROR);
    const missing = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi", cwd: path.join(project, "nope") } })) as ToolResult;
    expect(textOf(missing)).toBe(CWD_ERROR);
    expect(instanceFiles()).toEqual([]);
  });

  it("is locked without a login", async () => {
    const { client } = await connect({ ORTHEX_FAKE_MODEL: fakeModel });
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe(LOCKED);
    expect(instanceFiles()).toEqual([]);
    expect(await status(client)).toContain("Login: LOCKED");
  });

  it("reports login, model, mode, instances and the last task", async () => {
    const { client } = await connect();
    const before = await status(client);
    expect(before).toContain("Login: DEV");
    expect(before).toMatch(/^Model: anthropic\/\S+ \((key set|no key)\)$/m);
    expect(before).toContain("Mode: ask");
    await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } });
    const after = await status(client);
    expect(after).toMatch(/^Instances: .+ \(idle\)$/m);
    expect(after).toMatch(/^Last task: hello from fake/m);
  }, 30_000);

  it("sends a progress notification per tool start and end and lists changed files", async () => {
    // The cap never raises the mode: edits run without asking only when the config allows it.
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ provider: "anthropic", model: "m", mode: "auto-edit", keys: {} }));
    writeFake([[{ tool: { name: "edit_file", input: { path: "a.txt", old_string: "alpha", new_string: "beta" } } }], [{ text: "edited" }]]);
    const { client } = await connect();
    const progress: { progress: number; message?: string }[] = [];
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "edit a" } }, undefined, {
      onprogress: (p) => progress.push(p),
    })) as ToolResult;
    expect(textOf(r)).toMatch(/^edited\n\nFiles changed:\n- a\.txt\nSession: \S+$/);
    expect(fs.readFileSync(path.join(project, "a.txt"), "utf8")).toBe("beta\n");
    const messages = progress.map((p) => p.message);
    expect(messages).toContain("edit a.txt");
    expect(messages).toContain("edit a.txt (+1 −1)");
    for (let i = 1; i < progress.length; i++) expect(progress[i]!.progress).toBeGreaterThan(progress[i - 1]!.progress);
  }, 30_000);

  it("sends heartbeats while the task runs", async () => {
    writeFake([[{ tool: { name: "run_command", input: { command: "node -e 1" } } }], [{ text: "ran" }]]);
    const { client } = await connect({ ...devGate(), ORTHEX_MCP_PERMISSION_TIMEOUT_MS: "1500", ORTHEX_MCP_HEARTBEAT_MS: "200" });
    const messages: (string | undefined)[] = [];
    const r = await client.callTool({ name: "orthex_task", arguments: { prompt: "run it" } }, undefined, {
      onprogress: (p) => messages.push(p.message),
    });
    expect(textOf(r)).toContain("Waiting for your permission");
    expect(messages).toContain("run node -e 1");
    expect(messages.filter((m) => m === "Orthex is working…").length).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it("interrupts the task when the request is cancelled", async () => {
    writeFake([[{ tool: { name: "run_command", input: { command: "node -e 1" } } }], [{ text: "ran" }]]);
    const { client } = await connect();
    const ac = new AbortController();
    const call = client.callTool({ name: "orthex_task", arguments: { prompt: "run it" } }, undefined, {
      signal: ac.signal,
      onprogress: () => ac.abort(),
    });
    await expect(call).rejects.toThrow();
    const s = await waitForStatus(client, /^Last task: Stopped: interrupted\./m);
    expect(s).toMatch(/^Last task: Stopped: interrupted\./m);
    expect(s).toMatch(/\(idle\)/);
  }, 30_000);
});

/** Starts `orthex --no-open` (UI mode) in the project and resolves with its port and token once it prints its url. */
async function startUi(): Promise<{ child: ChildProcess; port: number; token: string }> {
  const child = spawn(process.execPath, [CLI, "--no-open"], { cwd: project, env: env(devGate()), stdio: "pipe" });
  children.push(child);
  child.stdin!.end();
  child.stderr!.resume();
  let out = "";
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no url in: ${out}`)), 15_000);
    child.stdout!.on("data", (d) => {
      out += String(d);
      const m = /Orthex running at http:\/\/127\.0\.0\.1:(\d+)\/\?token=([0-9a-f]{64})/.exec(out);
      if (m) {
        clearTimeout(timer);
        resolve({ child, port: Number(m[1]), token: m[2]! });
      }
    });
  });
}

describe("orthex mcp with a running orthex", () => {
  it("attaches under other spellings of the folder instead of starting a second core", async () => {
    writeFake([[{ text: "hello from fake" }], [{ text: "hello again" }]]);
    const ui = await startUi();
    const { client } = await connect();
    const slashes = project.replace(/\\/g, "/");
    const r1 = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi", cwd: slashes } })) as ToolResult;
    expect(textOf(r1)).toMatch(/^hello from fake/);
    const r2 = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi", cwd: project + path.sep } })) as ToolResult;
    expect(textOf(r2)).toMatch(/^hello again/);
    expect(instanceFiles()).toEqual([`${ui.child.pid}-${ui.port}.json`]);
  }, 30_000);

  it("attaches to a running orthex in the home folder", async () => {
    await startUi();
    const { client } = await connect({ ...devGate(), ...homeAt(project) });
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toMatch(/^hello from fake/);
  }, 30_000);

  it("interrupts its turn on the attached instance when the client goes away", async () => {
    writeFake([[{ tool: { name: "run_command", input: { command: "node -e 1" } } }], [{ text: "ran" }]]);
    const ui = await startUi();
    const watcher = await OrthexRemote.connect({ port: ui.port, token: ui.token });
    const done = new Promise<AgentEvent>((resolve) => watcher.onEvent((e) => e.type === "done" && resolve(e)));
    const { client } = await connect();
    const started = new Promise<void>((resolve) => {
      client.callTool({ name: "orthex_task", arguments: { prompt: "run it" } }, undefined, { onprogress: () => resolve() }).catch(() => {});
    });
    await started;
    await client.close();
    expect(await done).toEqual({ type: "done", reason: "interrupted" });
    expect(watcher.state().busy).toBe(false);
    await watcher.close();
  }, 30_000);
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
};

async function waitUntil(fn: () => boolean, ms = 10_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!fn() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  return fn();
}

/** Kills a process and its children. */
function killTree(pid: number): void {
  if (!alive(pid)) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(pid, "SIGKILL");
  } catch {
    // already gone
  }
}

describe("orthex mcp with the desktop app", () => {
  let bundleDir: string;
  let fakeDesktop: string;
  /** node under the dev exe's name, so desktop.json args are honoured. */
  let electron: string;

  beforeAll(async () => {
    // The fake desktop runs the core from its source, bundled with its dependencies like the real app.
    bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-fake-desktop-"));
    fakeDesktop = path.join(bundleDir, "fake-desktop.cjs");
    await build({
      entryPoints: [path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures/fake-desktop.ts")],
      outfile: fakeDesktop,
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node20",
      external: ["bufferutil", "utf-8-validate"],
      alias: { "@orthex/core": path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../core/src/index.ts") },
      logLevel: "silent",
    });
    electron = path.join(bundleDir, process.platform === "win32" ? "electron.exe" : "electron");
    try {
      fs.linkSync(process.execPath, electron);
    } catch {
      fs.copyFileSync(process.execPath, electron);
      fs.chmodSync(electron, 0o755);
    }
  }, 60_000);

  afterAll(() => {
    fs.rmSync(bundleDir, { recursive: true, force: true });
  });

  /** What the fake desktop recorded: its pid and argv; undefined when it never ran. */
  const desktopRun = (): { pid: number; argv: string[]; runAsNode: string | null } | undefined => {
    try {
      return JSON.parse(fs.readFileSync(path.join(home, "fake-desktop.json"), "utf8"));
    } catch {
      return undefined;
    }
  };

  const writeDesktopJson = (exe: string, args?: string[]): void => {
    fs.writeFileSync(path.join(home, "desktop.json"), JSON.stringify({ exe, version: "0.1.0", lastFolder: null, ...(args && { args }) }));
  };

  const instances = (): { pid: number; port: number; token: string; desktop: boolean; cwd: string }[] =>
    instanceFiles().map((f) => JSON.parse(fs.readFileSync(path.join(home, "instances", f), "utf8")));

  afterEach(async () => {
    // Before the shared afterEach removes the home folder: the fake desktop is detached, kill its tree.
    await Promise.all(clients.splice(0).map((c) => c.close()));
    const run = desktopRun();
    if (run) {
      killTree(run.pid);
      await waitUntil(() => !alive(run.pid));
    }
  });

  it("opens the desktop app for the folder and attaches to its core, which outlives the MCP server", async () => {
    writeDesktopJson(electron, [fakeDesktop]);
    // As under an Electron-based host (VS Code, Cursor): the app must not inherit it.
    const { client, transport, stderr } = await connect({ ...devGate(), ELECTRON_RUN_AS_NODE: "1" });
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toMatch(/^hello from fake/);

    const real = fs.realpathSync.native(project);
    expect(stderr()).toContain(`Opened Orthex desktop for ${real}.`);
    expect(stderr()).not.toContain("Orthex started for");
    const run = desktopRun()!;
    expect(run.argv).toEqual([fakeDesktop, `--cwd=${real}`]);
    expect(run.runAsNode).toBeNull();
    const [info, ...rest] = instances();
    expect(rest).toEqual([]);
    expect(info).toMatchObject({ pid: run.pid, desktop: true, cwd: real });
    expect(run.argv.join(" ")).not.toContain(info!.token);
    expect(stderr()).not.toContain(info!.token);

    // Closing the host leaves the app and its core running.
    const mcpPid = transport.pid!;
    await client.close();
    clients.splice(clients.indexOf(client), 1);
    expect(await waitUntil(() => !alive(mcpPid))).toBe(true);
    expect(alive(run.pid)).toBe(true);
    expect(instances()).toEqual([info]);
  }, 60_000);

  it("starts an in-process core when ORTHEX_NO_DESKTOP=1", async () => {
    writeDesktopJson(electron, [fakeDesktop]);
    const { client, transport, stderr } = await connect({ ...devGate(), ORTHEX_NO_DESKTOP: "1" });
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(textOf(r)).toMatch(/^hello from fake/);
    expect(desktopRun()).toBeUndefined();
    expect(instances()).toEqual([expect.objectContaining({ pid: transport.pid, desktop: false })]);
    expect(stderr()).not.toContain("Orthex desktop");
    expect(stderr()).toContain("Orthex started for");
  }, 30_000);

  it("does not try the desktop app when desktop.json points to a missing exe", async () => {
    writeDesktopJson(path.join(home, "gone", "Orthex.exe"));
    const { client, transport, stderr } = await connect();
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(textOf(r)).toMatch(/^hello from fake/);
    expect(instances()).toEqual([expect.objectContaining({ pid: transport.pid, desktop: false })]);
    expect(stderr()).not.toContain("Orthex desktop");
  }, 30_000);

  it("falls back to an in-process core with one stderr line when the app never opens the folder", async () => {
    writeDesktopJson(electron, [fakeDesktop]);
    const { client, transport, stderr } = await connect({ ...devGate(), ORTHEX_FAKE_DESKTOP: "silent", ORTHEX_DESKTOP_WAIT_MS: "1500" });
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(textOf(r)).toMatch(/^hello from fake/);
    expect(desktopRun()).toBeDefined();
    expect(instances()).toEqual([expect.objectContaining({ pid: transport.pid, desktop: false })]);
    const lines = stderr()
      .split(/\r?\n/)
      .filter((l) => l.includes("Orthex desktop"));
    expect(lines).toEqual(["Could not open Orthex desktop (desktop did not start in time); using a browser tab."]);
    // The app that did not open the folder in time was stopped.
    expect(await waitUntil(() => !alive(desktopRun()!.pid))).toBe(true);
  }, 30_000);

  it("stops an app that would register late, so the folder ends up with exactly one core", async () => {
    writeDesktopJson(electron, [fakeDesktop]);
    const { client, transport, stderr } = await connect({ ...devGate(), ORTHEX_FAKE_DESKTOP_DELAY_MS: "3000", ORTHEX_DESKTOP_WAIT_MS: "1500" });
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(textOf(r)).toMatch(/^hello from fake/);
    expect(stderr()).toContain("Could not open Orthex desktop (desktop did not start in time); using a browser tab.");
    // Past the moment the app would have registered.
    await new Promise((res) => setTimeout(res, 3000));
    const live = instances().filter((i) => alive(i.pid));
    expect(live).toEqual([expect.objectContaining({ pid: transport.pid, desktop: false })]);
    expect(alive(desktopRun()!.pid)).toBe(false);
  }, 30_000);

  it("opens a folder whose path has a space", async () => {
    const spaced = path.join(project, "my project");
    fs.mkdirSync(spaced);
    writeDesktopJson(electron, [fakeDesktop]);
    const { client, stderr } = await connect();
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi", cwd: spaced } })) as ToolResult;
    expect(textOf(r)).toMatch(/^hello from fake/);
    const real = fs.realpathSync.native(spaced);
    expect(stderr()).toContain(`Opened Orthex desktop for ${real}.`);
    expect(desktopRun()!.argv).toEqual([fakeDesktop, `--cwd=${real}`]);
    expect(instances()).toEqual([expect.objectContaining({ pid: desktopRun()!.pid, desktop: true, cwd: real })]);
  }, 30_000);

  it("refuses the home folder before opening the desktop app", async () => {
    writeDesktopJson(electron, [fakeDesktop]);
    const { client } = await connect({ ...devGate(), ...homeAt(project) });
    const r = (await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } })) as ToolResult;
    expect(textOf(r)).toBe(HOME_OR_ROOT);
    expect(desktopRun()).toBeUndefined();
  }, 30_000);
});

describe("clip", () => {
  it("keeps short text and cuts long text with a marker", () => {
    expect(clip("abc", 3)).toBe("abc");
    expect(clip("abcd", 3)).toBe("abc[…truncated]");
  });
});

/** A client transport over a child we spawn ourselves, so its raw stdout and exit can be checked. */
class RawStdioTransport implements Transport {
  onmessage?: (m: JSONRPCMessage) => void;
  onclose?: () => void;
  onerror?: (e: Error) => void;
  raw = "";
  stderr = "";
  private readonly buf = new ReadBuffer();
  readonly exited: Promise<number | null>;
  constructor(readonly child: ChildProcess) {
    child.stdout!.on("data", (d: Buffer) => {
      this.raw += d.toString("utf8");
      this.buf.append(d);
      for (let m = this.buf.readMessage(); m; m = this.buf.readMessage()) this.onmessage?.(m);
    });
    child.stderr!.on("data", (d) => (this.stderr += String(d)));
    this.exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  }
  async start(): Promise<void> {}
  async send(m: JSONRPCMessage): Promise<void> {
    this.child.stdin!.write(serializeMessage(m));
  }
  async close(): Promise<void> {
    this.child.stdin!.end();
    this.onclose?.();
  }
}

describe("orthex mcp stdout", () => {
  it("writes only JSON-RPC to stdout, logs to stderr, and exits 0 when stdin ends", async () => {
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ provider: "anthropic", model: "m", mode: "full", keys: {} }));
    const child = spawn(process.execPath, [CLI, "mcp"], { cwd: project, env: env(devGate()), stdio: "pipe" });
    const transport = new RawStdioTransport(child);
    const kill = setTimeout(() => child.kill(), 20_000);
    try {
      const client = new Client({ name: "orthex-test", version: "0.0.0" });
      await client.connect(transport);
      await client.listTools();
      const r = await client.callTool({ name: "orthex_task", arguments: { prompt: "hi" } });
      expect(textOf(r)).toContain("hello from fake");
      await client.callTool({ name: "orthex_status", arguments: {} });
      const files = instanceFiles();
      expect(files).toHaveLength(1);
      const { token } = JSON.parse(fs.readFileSync(path.join(home, "instances", files[0]!), "utf8"));

      await client.close();
      expect(await transport.exited).toBe(0);
      expect(instanceFiles()).toEqual([]);

      const lines = transport.raw.split("\n").filter((l) => l.trim());
      expect(lines.length).toBeGreaterThan(2);
      for (const l of lines) expect(JSON.parse(l)).toMatchObject({ jsonrpc: "2.0" });
      expect(transport.stderr).toContain("DEV GATE");
      expect(transport.stderr).toContain("WARNING: permission mode is FULL");
      expect(transport.raw + transport.stderr).not.toContain(token);
    } finally {
      clearTimeout(kill);
      if (child.exitCode === null) child.kill();
    }
  }, 30_000);
});

describe("formatDone", () => {
  const base = { reason: "stop" as const, text: "All set.\n", changed: [] as string[], commands: [] as { summary: string; ok: boolean }[], sessionId: "s1" };

  it("lists files and commands, omitting empty sections", () => {
    expect(
      formatDone({ ...base, changed: ["a.ts"], commands: [{ summary: "run npm test (exit 0)", ok: true }] }),
    ).toBe("All set.\n\nFiles changed:\n- a.ts\nCommands run:\n- run npm test (exit 0)\nSession: s1");
    expect(formatDone(base)).toBe("All set.\n\nSession: s1");
  });

  it("starts with a Stopped line when the turn did not end normally", () => {
    expect(formatDone({ ...base, reason: "max_steps" })).toBe("Stopped: step limit reached.\nAll set.\n\nSession: s1");
    expect(formatDone({ ...base, reason: "interrupted", text: "" })).toBe("Stopped: interrupted.\n\nSession: s1");
    expect(formatDone({ ...base, reason: "error", text: "" }, "Model call failed: overloaded")).toBe(
      "Stopped: Model call failed: overloaded\n\nSession: s1",
    );
  });
});
