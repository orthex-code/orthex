import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WorkspaceError, orthexHome, resolveInWorkspace, toWorkspaceRelative } from "../src/paths";

let root: string;
let outside: string;

beforeAll(() => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "orthex-paths-")));
  root = path.join(base, "ws");
  outside = path.join(base, "outside");
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(root, "src", "a.ts"), "x");
  fs.writeFileSync(path.join(outside, "f"), "x");
});

afterAll(() => {
  fs.rmSync(path.dirname(root), { recursive: true, force: true });
});

describe("resolveInWorkspace", () => {
  it("resolves a file inside the workspace", () => {
    expect(resolveInWorkspace(root, "src/a.ts").endsWith(`src${path.sep}a.ts`)).toBe(true);
  });
  it("rejects .. escapes", () => {
    expect(() => resolveInWorkspace(root, "../x")).toThrow(WorkspaceError);
    expect(() => resolveInWorkspace(root, "src/../../x")).toThrow(WorkspaceError);
  });
  it("rejects absolute paths outside", () => {
    expect(() => resolveInWorkspace(root, path.resolve(root, "..", "other"))).toThrow(WorkspaceError);
  });
  it("resolves a not-yet-existing file", () => {
    const p = resolveInWorkspace(root, "src/new.ts");
    expect(p.endsWith(`src${path.sep}new.ts`)).toBe(true);
  });
  it("rejects symlinks pointing outside", (ctx) => {
    try {
      fs.symlinkSync(outside, path.join(root, "link"), "junction");
    } catch {
      ctx.skip();
    }
    expect(() => resolveInWorkspace(root, "link/f")).toThrow(WorkspaceError);
  });
  it("rejects dangling symlinks pointing outside (as dir and as file)", (ctx) => {
    const missing = path.join(outside, "missing");
    try {
      fs.symlinkSync(missing, path.join(root, "dl"), "junction");
      fs.symlinkSync(path.join(outside, "missing-file"), path.join(root, "dlf"), "file");
    } catch {
      ctx.skip();
    }
    expect(() => resolveInWorkspace(root, "dl/x.txt")).toThrow(WorkspaceError);
    expect(() => resolveInWorkspace(root, "dlf")).toThrow(WorkspaceError);
  });
  it.runIf(process.platform === "win32")("win32: case-insensitive, other drives and UNC", () => {
    expect(resolveInWorkspace(root, root.toUpperCase() + "\\src\\a.ts")).toBeTruthy();
    expect(() => resolveInWorkspace(root, "D:\\x")).toThrow(WorkspaceError);
    expect(() => resolveInWorkspace(root, "\\\\server\\share\\x")).toThrow(WorkspaceError);
  });
});

describe("toWorkspaceRelative", () => {
  it("uses forward slashes", () => {
    expect(toWorkspaceRelative(root, path.join(root, "src", "a.ts"))).toBe("src/a.ts");
  });
});

describe("orthexHome", () => {
  it("honours ORTHEX_HOME", () => {
    const prev = process.env.ORTHEX_HOME;
    try {
      process.env.ORTHEX_HOME = "/tmp/nh";
      expect(orthexHome()).toBe("/tmp/nh");
      delete process.env.ORTHEX_HOME;
      expect(orthexHome()).toBe(path.join(os.homedir(), ".orthex"));
    } finally {
      if (prev === undefined) delete process.env.ORTHEX_HOME;
      else process.env.ORTHEX_HOME = prev;
    }
  });
});
