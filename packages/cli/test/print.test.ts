import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentEvent } from "@orthex/core";
import { maskKey } from "../src/config-cmd";
import { exitCodeFor, formatEvent, runPrint } from "../src/print";
import { FULL_MODE_WARNING, HOME_DIR_WARNING, startupWarnings } from "../src/warnings";

const BLUE = "\x1b[38;2;124;196;255m";
const DOWN = "\x1b[38;2;255;132;102m";

const events: AgentEvent[] = [
  { type: "user", text: "fix it" },
  { type: "text", delta: "Looking." },
  { type: "tool_start", id: "1", name: "edit_file", summary: "edit a.ts" },
  { type: "tool_end", id: "1", ok: true, summary: "edit a.ts (+1 −1)" },
  { type: "tool_end", id: "2", ok: false, summary: "run npm test (exit 1)" },
  {
    type: "permission",
    id: "p1",
    tool: "edit_file",
    detail: { kind: "edit", path: "a.ts", diff: "--- a.ts\n+++ a.ts\n@@ -1 +1 @@\n-old\n+x\n" },
  },
  { type: "permission", id: "p2", tool: "run_command", detail: { kind: "command", command: "npm test" } },
  { type: "permission_resolved", id: "p1", answer: "yes" },
  { type: "error", message: "boom" },
  { type: "done", reason: "max_steps" },
  { type: "done", reason: "stop" },
];

describe("formatEvent", () => {
  it("formats a finished tool", () => {
    expect(formatEvent(events[3]!, false)).toBe("  ✓ edit a.ts (+1 −1)");
    expect(formatEvent(events[4]!, false)).toBe("  ✗ run npm test (exit 1)");
    expect(formatEvent(events[2]!, false)).toBe("  ▶ edit a.ts");
  });

  it("colours added diff lines blue and removed lines orange-red", () => {
    const out = formatEvent(events[5]!, true);
    expect(out).toContain(`${BLUE}+x`);
    expect(out).toContain(`${DOWN}-old`);
    expect(formatEvent(events[5]!, false)).not.toContain("\x1b");
  });

  it("never uses green or red", () => {
    for (const e of events) {
      for (const color of [true, false]) {
        const out = formatEvent(e, color);
        expect(out).not.toContain("\x1b[32m");
        expect(out).not.toContain("\x1b[31m");
      }
    }
  });

  it("neutralises escape sequences coming from the model", () => {
    expect(formatEvent({ type: "text", delta: "a\x1b[31mb" }, true)).not.toContain("\x1b[31m");
  });

  it("prints text deltas as they come and nothing for a normal stop", () => {
    expect(formatEvent(events[1]!, true)).toBe("Looking.");
    expect(formatEvent(events[10]!, true)).toBe("");
  });
});

describe("exitCodeFor", () => {
  it("maps the outcome to the documented exit codes", () => {
    expect(exitCodeFor("stop", false)).toBe(0);
    expect(exitCodeFor("stop", true)).toBe(2);
    expect(exitCodeFor("max_steps", false)).toBe(1);
    expect(exitCodeFor("error", false)).toBe(1);
    expect(exitCodeFor("locked", false)).toBe(3);
    expect(exitCodeFor(undefined, false)).toBe(1);
  });
});

describe("maskKey", () => {
  it("shows only the last four characters", () => {
    expect(maskKey("sk-test-abcd1234")).toBe("sk-…1234");
    expect(maskKey("AIzaSyXXXXwxyz")).toBe("…wxyz");
    expect(maskKey("short")).toBe("…");
  });
});

describe("runPrint permission questions", () => {
  const saved: Record<string, string | undefined> = {};
  let home: string;
  let project: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-print-home-"));
    project = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-print-proj-"));
    fs.writeFileSync(path.join(project, "a.txt"), "alpha\n");
    const fake = path.join(home, "fake.json");
    fs.writeFileSync(
      fake,
      JSON.stringify([
        [{ tool: { name: "edit_file", input: { path: "a.txt", old_string: "alpha", new_string: "beta" } } }],
        [{ text: "ok" }],
      ]),
    );
    for (const k of ["ORTHEX_HOME", "ORTHEX_DEV_GATE", "ORTHEX_FAKE_MODEL", "NO_COLOR"]) saved[k] = process.env[k];
    Object.assign(process.env, { ORTHEX_HOME: home, ORTHEX_DEV_GATE: "1", ORTHEX_FAKE_MODEL: fake, NO_COLOR: "1" });
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(project, { recursive: true, force: true });
  });

  const tty = <T extends PassThrough>(s: T, isTTY: boolean) => Object.assign(s, { isTTY }) as unknown as T & NodeJS.ReadStream & NodeJS.WriteStream;

  it("answers no and exits 2 when the input closes while a question is open", async () => {
    const stdin = tty(new PassThrough(), true);
    const stdout = tty(new PassThrough(), true);
    let out = "";
    stdout.on("data", (d) => {
      out += String(d);
      if (out.includes("Allow? [y]es / [n]o / [a]lways: ")) stdin.end();
    });
    const code = await runPrint({ cmd: "print", prompt: "change a", mode: "ask" }, { cwd: project, stdin, stdout, stderr: new PassThrough() });
    expect(out).toContain("Allow? [y]es / [n]o / [a]lways: ");
    expect(code).toBe(2);
    expect(fs.readFileSync(path.join(project, "a.txt"), "utf8")).toBe("alpha\n");
  });

  it("applies the edit when the answer is y", async () => {
    const stdin = tty(new PassThrough(), true);
    const stdout = tty(new PassThrough(), true);
    let out = "";
    stdout.on("data", (d) => {
      out += String(d);
      if (out.endsWith("Allow? [y]es / [n]o / [a]lways: ")) stdin.write("y\n");
    });
    const code = await runPrint({ cmd: "print", prompt: "change a", mode: "ask" }, { cwd: project, stdin, stdout, stderr: new PassThrough() });
    expect(code).toBe(0);
    expect(fs.readFileSync(path.join(project, "a.txt"), "utf8")).toBe("beta\n");
  });

  it("does not ask when stdout is not a terminal", async () => {
    const stdin = tty(new PassThrough(), true);
    const stdout = tty(new PassThrough(), false);
    let out = "";
    stdout.on("data", (d) => (out += String(d)));
    const code = await runPrint({ cmd: "print", prompt: "change a", mode: "ask" }, { cwd: project, stdin, stdout, stderr: new PassThrough() });
    expect(out).not.toContain("Allow?");
    expect(out).toContain("no TTY to ask");
    expect(code).toBe(2);
  });
});

describe("startupWarnings", () => {
  it("warns for full mode and for the home folder", () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orthex-warn-home-")));
    const proj = path.join(home, "proj");
    fs.mkdirSync(proj);
    try {
      expect(startupWarnings(proj, "ask", home)).toEqual([]);
      expect(startupWarnings(proj, "auto-edit", home)).toEqual([]);
      expect(startupWarnings(proj, "full", home)).toEqual([FULL_MODE_WARNING]);
      expect(startupWarnings(home, "ask", home)).toEqual([HOME_DIR_WARNING]);
      expect(startupWarnings(home + path.sep, "full", home)).toEqual([FULL_MODE_WARNING, HOME_DIR_WARNING]);
      expect(FULL_MODE_WARNING).toBe("WARNING: permission mode is FULL — edits and commands run without asking.");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("runPrint writes DEV GATE and the full-mode warning to stderr, not stdout", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-warn-p-"));
    const saved = { h: process.env.ORTHEX_HOME, g: process.env.ORTHEX_DEV_GATE, f: process.env.ORTHEX_FAKE_MODEL };
    const fake = path.join(home, "fake.json");
    fs.writeFileSync(fake, JSON.stringify([[{ text: "ok" }]]));
    Object.assign(process.env, { ORTHEX_HOME: home, ORTHEX_DEV_GATE: "1", ORTHEX_FAKE_MODEL: fake });
    try {
      const stdin = Object.assign(new PassThrough(), { isTTY: false }) as unknown as NodeJS.ReadStream;
      const stdout = Object.assign(new PassThrough(), { isTTY: false }) as unknown as NodeJS.WriteStream;
      const stderr = new PassThrough();
      let out = "";
      let err = "";
      stdout.on("data", (d) => (out += String(d)));
      stderr.on("data", (d) => (err += String(d)));
      const code = await runPrint({ cmd: "print", prompt: "hi", mode: "full" }, { cwd: home, stdin, stdout, stderr });
      expect(code).toBe(0);
      expect(err).toBe(`DEV GATE\n${FULL_MODE_WARNING}\n`);
      expect(out).not.toContain("DEV GATE");
      expect(out).toContain("ok");
    } finally {
      for (const [k, v] of [["ORTHEX_HOME", saved.h], ["ORTHEX_DEV_GATE", saved.g], ["ORTHEX_FAKE_MODEL", saved.f]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
