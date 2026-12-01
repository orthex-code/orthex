import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { OrthexTool, ToolContext } from "../src/events";
import { MemoryFs } from "../src/browser/memory-fs";
import { SAMPLE_PROJECT } from "../src/browser/sample-project";
import { memoryToolset } from "../src/browser/tools";

const ctx: ToolContext = { root: "/project", signal: new AbortController().signal };
const files = () => ({
  "src/date.js": "export function isLeapYear(y) {\n  return y % 4 === 0;\n}\n",
  "src/twice.js": "x\nx\n",
  "README.md": "# demo\n",
});
const tool = (fs0: MemoryFs, name: string): OrthexTool => {
  const t = memoryToolset(fs0)
    .forView("code")
    .concat(memoryToolset(fs0).forView("review"))
    .find((x) => x.name === name);
  if (!t) throw new Error(`no ${name}`);
  return t;
};

describe("MemoryFs.normalize", () => {
  const m = new MemoryFs(files());
  it("refuses paths that leave the workspace", () => {
    for (const p of ["../x", "/etc/passwd", "a/../../b", "C:\\Windows\\x", "\\\\server\\share"]) {
      expect(() => m.normalize(p), p).toThrow(/outside the workspace/);
    }
  });
  it("normalizes paths inside it", () => {
    expect(m.normalize("./src/date.js")).toBe("src/date.js");
    expect(m.normalize("src\\date.js")).toBe("src/date.js");
    expect(m.normalize("/project/src/date.js")).toBe("src/date.js");
  });
});

describe("memory tools", () => {
  it("lists by glob, sorted", async () => {
    const m = new MemoryFs(files());
    expect(m.list("src/**")).toEqual(["src/date.js", "src/twice.js"]);
    const r = await tool(m, "list_files").run({ pattern: "**/*" }, ctx);
    expect(r).toMatchObject({ ok: true, output: "README.md\nsrc/date.js\nsrc/twice.js", summary: "list **/* (3 files)" });
  });

  it("reads with line numbers, refuses a missing file and an escaping path", async () => {
    const m = new MemoryFs(files());
    const read = tool(m, "read_file");
    expect((await read.run({ path: "src/date.js", limit: 2000 }, ctx)).output).toBe(
      "1\texport function isLeapYear(y) {\n2\t  return y % 4 === 0;\n3\t}",
    );
    expect(await read.run({ path: "nope.js", limit: 2000 }, ctx)).toMatchObject({ ok: false, output: "File not found" });
    expect((await read.run({ path: "../secret", limit: 2000 }, ctx)).ok).toBe(false);
  });

  it("searches with path:line:text", async () => {
    const r = await tool(new MemoryFs(files()), "search").run({ pattern: "isLeapYear" }, ctx);
    expect(r).toMatchObject({ ok: true, output: "src/date.js:1:export function isLeapYear(y) {" });
  });

  it("refuses an edit whose old_string is missing or not unique, leaving the file", async () => {
    const m = new MemoryFs(files());
    const edit = tool(m, "edit_file");
    expect(await edit.run({ path: "src/date.js", old_string: "nope", new_string: "y" }, ctx)).toMatchObject({
      ok: false,
      output: "old_string not found in src/date.js",
    });
    expect(await edit.run({ path: "src/twice.js", old_string: "x", new_string: "y" }, ctx)).toMatchObject({
      ok: false,
      output: "old_string appears 2 times in src/twice.js; add more context so it is unique",
    });
    expect(m.read("src/twice.js")).toBe("x\nx\n");
    expect(m.changed()).toEqual([]);
  });

  it("shows an edit's diff before it runs, applies it, and reports it in changed() and patch()", async () => {
    const m = new MemoryFs(files());
    const edit = tool(m, "edit_file");
    const input = { path: "src/date.js", old_string: "return y % 4 === 0;", new_string: "return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);" };
    const prep = await edit.prepare!(input, ctx);
    expect("detail" in prep && prep.detail).toMatchObject({ kind: "edit", path: "src/date.js" });
    expect(m.changed()).toEqual([]);
    const r = await edit.run(input, ctx);
    expect(r).toMatchObject({ ok: true, output: "edit src/date.js", summary: "edit src/date.js (+1 −1)" });
    expect(m.changed()).toEqual(["src/date.js"]);
    const patch = m.patch();
    expect(patch).toContain("--- a/src/date.js");
    expect(patch).toContain("+++ b/src/date.js");
    expect(patch).toContain("+  return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);");
  });

  it("writes new files, diffs them against nothing, and git_diff shows every change", async () => {
    const m = new MemoryFs(files());
    const write = tool(m, "write_file");
    const prep = await write.prepare!({ path: "src/new.js", content: "hi\n" }, ctx);
    expect("detail" in prep && prep.detail.kind === "edit" && prep.detail.diff).toContain("+hi");
    await write.run({ path: "src/new.js", content: "hi\n" }, ctx);
    expect(m.changed()).toEqual(["src/new.js"]);
    expect(m.patch()).toContain("--- /dev/null");
    const d = await tool(m, "git_diff").run({}, ctx);
    expect(d.ok).toBe(true);
    expect(d.output).toContain("+++ b/src/new.js");
    expect((await tool(new MemoryFs(files()), "git_diff").run({}, ctx)).output).toBe("No changes.");
  });

  it("offers no run_command in any view, and only read tools in the read view", () => {
    const set = memoryToolset(new MemoryFs({}));
    for (const v of ["read", "code", "review"] as const) expect(set.forView(v).map((t) => t.name)).not.toContain("run_command");
    expect(set.forView("read").map((t) => t.name)).toEqual(["list_files", "read_file", "search"]);
    expect(set.forView("review").map((t) => t.name)).toEqual(["list_files", "read_file", "search", "git_diff"]);
  });
});

describe("SAMPLE_PROJECT", () => {
  it("promises nothing the browser cannot do (no shell, no sandbox)", () => {
    const text = Object.values(SAMPLE_PROJECT).join("\n");
    expect(text).not.toMatch(/git clone|sandbox/i);
    expect(SAMPLE_PROJECT["README.md"]).toContain("cannot run commands");
  });

  it("has the sandbox sample's code (README and package.json are the browser's own)", () => {
    const dir = path.resolve(__dirname, "../../../infra/sandbox/sample-project");
    const onDisk: Record<string, string> = {};
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else onDisk[path.relative(dir, p).replace(/\\/g, "/")] = fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
      }
    };
    walk(dir);
    const code = (files: Record<string, string>) =>
      Object.fromEntries(Object.entries(files).filter(([k]) => k !== "README.md" && k !== "package.json"));
    expect(code(SAMPLE_PROJECT)).toEqual(code(onDisk));
    expect(Object.keys(SAMPLE_PROJECT).sort()).toEqual(Object.keys(onDisk).sort());
  });
});

describe("CRLF files opened from a folder", () => {
  it("edits a CRLF file with an LF old_string and keeps CRLF", async () => {
    const m = new MemoryFs({ "a.txt": "one\r\ntwo\r\nthree\r\n" });
    const r = await tool(m, "edit_file").run({ path: "a.txt", old_string: "one\ntwo", new_string: "1\n2" }, ctx);
    expect(r.ok).toBe(true);
    expect(m.read("a.txt")).toBe("1\r\n2\r\nthree\r\n");
  });
});
