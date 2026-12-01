import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { desktopFilePath, readDesktopFile, writeDesktopFile } from "../src/desktop-file";

let home: string;
let saved: string | undefined;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-dfile-"));
  saved = process.env.ORTHEX_HOME;
  process.env.ORTHEX_HOME = path.join(home, "nh");
});

afterEach(() => {
  if (saved === undefined) delete process.env.ORTHEX_HOME;
  else process.env.ORTHEX_HOME = saved;
  fs.rmSync(home, { recursive: true, force: true });
});

describe("desktop.json", () => {
  it("lives in ORTHEX_HOME", () => {
    expect(desktopFilePath()).toBe(path.join(home, "nh", "desktop.json"));
  });

  it("is null when missing", () => {
    expect(readDesktopFile()).toBeNull();
  });

  it("round-trips and merges partial writes", () => {
    writeDesktopFile({ exe: "C:\\Orthex\\Orthex.exe", version: "0.1.0" });
    expect(readDesktopFile()).toEqual({ exe: "C:\\Orthex\\Orthex.exe", version: "0.1.0", lastFolder: null });
    writeDesktopFile({ lastFolder: "C:\\proj" });
    expect(readDesktopFile()).toEqual({ exe: "C:\\Orthex\\Orthex.exe", version: "0.1.0", lastFolder: "C:\\proj" });
    writeDesktopFile({ exe: "electron.exe", args: ["C:\\repo\\apps\\desktop\\dist\\main.js"] });
    expect(readDesktopFile()).toEqual({
      exe: "electron.exe",
      version: "0.1.0",
      lastFolder: "C:\\proj",
      args: ["C:\\repo\\apps\\desktop\\dist\\main.js"],
    });
    // A packaged run drops the dev-only args.
    writeDesktopFile({ exe: "C:\\Orthex\\Orthex.exe", args: undefined });
    expect(readDesktopFile()).toEqual({ exe: "C:\\Orthex\\Orthex.exe", version: "0.1.0", lastFolder: "C:\\proj" });
  });

  it("is null when corrupt or of the wrong shape", () => {
    fs.mkdirSync(path.dirname(desktopFilePath()), { recursive: true });
    fs.writeFileSync(desktopFilePath(), "{not json");
    expect(readDesktopFile()).toBeNull();
    fs.writeFileSync(desktopFilePath(), JSON.stringify({ exe: 1, version: "0.1.0", lastFolder: null }));
    expect(readDesktopFile()).toBeNull();
    fs.writeFileSync(desktopFilePath(), JSON.stringify({ exe: "x", version: "0.1.0", lastFolder: null, args: [1] }));
    expect(readDesktopFile()).toBeNull();
  });

  it("a failed write throws and leaves no temp file behind", () => {
    // A folder where the file should be: the rename fails.
    fs.mkdirSync(desktopFilePath(), { recursive: true });
    expect(() => writeDesktopFile({ exe: "a.exe", version: "1" })).toThrow();
    expect(fs.readdirSync(path.dirname(desktopFilePath())).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("a write over a corrupt file starts fresh", () => {
    fs.mkdirSync(path.dirname(desktopFilePath()), { recursive: true });
    fs.writeFileSync(desktopFilePath(), "garbage");
    writeDesktopFile({ exe: "a.exe", version: "1" });
    expect(readDesktopFile()).toEqual({ exe: "a.exe", version: "1", lastFolder: null });
  });
});
