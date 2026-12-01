import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseArgs, USAGE } from "../src/args";
import { runRemoteServe } from "../src/remote-serve";

const saved: Record<string, string | undefined> = {};
let home: string;
let cwd: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-rs-"));
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-rs-cwd-"));
  for (const k of ["ORTHEX_HOME", "ORTHEX_DEV_GATE"]) saved[k] = process.env[k];
  process.env.ORTHEX_HOME = home;
  process.env.ORTHEX_DEV_GATE = "1";
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of [home, cwd]) fs.rmSync(d, { recursive: true, force: true });
});

const TOKEN = "t".repeat(64);
const ORIGIN = "https://orthex.example";

describe("orthex remote-serve", () => {
  it("is a hidden command", () => {
    expect(parseArgs(["remote-serve"])).toEqual({ cmd: "remote-serve" });
    expect(USAGE).not.toContain("remote-serve");
  });

  it("needs a gate token", async () => {
    await expect(runRemoteServe({ cwd, stdout: process.stdout, env: {} })).rejects.toThrow(/ORTHEX_GATE_TOKEN/);
  });

  it("serves the configured origin, hides its token from the env and exits when idle", async () => {
    const out: string[] = [];
    const env: NodeJS.ProcessEnv = {
      ORTHEX_GATE_TOKEN: "dev",
      ORTHEX_REMOTE_TOKEN: TOKEN,
      ORTHEX_REMOTE_ORIGIN: ORIGIN,
      ORTHEX_REMOTE_PORT: "39" + String(100 + Math.floor(Math.random() * 800)),
      ORTHEX_REMOTE_IDLE_MS: "300",
      ORTHEX_REMOTE_TTL_MS: "60000",
    };
    const port = Number(env.ORTHEX_REMOTE_PORT);
    let exited: (code: number) => void = () => {};
    const exitedP = new Promise<number>((r) => (exited = r));
    await runRemoteServe({ cwd, stdout: { write: (s: string) => out.push(s) } as never, env, exit: exited });
    expect(env.ORTHEX_REMOTE_TOKEN).toBeUndefined();
    expect(out.join("")).not.toContain(TOKEN);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${TOKEN}`, { headers: { origin: ORIGIN } });
    const hello = await new Promise<{ type: string; state: { keySet: boolean } }>((r) => ws.once("message", (d) => r(JSON.parse(String(d)))));
    expect(hello.type).toBe("hello");
    ws.send(JSON.stringify({ type: "setKey", provider: "anthropic", key: "sk-memory-only" }));
    await new Promise((r) => setTimeout(r, 100));
    expect(fs.readdirSync(home).some((f) => fs.readFileSync(path.join(home, f), "utf8").includes("sk-memory-only"))).toBe(false);
    ws.close();
    expect(await exitedP).toBe(0);
    expect(out.join("")).toContain("stopping (idle)");
  });
});
