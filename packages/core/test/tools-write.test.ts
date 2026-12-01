import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCommandTool } from "../src/tools/command";
import { editFileTool, writeFileTool } from "../src/tools/write";

let root: string;
const ctx = (signal: AbortSignal = new AbortController().signal) => ({ root, signal });

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orthex-write-")));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src", "a.ts"), "keep\nold\nkeep2\n");
  fs.writeFileSync(path.join(root, "dup.txt"), "x\nx\n");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("edit_file", () => {
  it("fails when old_string is not found", async () => {
    const r = await editFileTool.run({ path: "src/a.ts", old_string: "nope", new_string: "z" }, ctx());
    expect(r.ok).toBe(false);
    expect(r.output).toContain("not found");
  });
  it("fails when old_string is ambiguous", async () => {
    const r = await editFileTool.run({ path: "dup.txt", old_string: "x", new_string: "y" }, ctx());
    expect(r.ok).toBe(false);
    expect(r.output).toContain("appears 2 times");
    expect(fs.readFileSync(path.join(root, "dup.txt"), "utf8")).toBe("x\nx\n");
  });
  it("edits a unique match", async () => {
    const r = await editFileTool.run({ path: "src/a.ts", old_string: "old", new_string: "new" }, ctx());
    expect(r.ok).toBe(true);
    expect(r.summary).toBe("edit src/a.ts (+1 −1)");
    expect(r.diff).toContain("-old");
    expect(r.diff).toContain("+new");
    expect(fs.readFileSync(path.join(root, "src", "a.ts"), "utf8")).toBe("keep\nnew\nkeep2\n");
  });
  it("treats $ in new_string literally", async () => {
    await editFileTool.run({ path: "src/a.ts", old_string: "old", new_string: "$&$1" }, ctx());
    expect(fs.readFileSync(path.join(root, "src", "a.ts"), "utf8")).toContain("$&$1");
  });
  it("prepare shows the diff without writing", async () => {
    const r = await editFileTool.prepare!({ path: "src/a.ts", old_string: "old", new_string: "new" }, ctx());
    expect("detail" in r && r.detail).toMatchObject({ kind: "edit", path: "src/a.ts" });
    expect(fs.readFileSync(path.join(root, "src", "a.ts"), "utf8")).toContain("old");
  });
  it("prepare returns a failure result when the edit cannot apply", async () => {
    const r = await editFileTool.prepare!({ path: "src/a.ts", old_string: "nope", new_string: "z" }, ctx());
    expect("detail" in r).toBe(false);
    expect((r as { ok: boolean }).ok).toBe(false);
  });
  it("rejects outside paths", async () => {
    const r = await editFileTool.run({ path: "../x.txt", old_string: "a", new_string: "b" }, ctx());
    expect(r.ok).toBe(false);
    expect(r.summary).toBe("outside the workspace");
  });
});

describe("edit_file CRLF and binary", () => {
  it("matches multi-line old_string on a CRLF file and keeps CRLF", async () => {
    fs.writeFileSync(path.join(root, "w.txt"), "a\r\nb\r\nc\r\n");
    const r = await editFileTool.run({ path: "w.txt", old_string: "a\nb", new_string: "x\ny\nz" }, ctx());
    expect(r.ok).toBe(true);
    expect(fs.readFileSync(path.join(root, "w.txt"), "utf8")).toBe("x\r\ny\r\nz\r\nc\r\n");
  });
  it("single-line edit on a CRLF file does not mix endings", async () => {
    fs.writeFileSync(path.join(root, "w.txt"), "a\r\nb\r\n");
    await editFileTool.run({ path: "w.txt", old_string: "b", new_string: "b\nc" }, ctx());
    expect(fs.readFileSync(path.join(root, "w.txt"), "utf8")).toBe("a\r\nb\r\nc\r\n");
  });
  it("refuses binary files", async () => {
    fs.writeFileSync(path.join(root, "b.bin"), Buffer.from([97, 0, 98]));
    const e = await editFileTool.run({ path: "b.bin", old_string: "a", new_string: "z" }, ctx());
    const w = await writeFileTool.run({ path: "b.bin", content: "z" }, ctx());
    expect(e.ok).toBe(false);
    expect(w.ok).toBe(false);
    expect(fs.readFileSync(path.join(root, "b.bin")).length).toBe(3);
  });
});

describe("write_file", () => {
  it("creates a new file with parent dirs", async () => {
    const r = await writeFileTool.run({ path: "src/deep/n.ts", content: "a\nb\nc\n" }, ctx());
    expect(r.ok).toBe(true);
    expect(r.summary).toBe("write src/deep/n.ts (+3 −0)");
    expect(fs.readFileSync(path.join(root, "src", "deep", "n.ts"), "utf8")).toBe("a\nb\nc\n");
  });
  it("overwrites an existing file", async () => {
    const r = await writeFileTool.run({ path: "dup.txt", content: "z\n" }, ctx());
    expect(r.summary).toBe("write dup.txt (+1 −2)");
  });
  it("rejects outside paths", async () => {
    const r = await writeFileTool.run({ path: "../out.txt", content: "x" }, ctx());
    expect(r.ok).toBe(false);
    expect(fs.existsSync(path.join(root, "..", "out.txt"))).toBe(false);
  });
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
async function waitDead(pid: number): Promise<boolean> {
  for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100));
  return !alive(pid);
}
const HANG = 'node -e "console.log(process.pid);setInterval(()=>{},1000)"';

describe("run_command", () => {
  it("runs a command", async () => {
    const r = await runCommandTool.run({ command: 'node -e "console.log(1)"' }, ctx());
    expect(r.ok).toBe(true);
    expect(r.output).toContain("1");
    expect(r.summary).toBe('run node -e "console.log(1)" (exit 0)');
  });
  it("trims long commands in the summary", async () => {
    const long = `node -e "console.log('${"a".repeat(60)}')"`;
    const r = await runCommandTool.run({ command: long }, ctx());
    expect(r.summary).toBe(`run ${long.slice(0, 40)}… (exit 0)`);
  });
  it("reports a non-zero exit", async () => {
    const r = await runCommandTool.run({ command: 'node -e "process.exit(3)"' }, ctx());
    expect(r.ok).toBe(false);
    expect(r.summary).toMatch(/\(exit 3\)$/);
  });
  it("kills the process on timeout", async () => {
    const r = await runCommandTool.run({ command: HANG, timeout_ms: 1500 }, ctx());
    expect(r.ok).toBe(false);
    expect(r.output).toContain("timed out after 1500 ms");
    const pid = Number(r.output.split(/\r?\n/)[0]);
    expect(pid).toBeGreaterThan(0);
    expect(await waitDead(pid)).toBe(true);
  }, 15000);
  it("kills the process on abort", async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 1500);
    const r = await runCommandTool.run({ command: HANG }, ctx(ac.signal));
    expect(r.ok).toBe(false);
    expect(r.output).toContain("aborted");
    const pid = Number(r.output.split(/\r?\n/)[0]);
    expect(pid).toBeGreaterThan(0);
    expect(await waitDead(pid)).toBe(true);
  }, 15000);
  it("does not hang on stdin", async () => {
    const cmd = "node -e \"process.stdin.resume();process.stdin.on('end',()=>console.log('eof'))\"";
    const r = await runCommandTool.run({ command: cmd, timeout_ms: 10000 }, ctx());
    expect(r.ok).toBe(true);
    expect(r.output).toContain("eof");
  }, 15000);
  it("bounds multi-megabyte output", async () => {
    const t0 = Date.now();
    const r = await runCommandTool.run({ command: "node -e \"process.stdout.write('y'.repeat(8000000))\"" }, ctx());
    expect(r.ok).toBe(true);
    expect(r.output).toContain("[… 7972000 characters omitted …]");
    expect(r.output.length).toBeLessThan(31000);
    expect(Date.now() - t0).toBeLessThan(10000);
  }, 15000);
  it("truncates large output", async () => {
    const r = await runCommandTool.run({ command: "node -e \"process.stdout.write('x'.repeat(40000))\"" }, ctx());
    expect(r.ok).toBe(true);
    expect(r.output).toContain("characters omitted");
    expect(r.output.length).toBeLessThan(31000);
  });
  it("keeps the end of long output, where the error usually is", async () => {
    const cmd = "node -e \"process.stdout.write('START-'+'z'.repeat(1000000)+'\\n');console.log('FINAL-ERROR-LINE')\"";
    const r = await runCommandTool.run({ command: cmd }, ctx());
    expect(r.ok).toBe(true);
    expect(r.output.startsWith("START-zzz")).toBe(true);
    expect(r.output).toMatch(/\[… \d+ characters omitted …\]/);
    expect(r.output.trimEnd().endsWith("FINAL-ERROR-LINE")).toBe(true);
    expect(r.output.length).toBeLessThanOrEqual(30100);
  }, 15000);
});
