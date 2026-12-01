import { describe, expect, it } from "vitest";
import type { AgentEvent } from "../src/events";
import { needsAsk, PermissionGate, stricterMode, type PermissionMode } from "../src/permissions";
import { toolsForView } from "../src/tools/index";

describe("needsAsk", () => {
  it("follows the mode table", () => {
    expect([needsAsk("ask", "read"), needsAsk("ask", "edit"), needsAsk("ask", "command")]).toEqual([false, true, true]);
    expect([needsAsk("auto-edit", "read"), needsAsk("auto-edit", "edit"), needsAsk("auto-edit", "command")]).toEqual([
      false,
      false,
      true,
    ]);
    expect([needsAsk("full", "read"), needsAsk("full", "edit"), needsAsk("full", "command")]).toEqual([false, false, false]);
  });
  it("asks for edits under .git/ in auto-edit mode", () => {
    const edit = (p: string) => ({ kind: "edit", path: p, diff: "d" }) as const;
    expect(needsAsk("auto-edit", "edit", edit(".git/config"))).toBe(true);
    expect(needsAsk("auto-edit", "edit", edit("sub/.GIT/hooks/pre-commit"))).toBe(true);
    expect(needsAsk("auto-edit", "edit", edit(".gitignore"))).toBe(false);
    expect(needsAsk("auto-edit", "edit", edit("src/a.ts"))).toBe(false);
    expect(needsAsk("full", "edit", edit(".git/config"))).toBe(false);
  });
});

describe("stricterMode", () => {
  const order: PermissionMode[] = ["ask", "auto-edit", "full"];
  it("returns the lower of every pair (ask < auto-edit < full)", () => {
    for (const [i, a] of order.entries()) {
      for (const [j, b] of order.entries()) expect(stricterMode(a, b), `${a},${b}`).toBe(order[Math.min(i, j)]);
    }
  });
});

const editDetail = { kind: "edit", path: "a.ts", diff: "d" } as const;
const cmd = (command: string) => ({ kind: "command", command }) as const;
const idOf = (e: AgentEvent) => (e as { id: string }).id;

function setup() {
  const events: AgentEvent[] = [];
  return { events, gate: new PermissionGate((e) => events.push(e)) };
}

describe("PermissionGate", () => {
  it("emits a permission event and resolves on answer", async () => {
    const { gate, events } = setup();
    const p = gate.request("edit_file", editDetail, "ask", "edit");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "permission", tool: "edit_file", detail: editDetail });
    expect(gate.pending()).toHaveLength(1);
    const id = idOf(events[0]);
    expect(gate.answer(id, "yes")).toBe(true);
    expect(await p).toBe("yes");
    expect(events[1]).toEqual({ type: "permission_resolved", id, answer: "yes" });
    expect(gate.pending()).toHaveLength(0);
    expect(gate.answer(id, "yes")).toBe(false);
  });

  it("does not ask when the mode allows it", async () => {
    const { gate, events } = setup();
    expect(await gate.request("edit_file", editDetail, "auto-edit", "edit")).toBe("yes");
    expect(events).toHaveLength(0);
  });

  it("remembers always for all edits", async () => {
    const { gate, events } = setup();
    const p = gate.request("edit_file", editDetail, "ask", "edit");
    gate.answer(idOf(events[0]), "always");
    await p;
    events.length = 0;
    expect(await gate.request("write_file", editDetail, "ask", "edit")).toBe("always");
    expect(events).toHaveLength(0);
  });

  it("remembers always only for the identical command", async () => {
    const { gate, events } = setup();
    const p = gate.request("run_command", cmd("npm test"), "ask", "command");
    gate.answer(idOf(events[0]), "always");
    await p;
    events.length = 0;
    expect(await gate.request("run_command", cmd("npm test"), "ask", "command")).toBe("always");
    expect(events).toHaveLength(0);
    void gate.request("run_command", cmd("npm run build"), "ask", "command");
    expect(events).toHaveLength(1);
    gate.cancelAll();
  });

  it("does not let an edit always cover commands", () => {
    const { gate, events } = setup();
    void gate.request("edit_file", editDetail, "ask", "edit");
    gate.answer(idOf(events[0]), "always");
    events.length = 0;
    void gate.request("run_command", cmd("ls"), "ask", "command");
    expect(events).toHaveLength(1);
    gate.cancelAll();
  });

  it("never lets always cover edits under .git/", async () => {
    const { gate, events } = setup();
    const p = gate.request("edit_file", editDetail, "ask", "edit");
    gate.answer(idOf(events[0]), "always");
    await p;
    events.length = 0;
    void gate.request("edit_file", { kind: "edit", path: ".git/config", diff: "d" }, "auto-edit", "edit");
    expect(events).toHaveLength(1);
    gate.cancelAll();
  });

  it("resetAllowances forgets always answers", async () => {
    const { gate, events } = setup();
    const a = gate.request("edit_file", editDetail, "ask", "edit");
    gate.answer(idOf(events[0]), "always");
    await a;
    const b = gate.request("run_command", cmd("ls"), "ask", "command");
    gate.answer(idOf(events[2]), "always");
    await b;
    gate.resetAllowances();
    events.length = 0;
    void gate.request("edit_file", editDetail, "ask", "edit");
    void gate.request("run_command", cmd("ls"), "ask", "command");
    expect(events.filter((e) => e.type === "permission")).toHaveLength(2);
    gate.cancelAll();
  });

  it("cancelAll resolves open requests to no", async () => {
    const { gate, events } = setup();
    const a = gate.request("edit_file", editDetail, "ask", "edit");
    const b = gate.request("run_command", cmd("x"), "ask", "command");
    gate.cancelAll();
    expect(await a).toBe("no");
    expect(await b).toBe("no");
    expect(events.filter((e) => e.type === "permission_resolved")).toHaveLength(2);
    expect(gate.pending()).toHaveLength(0);
  });
});

describe("toolsForView", () => {
  const names = (v: Parameters<typeof toolsForView>[0]) => toolsForView(v).map((t) => t.name);
  it("selects tools per view", () => {
    expect(names("read")).toEqual(["list_files", "read_file", "search"]);
    expect(names("review")).toEqual(["list_files", "read_file", "search", "git_diff"]);
    expect(names("code")).toEqual(["list_files", "read_file", "search", "edit_file", "write_file", "run_command"]);
  });
});

describe("PermissionGate allowAlways:false", () => {
  it("ignores stored allowances and treats always as yes without storing it", async () => {
    const { events, gate } = setup();
    const first = gate.request("run_command", cmd("npm test"), "ask", "command");
    gate.answer(idOf(events[0]), "always");
    await first;
    // Stored allowance is honoured normally...
    expect(await gate.request("run_command", cmd("npm test"), "ask", "command")).toBe("always");
    // ...but not for a capped request.
    const capped = gate.request("run_command", cmd("npm test"), "ask", "command", { allowAlways: false });
    const asks = () => events.filter((e) => e.type === "permission");
    expect(asks()).toHaveLength(2);
    gate.answer(idOf(asks()[1]), "always");
    expect(await capped).toBe("yes");
    expect(events[events.length - 1]).toMatchObject({ type: "permission_resolved", answer: "yes" });
    // A new "always" given while capped is not stored.
    const other = gate.request("run_command", cmd("ls"), "ask", "command", { allowAlways: false });
    gate.answer(idOf(asks()[2]), "always");
    await other;
    const again = gate.request("run_command", cmd("ls"), "ask", "command");
    expect(asks()).toHaveLength(4);
    gate.answer(idOf(asks()[3]), "no");
    expect(await again).toBe("no");
  });
});
