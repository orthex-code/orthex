import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { folderKey, isHomeOrRoot, resolveCwd } from "../src/folders";

let home: string;
let project: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-folders-"));
  project = path.join(home, "proj");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, "a.txt"), "x");
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe("resolveCwd", () => {
  it("accepts absolute folders in any spelling and refuses relative, file, missing and device paths", () => {
    const real = fs.realpathSync.native(project);
    expect(resolveCwd(project.replace(/\\/g, "/"))).toBe(real);
    expect(resolveCwd(project + path.sep)).toBe(real);
    expect(resolveCwd("src")).toBeUndefined();
    expect(resolveCwd(path.join(project, "a.txt"))).toBeUndefined();
    expect(resolveCwd(path.join(project, "missing"))).toBeUndefined();
    expect(resolveCwd("\\\\?\\" + real)).toBeUndefined();
    expect(resolveCwd("\\\\.\\" + real)).toBeUndefined();
  });
});

describe("isHomeOrRoot", () => {
  it("is true for the home folder in any spelling and for roots, false for a project", () => {
    const real = fs.realpathSync.native(project);
    expect(isHomeOrRoot(real, project.replace(/\\/g, "/") + "/")).toBe(true);
    expect(isHomeOrRoot(path.parse(real).root, home)).toBe(true);
    expect(isHomeOrRoot(real, home)).toBe(false);
    expect(isHomeOrRoot(real, path.join(home, "missing"))).toBe(false);
  });
});

describe("folderKey", () => {
  it("gives one key for different spellings of the same folder", () => {
    const k = folderKey(project);
    expect(folderKey(project + path.sep)).toBe(k);
    expect(folderKey(path.join(project, "..", "proj"))).toBe(k);
    expect(folderKey(project.replace(/\\/g, "/"))).toBe(k);
  });
});
