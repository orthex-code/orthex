import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openAtStartup, pickFolder, REFUSED_TEXT, type OpenOutcome } from "../src/folders";
import type { DesktopFile } from "../src/desktop-file";

let tmp: string;
let home: string;
let a: string;
let b: string;

beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "orthex-pick-")));
  home = path.join(tmp, "home");
  a = path.join(home, "a");
  b = path.join(home, "b");
  fs.mkdirSync(a, { recursive: true });
  fs.mkdirSync(b, { recursive: true });
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const df = (lastFolder: string | null): DesktopFile => ({ exe: "x.exe", version: "0.1.0", lastFolder });
const never = () =>
  vi.fn(async (): Promise<string | null> => {
    throw new Error("picker should not open");
  });

describe("pickFolder", () => {
  it("prefers --cwd over the last folder, and returns its canonical spelling", async () => {
    const got = await pickFolder({ argCwd: a.replace(/\\/g, "/") + "/", desktopFile: df(b), choose: never(), home });
    expect(got).toBe(a);
  });

  it("uses the last folder when there is no --cwd", async () => {
    expect(await pickFolder({ desktopFile: df(b), choose: never(), home })).toBe(b);
  });

  it("opens the picker when there is no --cwd and no last folder", async () => {
    const choose = vi.fn(async () => a);
    expect(await pickFolder({ desktopFile: null, choose, home })).toBe(a);
    expect(choose).toHaveBeenCalledTimes(1);
  });

  it("opens the picker when the last folder no longer exists", async () => {
    const choose = vi.fn(async () => a);
    const onRefused = vi.fn();
    expect(await pickFolder({ desktopFile: df(path.join(home, "gone")), choose, home, onRefused })).toBe(a);
    expect(choose).toHaveBeenCalledTimes(1);
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("refuses home and roots given as --cwd, says why, then lets the user choose again", async () => {
    const onRefused = vi.fn();
    const root = path.parse(a).root;
    const choose = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(root).mockResolvedValueOnce(b);
    expect(await pickFolder({ argCwd: home, desktopFile: df(a), choose, home, onRefused })).toBe(b);
    expect(onRefused).toHaveBeenNthCalledWith(1, "home_or_root", home);
    expect(onRefused).toHaveBeenNthCalledWith(2, "home_or_root", root);
    expect(choose).toHaveBeenCalledTimes(2);
    expect(REFUSED_TEXT.home_or_root).toMatch(/home folder/);
  });

  it("refuses a --cwd that is not an existing folder", async () => {
    const onRefused = vi.fn();
    const choose = vi.fn(async () => null);
    expect(await pickFolder({ argCwd: path.join(home, "gone"), desktopFile: df(a), choose, home, onRefused })).toBeNull();
    expect(onRefused).toHaveBeenCalledWith("not_a_folder", path.join(home, "gone"));
  });

  it("returns null when the user cancels the picker", async () => {
    expect(await pickFolder({ desktopFile: null, choose: async () => null, home })).toBeNull();
  });

  it("skips a last folder that is the home folder", async () => {
    const choose = vi.fn(async () => a);
    expect(await pickFolder({ desktopFile: df(home), choose, home })).toBe(a);
  });
});

describe("openAtStartup", () => {
  const opener = (outcomes: Record<string, OpenOutcome>) => vi.fn(async (cwd: string) => outcomes[cwd] ?? "opened");

  it("opens the last folder without the picker when it is free", async () => {
    const open = opener({});
    await openAtStartup({ desktopFile: df(a), choose: never(), home }, open);
    expect(open.mock.calls).toEqual([[a]]);
  });

  it("falls through to the picker when the last folder is open elsewhere", async () => {
    const open = opener({ [a]: "in_use" });
    const choose = vi.fn(async (): Promise<string | null> => b);
    await openAtStartup({ desktopFile: df(a), choose, home }, open);
    expect(open.mock.calls).toEqual([[a], [b]]);
    expect(choose).toHaveBeenCalledTimes(1);
  });

  it("falls through to the picker when --cwd is open elsewhere", async () => {
    const open = opener({ [a]: "in_use" });
    const choose = vi.fn(async (): Promise<string | null> => b);
    await openAtStartup({ argCwd: a, desktopFile: df(b), choose, home }, open);
    expect(open.mock.calls).toEqual([[a], [b]]);
  });

  it("keeps refusing the in-use folder: picking it again shows the picker again", async () => {
    const open = opener({ [a]: "in_use" });
    const picks = [a, b];
    const choose = vi.fn(async (): Promise<string | null> => picks.shift() ?? null);
    await openAtStartup({ desktopFile: df(a), choose, home }, open);
    expect(open.mock.calls).toEqual([[a], [a], [b]]);
    expect(choose).toHaveBeenCalledTimes(2);
  });

  it("stops when the picker is cancelled after an in-use folder", async () => {
    const open = opener({ [a]: "in_use" });
    const choose = vi.fn(async (): Promise<string | null> => null);
    await openAtStartup({ desktopFile: df(a), choose, home }, open);
    expect(open.mock.calls).toEqual([[a]]);
    expect(choose).toHaveBeenCalledTimes(1);
  });

  it("does not reopen the picker after a failed start", async () => {
    const open = opener({ [a]: "failed" });
    await openAtStartup({ desktopFile: df(a), choose: never(), home }, open);
    expect(open.mock.calls).toEqual([[a]]);
  });
});
