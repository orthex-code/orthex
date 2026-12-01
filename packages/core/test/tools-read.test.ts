import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gitDiffTool, listFilesTool, OutputClip, readFileTool, searchTool, truncate } from "../src/tools/read";
import { editFileTool, writeFileTool } from "../src/tools/write";

let root: string;
const ctx = () => ({ root, signal: new AbortController().signal });

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orthex-read-")));
  fs.writeFileSync(path.join(root, "a.txt"), "a\nb\nc");
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.writeFileSync(path.join(root, "node_modules", "x.js"), "b\n");
  fs.writeFileSync(path.join(root, "bin.dat"), Buffer.from([98, 0, 98]));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("read_file", () => {
  it("reads numbered lines", async () => {
    const r = await readFileTool.run({ path: "a.txt" }, ctx());
    expect(r.ok).toBe(true);
    expect(r.output).toBe("1\ta\n2\tb\n3\tc");
    expect(r.summary).toBe("read a.txt (3 lines)");
  });
  it("honours offset and limit", async () => {
    const r = await readFileTool.run({ path: "a.txt", offset: 2, limit: 1 }, ctx());
    expect(r.output).toBe("2\tb");
  });
  it("rejects binary files", async () => {
    const r = await readFileTool.run({ path: "bin.dat" }, ctx());
    expect(r.ok).toBe(false);
    expect(r.output).toContain("binary");
  });
  it("rejects files over 2 MB", async () => {
    fs.writeFileSync(path.join(root, "big.txt"), "x".repeat(2 * 1024 * 1024 + 1));
    const r = await readFileTool.run({ path: "big.txt" }, ctx());
    expect(r.ok).toBe(false);
    expect(r.output).toContain("too large");
  });
  it("rejects paths outside the workspace", async () => {
    const r = await readFileTool.run({ path: "../x" }, ctx());
    expect(r.ok).toBe(false);
    expect(r.output).toContain("outside the workspace");
  });
  it("truncates long output", async () => {
    fs.writeFileSync(path.join(root, "long.txt"), "y".repeat(100000));
    const r = await readFileTool.run({ path: "long.txt" }, ctx());
    expect(r.output.startsWith("1\t")).toBe(true);
    expect(r.output).toMatch(/\n\[… \d+ characters omitted …\]\n/);
    expect(r.output.length).toBeLessThan(30100);
  });
  it("truncate keeps the head and the tail", () => {
    const s = "h".repeat(8000) + "m".repeat(50000) + "t".repeat(20000);
    expect(truncate(s)).toBe("h".repeat(8000) + "\n[… 50000 characters omitted …]\n" + "t".repeat(20000));
    expect(truncate("a".repeat(30000))).toBe("a".repeat(30000));
    expect(truncate("abc")).toBe("abc");
  });
  it("OutputClip streams to the same result as truncate", () => {
    for (const total of [10, 8000, 29999, 30000, 30001, 100000, 1_000_000]) {
      const s = Array.from({ length: total }, (_, i) => String.fromCharCode(97 + (i % 26))).join("");
      const clip = new OutputClip();
      for (let i = 0; i < s.length; i += 4096) clip.push(s.slice(i, i + 4096));
      expect(clip.toString()).toBe(truncate(s));
    }
  });
  it("ignores the trailing newline and reports missing files", async () => {
    fs.writeFileSync(path.join(root, "n.txt"), "a\nb\n");
    const r = await readFileTool.run({ path: "n.txt" }, ctx());
    expect(r.output).toBe("1\ta\n2\tb");
    expect(r.summary).toBe("read n.txt (2 lines)");
    const m = await readFileTool.run({ path: "nope.txt" }, ctx());
    expect(m.ok).toBe(false);
    expect(m.output).toContain("not found");
  });
});

describe("list_files", () => {
  it("skips node_modules", async () => {
    const r = await listFilesTool.run({}, ctx());
    expect(r.ok).toBe(true);
    expect(r.output).toContain("a.txt");
    expect(r.output).not.toContain("node_modules");
  });
});

describe("search", () => {
  it("finds matches, skipping binary and node_modules", async () => {
    const r = await searchTool.run({ pattern: "b" }, ctx());
    expect(r.ok).toBe(true);
    expect(r.output).toContain("a.txt:2:b");
    expect(r.output).not.toContain("bin.dat");
    expect(r.output).not.toContain("node_modules");
  });
  it("fails on invalid regex", async () => {
    const r = await searchTool.run({ pattern: "(" }, ctx());
    expect(r.ok).toBe(false);
  });
});

describe("git_diff", () => {
  it("reports a non-repo", async () => {
    const r = await gitDiffTool.run({}, ctx());
    expect(r.ok).toBe(false);
    expect(r.output).toContain("Not a git repository.");
  });
});

describe("workspace confinement", () => {
  let outside: string;
  beforeEach(() => {
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orthex-out-")));
    fs.writeFileSync(path.join(outside, "secret.txt"), "b secret\n");
  });
  afterEach(() => fs.rmSync(outside, { recursive: true, force: true }));

  it("rejects parent-relative and absolute patterns", async () => {
    const abs = outside.split(path.sep).join("/") + "/**";
    for (const pattern of ["../**", "../../**/*", abs]) {
      const r = await listFilesTool.run({ pattern }, ctx());
      expect(r.ok).toBe(false);
      expect(r.output).toContain("outside the workspace");
    }
    const s = await searchTool.run({ pattern: "b", glob: "../**" }, ctx());
    expect(s.ok).toBe(false);
    expect(s.output).toContain("outside the workspace");
  });
  it("does not follow links to outside dirs", async () => {
    try {
      fs.symlinkSync(outside, path.join(root, "link"), "junction");
    } catch {
      return;
    }
    const l = await listFilesTool.run({}, ctx());
    expect(l.output).not.toContain("secret.txt");
    const s = await searchTool.run({ pattern: "b" }, ctx());
    expect(s.ok).toBe(true);
    expect(s.output).toContain("a.txt:2:b");
    expect(s.output).not.toContain("secret");
  });
});

describe("Orthex's own folder inside the workspace", () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.ORTHEX_HOME;
    // As when orthex runs in the home folder: the key store is inside the workspace.
    process.env.ORTHEX_HOME = path.join(root, ".orthex");
    fs.mkdirSync(path.join(root, ".orthex", "sessions"), { recursive: true });
    fs.writeFileSync(path.join(root, ".orthex", "config.json"), '{"keys":{"openai":"sk-test-protected"}}');
    fs.writeFileSync(path.join(root, ".orthex", "sessions", "s.jsonl"), "sk-test-protected\n");
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.ORTHEX_HOME;
    else process.env.ORTHEX_HOME = saved;
  });

  it("read_file refuses it", async () => {
    for (const p of [".orthex/config.json", "./.orthex/../.orthex/config.json", path.join(root, ".orthex", "config.json")]) {
      const r = await readFileTool.run({ path: p }, ctx());
      expect(r.ok).toBe(false);
      expect(r.summary).toBe("protected path");
      expect(r.output).not.toContain("sk-test-protected");
    }
  });
  it("edit_file and write_file refuse it", async () => {
    const e = await editFileTool.prepare!({ path: ".orthex/config.json", old_string: "keys", new_string: "x" }, ctx());
    expect(e).toMatchObject({ ok: false, summary: "protected path" });
    const w = await writeFileTool.prepare!({ path: ".orthex/new.json", content: "x" }, ctx());
    expect(w).toMatchObject({ ok: false, summary: "protected path" });
    const run = await writeFileTool.run({ path: ".orthex/new.json", content: "x" }, ctx());
    expect(run).toMatchObject({ ok: false, summary: "protected path" });
    expect(fs.existsSync(path.join(root, ".orthex", "new.json"))).toBe(false);
  });
  it("list_files and search skip it", async () => {
    const l = await listFilesTool.run({}, ctx());
    expect(l.ok).toBe(true);
    expect(l.output).toContain("a.txt");
    expect(l.output).not.toContain(".orthex");
    const l2 = await listFilesTool.run({ pattern: ".orthex/**" }, ctx());
    expect(l2.output).not.toContain("config.json");
    const s = await searchTool.run({ pattern: "sk-test" }, ctx());
    expect(s.ok).toBe(true);
    expect(s.output).not.toContain("sk-test-protected");
  });
});
