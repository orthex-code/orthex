import { describe, expect, it } from "vitest";
import { keepFile, MAX_FILE_BYTES, MAX_TOTAL_BYTES, readFolder } from "../src/folder";

describe("keepFile (Open folder filter)", () => {
  it("skips dependency, VCS and build folders", () => {
    for (const p of ["node_modules/x.js", "a/node_modules/x.js", ".git/HEAD", "dist/a.js", ".next/a.js", "build/out.js"]) {
      expect(keepFile(p, 10, 0), p).toBe(false);
    }
  });
  it("skips binary-looking files by extension", () => {
    for (const p of ["a.png", "b.jpg", "font.woff2", "x.zip", "app.exe", "doc.pdf"]) expect(keepFile(p, 10, 0), p).toBe(false);
  });
  it("skips files over 200 KB and anything once the 2 MB total is reached", () => {
    expect(MAX_FILE_BYTES).toBe(200 * 1024);
    expect(MAX_TOTAL_BYTES).toBe(2 * 1024 * 1024);
    expect(keepFile("src/big.ts", MAX_FILE_BYTES + 1, 0)).toBe(false);
    expect(keepFile("src/a.ts", 100, MAX_TOTAL_BYTES - 50)).toBe(false);
  });
  it("keeps ordinary source and text files", () => {
    for (const p of ["src/a.ts", "README.md", "package.json", ".env.example", "Makefile"]) expect(keepFile(p, 1000, 0), p).toBe(true);
  });
});

const fileAt = (rel: string, content: string) => {
  const f = new File([content], rel.split("/").pop()!);
  Object.defineProperty(f, "webkitRelativePath", { value: rel });
  return f;
};

describe("readFolder", () => {
  it("strips the folder name, skips what keepFile skips and NUL files", async () => {
    const r = await readFolder([
      fileAt("proj/src/a.ts", "export {};\n"),
      fileAt("proj/node_modules/x/index.js", "x"),
      fileAt("proj/logo.png", "png"),
      fileAt("proj/data.txt", "a\u0000b"),
    ]);
    expect(r).toEqual({ name: "proj", files: { "src/a.ts": "export {};\n" }, skipped: 3, truncated: false });
  });

  it("stops at the 2 MB total and says so", async () => {
    const chunk = "x".repeat(150 * 1024);
    const many = Array.from({ length: 20 }, (_, i) => fileAt(`big/f${String(i).padStart(2, "0")}.txt`, chunk));
    const r = await readFolder(many);
    expect(Object.keys(r.files).length).toBe(13);
    expect(r.skipped).toBe(7);
    expect(r.truncated).toBe(true);
  });

  it("counts a file it cannot read as skipped instead of failing the whole folder", async () => {
    const locked = fileAt("proj/locked.ts", "x");
    Object.defineProperty(locked, "text", { value: () => Promise.reject(new DOMException("locked", "NotReadableError")) });
    const r = await readFolder([fileAt("proj/a.ts", "a"), locked]);
    expect(r).toEqual({ name: "proj", files: { "a.ts": "a" }, skipped: 1, truncated: false });
  });
});
