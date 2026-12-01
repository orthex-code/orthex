import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendToSession, createSession, listSessions, loadSession } from "../src/sessions";

let home: string;
let saved: string | undefined;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-sess-"));
  saved = process.env.ORTHEX_HOME;
  process.env.ORTHEX_HOME = home;
});

afterEach(() => {
  if (saved === undefined) delete process.env.ORTHEX_HOME;
  else process.env.ORTHEX_HOME = saved;
  fs.rmSync(home, { recursive: true, force: true });
});

describe("sessions", () => {
  it("creates an id in the expected format and a meta line", () => {
    const id = createSession("/work/a");
    expect(id).toMatch(/^\d{8}-\d{6}-[0-9a-f]{4}$/);
    const first = fs.readFileSync(path.join(home, "sessions", `${id}.jsonl`), "utf8").split("\n")[0]!;
    const meta = JSON.parse(first);
    expect(meta.kind).toBe("meta");
    expect(meta.cwd).toBe("/work/a");
    expect(typeof meta.created).toBe("string");
  });

  it("round-trips messages and lists with a title", () => {
    const id = createSession("/work/a");
    appendToSession(id, [
      { role: "user", content: "fix the bug in parser" },
      { role: "assistant", content: "done" },
    ]);
    const msgs = loadSession(id);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.role).toBe("user");
    expect(msgs[1]!.content).toBe("done");
    const list = listSessions("/work/a");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, cwd: "/work/a", title: "fix the bug in parser" });
    expect(listSessions("/other")).toHaveLength(0);
  });

  it("cuts the title to 60 chars, uses text parts, and falls back to (empty)", () => {
    const a = createSession("/w");
    appendToSession(a, [{ role: "user", content: "x".repeat(100) }]);
    const b = createSession("/w");
    appendToSession(b, [{ role: "user", content: [{ type: "text", text: "from part" }] }]);
    const c = createSession("/w");
    const titles = Object.fromEntries(listSessions("/w").map((s) => [s.id, s.title]));
    expect(titles[a]).toBe("x".repeat(60));
    expect(titles[b]).toBe("from part");
    expect(titles[c]).toBe("(empty)");
  });

  it("skips a malformed (half-written) line", () => {
    const id = createSession("/w");
    appendToSession(id, [{ role: "user", content: "hi" }]);
    fs.appendFileSync(path.join(home, "sessions", `${id}.jsonl`), '{"kind":"message","mess');
    expect(loadSession(id)).toHaveLength(1);
    expect(listSessions("/w")).toHaveLength(1);
  });

  it("skips lines that are valid JSON but not objects", () => {
    const id = createSession("/w");
    appendToSession(id, [{ role: "user", content: "hi" }]);
    fs.appendFileSync(path.join(home, "sessions", `${id}.jsonl`), "null\n42\n[]\n");
    expect(loadSession(id)).toHaveLength(1);
    expect(listSessions("/w")).toHaveLength(1);
  });

  it("rejects invalid session ids", () => {
    expect(() => loadSession("../x")).toThrow(/Invalid session id/);
    expect(() => appendToSession("../x", [{ role: "user", content: "a" }])).toThrow(/Invalid session id/);
  });

  it("lists newest first", () => {
    const old = "20200101-000000-aaaa";
    fs.mkdirSync(path.join(home, "sessions"), { recursive: true });
    fs.writeFileSync(
      path.join(home, "sessions", `${old}.jsonl`),
      JSON.stringify({ kind: "meta", cwd: "/w", created: "2020-01-01T00:00:00.000Z" }) + "\n",
    );
    const id = createSession("/w");
    expect(listSessions().map((s) => s.id)).toEqual([id, old]);
  });
});
