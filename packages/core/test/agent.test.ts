import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LanguageModel, ModelMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { intentSummary, runTurn } from "../src/agent";
import { runCommandTool } from "../src/tools/command";
import type { AgentEvent, View } from "../src/events";
import { createFakeModel, type FakeStep } from "../src/fake-model";
import { PermissionGate, type PermissionMode } from "../src/permissions";
import { buildSystemPrompt } from "../src/system-prompt";

let root: string;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orthex-agent-")));
  fs.writeFileSync(path.join(root, "a.txt"), "old");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const readA = () => fs.readFileSync(path.join(root, "a.txt"), "utf8");
const user = (text: string): ModelMessage[] => [{ role: "user", content: text }];
const editCall: FakeStep = { tool: { name: "edit_file", input: { path: "a.txt", old_string: "old", new_string: "new" } } };

interface Run {
  events: AgentEvent[];
  gate: PermissionGate;
  controller: AbortController;
  result: Awaited<ReturnType<typeof runTurn>>;
}

async function run(
  steps: FakeStep[][] | LanguageModel,
  opts: {
    view?: View;
    mode?: PermissionMode;
    getMode?: () => PermissionMode;
    secrets?: string[];
    maxSteps?: number;
    messages?: ModelMessage[];
    onEvent?: (e: AgentEvent, r: { gate: PermissionGate; controller: AbortController }) => void;
  } = {},
): Promise<Run> {
  const events: AgentEvent[] = [];
  const controller = new AbortController();
  // eslint-disable-next-line prefer-const
  let gate: PermissionGate;
  const emit = (e: AgentEvent) => {
    events.push(e);
    opts.onEvent?.(e, { gate, controller });
  };
  gate = new PermissionGate(emit);
  const model = Array.isArray(steps) ? createFakeModel(steps) : steps;
  const result = await runTurn({
    model,
    system: "test",
    messages: opts.messages ?? user("go"),
    view: opts.view ?? "code",
    getMode: opts.getMode ?? (() => opts.mode ?? "ask"),
    root,
    gate,
    emit,
    signal: controller.signal,
    maxSteps: opts.maxSteps,
    secrets: opts.secrets,
  });
  return { events, gate, controller, result };
}

const toolResultsSent = (r: Run): string[] =>
  r.result.messages
    .filter((m) => m.role === "tool")
    .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .map((p) => JSON.stringify(p));

describe("runTurn", () => {
  it("streams text and stops", async () => {
    const r = await run([[{ text: "hi" }]]);
    expect(r.events).toEqual([
      { type: "text", delta: "hi" },
      { type: "done", reason: "stop" },
    ]);
    expect(r.result.reason).toEqual({ type: "done", reason: "stop" });
    expect(r.result.messages.at(-1)?.role).toBe("assistant");
  });

  it("runs a read tool without asking", async () => {
    const r = await run([[{ tool: { name: "read_file", input: { path: "a.txt" } } }], [{ text: "done" }]]);
    expect(r.events.map((e) => e.type)).toEqual(["tool_start", "tool_end", "text", "done"]);
    expect(r.events[0]).toMatchObject({ type: "tool_start", name: "read_file", summary: "read a.txt" });
    expect(r.events[1]).toMatchObject({ type: "tool_end", ok: true, summary: "read a.txt (1 lines)" });
    expect(r.events[1]).toMatchObject({ id: (r.events[0] as { id: string }).id });
    expect(r.events.at(-1)).toEqual({ type: "done", reason: "stop" });
  });

  it("asks before an edit in ask mode and applies it on yes", async () => {
    const r = await run([[editCall], [{ text: "ok" }]], {
      onEvent: (e, { gate }) => {
        if (e.type === "permission") gate.answer(e.id, "yes");
      },
    });
    expect(r.events.map((e) => e.type)).toEqual(["tool_start", "permission", "permission_resolved", "tool_end", "text", "done"]);
    expect(r.events[0]).toMatchObject({ summary: "edit a.txt" });
    const perm = r.events.find((e) => e.type === "permission");
    expect(perm).toMatchObject({ tool: "edit_file", detail: { kind: "edit", path: "a.txt" } });
    expect(readA()).toBe("new");
    expect(r.events.find((e) => e.type === "tool_end")).toMatchObject({ ok: true });
    expect(r.events.at(-1)).toEqual({ type: "done", reason: "stop" });
  });

  it("leaves the file alone on no and tells the model", async () => {
    const r = await run([[editCall], [{ text: "ok" }]], {
      onEvent: (e, { gate }) => {
        if (e.type === "permission") gate.answer(e.id, "no");
      },
    });
    expect(readA()).toBe("old");
    expect(r.events.find((e) => e.type === "tool_end")).toMatchObject({ ok: false });
    expect(toolResultsSent(r).join("\n")).toContain("User declined");
    expect(r.events.at(-1)).toEqual({ type: "done", reason: "stop" });
  });

  it("does not ask in full mode", async () => {
    const r = await run([[editCall], [{ text: "ok" }]], { mode: "full" });
    expect(r.events.some((e) => e.type === "permission")).toBe(false);
    expect(readA()).toBe("new");
  });

  it("reads the mode at every tool call, so /mode ask mid-turn brakes the next call", async () => {
    let mode: PermissionMode = "full";
    const step = (n: number): FakeStep[] => [{ tool: { name: "run_command", input: { command: `node -e "console.log(${n})"` } } }];
    let ends = 0;
    const r = await run([step(1), step(2), [{ text: "ok" }]], {
      getMode: () => mode,
      onEvent: (e, { gate }) => {
        if (e.type === "tool_end" && ++ends === 1) mode = "ask";
        if (e.type === "permission") gate.answer(e.id, "no");
      },
    });
    const perms = r.events.filter((e) => e.type === "permission");
    expect(perms).toHaveLength(1);
    expect(perms[0]).toMatchObject({ detail: { kind: "command", command: 'node -e "console.log(2)"' } });
    const ok = r.events.filter((e) => e.type === "tool_end").map((e) => (e as { ok: boolean }).ok);
    expect(ok).toEqual([true, false]);
  });

  it("still asks for edits under .git/ in auto-edit mode", async () => {
    fs.mkdirSync(path.join(root, ".git"));
    fs.writeFileSync(path.join(root, ".git", "config"), "old");
    const gitEdit: FakeStep = { tool: { name: "edit_file", input: { path: ".git/config", old_string: "old", new_string: "new" } } };
    const r = await run([[gitEdit], [editCall], [{ text: "ok" }]], {
      mode: "auto-edit",
      onEvent: (e, { gate }) => {
        if (e.type === "permission") gate.answer(e.id, "no");
      },
    });
    const perms = r.events.filter((e) => e.type === "permission");
    expect(perms).toHaveLength(1);
    expect(perms[0]).toMatchObject({ detail: { kind: "edit", path: ".git/config" } });
    expect(fs.readFileSync(path.join(root, ".git", "config"), "utf8")).toBe("old");
    expect(readA()).toBe("new");
  });

  it("refuses tools that the view does not allow", async () => {
    const r = await run([[editCall], [{ text: "ok" }]], { view: "read", mode: "full" });
    expect(readA()).toBe("old");
    expect(toolResultsSent(r).join("\n")).toContain("Tool edit_file is not available in the read view.");
    expect(r.events.at(-1)).toEqual({ type: "done", reason: "stop" });
  });

  it("stops at the step limit", async () => {
    const list: FakeStep[] = [{ tool: { name: "list_files", input: {} } }];
    const r = await run([list, list, list, list, list], { maxSteps: 3 });
    expect(r.events.filter((e) => e.type === "tool_end")).toHaveLength(3);
    expect(r.events.at(-1)).toEqual({ type: "done", reason: "max_steps" });
    expect(r.result.reason).toEqual({ type: "done", reason: "max_steps" });
  });

  it("is interrupted while a permission is pending", async () => {
    const readCall: FakeStep = { tool: { name: "read_file", input: { path: "a.txt" } } };
    const r = await run([[readCall], [editCall], [{ text: "should not matter" }]], {
      onEvent: (e, { controller }) => {
        if (e.type === "permission") controller.abort();
      },
    });
    await new Promise((res) => setTimeout(res, 20));
    expect(r.events.at(-1)).toEqual({ type: "done", reason: "interrupted" });
    expect(r.result.reason).toEqual({ type: "done", reason: "interrupted" });
    expect(r.gate.pending()).toEqual([]);
    expect(r.events.some((e) => e.type === "permission_resolved")).toBe(true);
    expect(r.events.filter((e) => e.type === "done")).toHaveLength(1);
    expect(readA()).toBe("old");
    // The completed read step stays in history; the interrupted edit step does not.
    expect(r.result.messages.map((m) => m.role)).toEqual(["assistant", "tool"]);
    expect(JSON.stringify(r.result.messages)).toContain("read_file");
    expect(JSON.stringify(r.result.messages)).not.toContain("edit_file");
  });

  it("opens no permission request when the abort lands before it", async () => {
    const r = await run([[editCall], [{ text: "should not matter" }]], {
      onEvent: (e, { controller }) => {
        if (e.type === "tool_start") controller.abort();
      },
    });
    await new Promise((res) => setTimeout(res, 20));
    expect(r.events.some((e) => e.type === "permission")).toBe(false);
    expect(r.gate.pending()).toEqual([]);
    expect(r.events.at(-1)).toEqual({ type: "done", reason: "interrupted" });
    expect(readA()).toBe("old");
  });

  it("refuses a non-read tool that has no prepare", async () => {
    const saved = runCommandTool.prepare;
    delete runCommandTool.prepare;
    try {
      const r = await run([[{ tool: { name: "run_command", input: { command: "echo hi" } } }], [{ text: "ok" }]], {
        mode: "full",
      });
      expect(r.events.some((e) => e.type === "permission")).toBe(false);
      expect(r.events.find((e) => e.type === "tool_end")).toMatchObject({ ok: false });
      expect(toolResultsSent(r).join("\n")).toContain("Tool run_command cannot be approved.");
    } finally {
      runCommandTool.prepare = saved;
    }
  });

  it("maps a 401 to a key message without leaking the key, then recovers", async () => {
    const model = createFakeModel([[{ error: "invalid x-api-key sk-ant-SECRET", status: 401 }], [{ text: "back" }]]);
    const messages = user("go");
    const r = await run(model, { messages });
    const err = r.events.find((e) => e.type === "error");
    expect(err).toEqual({
      type: "error",
      message: "Provider rejected the API key (401). Check it with /key in the app or `orthex config set-key <provider>`.",
    });
    expect(JSON.stringify(r.events)).not.toContain("SECRET");
    expect(r.events.at(-1)).toEqual({ type: "done", reason: "error" });
    expect(r.result.messages).toEqual([]);

    const again = await run(model, { messages });
    expect(again.events).toEqual([
      { type: "text", delta: "back" },
      { type: "done", reason: "stop" },
    ]);
  });

  it("maps a 403 to the key message with its status", async () => {
    const r = await run([[{ error: "forbidden", status: 403 }]]);
    expect(r.events[0]).toEqual({
      type: "error",
      message: "Provider rejected the API key (403). Check it with /key in the app or `orthex config set-key <provider>`.",
    });
  });

  it("keeps completed steps in history when a later model call fails", async () => {
    const r = await run([[editCall], [{ error: "invalid x-api-key", status: 401 }]], { mode: "full" });
    expect(readA()).toBe("new");
    expect(r.events.at(-1)).toEqual({ type: "done", reason: "error" });
    const sent = JSON.stringify(r.result.messages);
    expect(r.result.messages.map((m) => m.role)).toEqual(["assistant", "tool"]);
    expect(sent).toContain("edit_file");
    expect(sent).toContain("edit a.txt");
  });

  it("reports invalid tool input", async () => {
    const r = await run([[{ tool: { name: "read_file", input: { nope: 1 } } }], [{ text: "ok" }]]);
    expect(r.events[0]).toMatchObject({ type: "tool_start", name: "read_file", summary: "read_file" });
    expect(r.events[1]).toMatchObject({ type: "tool_end", ok: false });
    expect(toolResultsSent(r).join("\n")).toContain("Invalid input for read_file");
  });

  it("summarises long commands in tool_start", async () => {
    const cmd = `echo ${"y".repeat(60)}`;
    const r = await run([[{ tool: { name: "run_command", input: { command: cmd } } }], [{ text: "ok" }]], {
      onEvent: (e, { gate }) => {
        if (e.type === "permission") gate.answer(e.id, "no");
      },
    });
    expect(r.events[0]).toMatchObject({ type: "tool_start", summary: `run ${cmd.slice(0, 40)}…` });
  });

  it("maps a 429 to a rate-limit message", async () => {
    const r = await run([[{ error: "slow down", status: 429 }]]);
    expect(r.events).toEqual([
      { type: "error", message: "Rate limited by the provider (429). Try again shortly." },
      { type: "done", reason: "error" },
    ]);
  });

  it("redacts the exact configured keys of any provider", async () => {
    const r = await run([[{ error: "boom AIzaFAKEgoogleKEY123 and or-FAKE-router-key", status: 500 }]], {
      secrets: ["AIzaFAKEgoogleKEY123", "or-FAKE-router-key"],
    });
    expect(r.events[0]).toEqual({ type: "error", message: "Model call failed: boom [key] and [key]" });
  });

  it("redacts keys from other errors", async () => {
    const r = await run([[{ error: "boom with sk-abcdefgh1234 inside", status: 500 }]]);
    expect(r.events).toEqual([
      { type: "error", message: "Model call failed: boom with [key] inside" },
      { type: "done", reason: "error" },
    ]);
  });
});

describe("intentSummary", () => {
  it("collapses whitespace and newlines in commands", () => {
    expect(intentSummary("run_command", { command: "  npm\n  test\t-w  core " }, "/w")).toBe("run npm test -w core");
  });
});

describe("buildSystemPrompt", () => {
  it("includes root, view policy, OS and the workspace boundary", () => {
    const p = buildSystemPrompt({ root: "/w/proj", view: "read", os: "win32" });
    expect(p).toContain("/w/proj");
    expect(p).toContain("win32");
    expect(p).toMatch(/read view/i);
    expect(p).toMatch(/cannot (read|touch|access).*outside/i);
  });

  it("appends ORTHEX.md cut to 20,000 chars", () => {
    const md = "x".repeat(25_000);
    const p = buildSystemPrompt({ root: "/w", view: "code", os: "linux", orthexMd: `START${md}` });
    expect(p).toContain("START");
    expect(p).not.toContain("x".repeat(20_000));
    expect(p).toContain("x".repeat(19_990));
  });
});

describe("buildSystemPrompt without a shell (browser)", () => {
  it("drops commands from the code view and says where commands run", () => {
    const p = buildSystemPrompt({ root: "/project", view: "code", os: "browser", shell: false });
    expect(p).toContain("you may list, read, search, edit and write files.");
    expect(p).not.toContain("run shell commands");
    expect(p).toContain(
      "This session runs in the user's browser: there is no shell and no run_command tool. If the user needs a command run (tests, installs, git), say so and suggest the Orthex CLI or desktop app.",
    );
  });
  it("keeps the CLI prompt unchanged by default", () => {
    expect(buildSystemPrompt({ root: "/w", view: "code", os: "linux" })).toContain("run shell commands");
  });
});
