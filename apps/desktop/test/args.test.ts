import path from "node:path";
import { describe, expect, it } from "vitest";
import { launchData, parseDesktopArgs, secondInstanceCwd } from "../src/args";

const proj = path.resolve("/work/proj");

describe("parseDesktopArgs", () => {
  it("reads --cwd <path> and --cwd=<path>", () => {
    expect(parseDesktopArgs(["C:\\app\\Orthex.exe", "--cwd", "C:\\proj"])).toEqual({ cwd: "C:\\proj" });
    expect(parseDesktopArgs(["electron.exe", "dist/main.js", "--cwd=C:\\my proj"], { hasScript: true })).toEqual({
      cwd: "C:\\my proj",
    });
  });

  it("ignores Electron and Chromium flags and returns nothing without --cwd", () => {
    const argv = ["Orthex.exe", "--allow-file-access-from-files", "--original-process-start-time=13377", "--enable-logging"];
    expect(parseDesktopArgs(argv)).toEqual({});
    expect(parseDesktopArgs([...argv, "--cwd", "D:\\x", "--no-sandbox"])).toEqual({ cwd: "D:\\x" });
    expect(parseDesktopArgs(["electron.exe", "dist/main.js", "--enable-logging"], { hasScript: true })).toEqual({});
  });

  it("finds the folder when Chromium moved the switches before the positionals", () => {
    const packaged = ["Orthex.exe", "--cwd", "--allow-file-access-from-files", "--original-process-start-time=1", "C:\\proj"];
    expect(parseDesktopArgs(packaged)).toEqual({ cwd: "C:\\proj" });
    const dev = ["electron.exe", "--cwd", "--allow-file-access-from-files", "C:\\repo\\apps\\desktop\\dist\\main.js", "C:\\proj"];
    expect(parseDesktopArgs(dev, { hasScript: true })).toEqual({ cwd: "C:\\proj" });
  });

  it("prefers --cwd=<path> wherever it is", () => {
    expect(parseDesktopArgs(["Orthex.exe", "--allow-file-access-from-files", "--cwd=C:\\a", "C:\\stray"])).toEqual({ cwd: "C:\\a" });
  });

  it("ignores --cwd without a value", () => {
    expect(parseDesktopArgs(["Orthex.exe", "--cwd"])).toEqual({});
    expect(parseDesktopArgs(["Orthex.exe", "--cwd="])).toEqual({});
    expect(parseDesktopArgs(["Orthex.exe", "--cwd", "--enable-logging"])).toEqual({});
    expect(parseDesktopArgs(["electron.exe", "--cwd", "--x", "dist/main.js"], { hasScript: true })).toEqual({});
  });
});

describe("launchData", () => {
  it("resolves a relative --cwd against the launch's working directory", () => {
    expect(launchData(["Orthex.exe", "--cwd=proj"], path.resolve("/work"))).toEqual({ cwd: proj, workingDirectory: path.resolve("/work") });
    expect(launchData(["Orthex.exe"], "/w")).toEqual({ workingDirectory: "/w" });
  });
});

describe("secondInstanceCwd", () => {
  it("uses additionalData first, even when argv was reordered", () => {
    const argv = ["Orthex.exe", "--cwd", "--allow-file-access-from-files", "C:\\other"];
    expect(secondInstanceCwd(argv, "/ignored", { cwd: proj, workingDirectory: "/w" })).toBe(proj);
  });

  it("resolves a relative additionalData cwd against its working directory", () => {
    expect(secondInstanceCwd([], "/elsewhere", { cwd: "proj", workingDirectory: path.resolve("/work") })).toBe(proj);
  });

  it("falls back to argv, resolved against the second launch's working directory", () => {
    expect(secondInstanceCwd(["Orthex.exe", "--cwd=proj"], path.resolve("/work"), undefined)).toBe(proj);
    expect(secondInstanceCwd(["Orthex.exe", "--cwd", "--flag", "proj"], path.resolve("/work"), {})).toBe(proj);
    expect(secondInstanceCwd(["Orthex.exe", "--cwd=proj"], path.resolve("/work"), { cwd: 42 })).toBe(proj);
  });

  it("is undefined when the launch asked for no folder", () => {
    expect(secondInstanceCwd(["Orthex.exe", "--enable-logging"], "/w", { workingDirectory: "/w" })).toBeUndefined();
  });
});
