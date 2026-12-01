import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findInstance, listInstances, registerInstance, removeInstance } from "../src/instances";

let home: string;
let saved: string | undefined;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-inst-"));
  saved = process.env.ORTHEX_HOME;
  process.env.ORTHEX_HOME = home;
});

afterEach(() => {
  if (saved === undefined) delete process.env.ORTHEX_HOME;
  else process.env.ORTHEX_HOME = saved;
  fs.rmSync(home, { recursive: true, force: true });
});

const file = (port = 4000) => path.join(home, "instances", `${process.pid}-${port}.json`);

describe("instances", () => {
  it("registers, finds and unregisters (idempotently)", () => {
    const cwd = path.join(home, "proj");
    const unregister = registerInstance({ cwd, port: 4000, token: "t", desktop: false });
    expect(fs.existsSync(file())).toBe(true);
    expect(findInstance(cwd)).toMatchObject({ cwd, port: 4000, token: "t", desktop: false, pid: process.pid });
    unregister();
    expect(fs.existsSync(file())).toBe(false);
    expect(() => unregister()).not.toThrow();
    expect(findInstance(cwd)).toBeUndefined();
  });

  it("matches cwd case-insensitively only on win32", () => {
    registerInstance({ cwd: path.join(home, "Proj"), port: 1, token: "t", desktop: true });
    const found = findInstance(path.join(home, "proj"));
    if (process.platform === "win32") expect(found).toBeDefined();
    else expect(found).toBeUndefined();
  });

  it("matches other spellings of the same folder", () => {
    const proj = path.join(home, "proj");
    fs.mkdirSync(path.join(proj, "sub"), { recursive: true });
    registerInstance({ cwd: proj, port: 1, token: "t", desktop: false });
    expect(findInstance(proj.replace(/\\/g, "/"))).toBeDefined();
    expect(findInstance(proj + path.sep)).toBeDefined();
    expect(findInstance(path.join(proj, "sub", ".."))).toBeDefined();
    expect(findInstance(fs.realpathSync.native(proj))).toBeDefined();
    expect(findInstance(path.join(proj, "sub"))).toBeUndefined();
  });

  it("keeps one file per registration: two cores of one process are both findable", () => {
    const a = path.join(home, "a");
    const b = path.join(home, "b");
    fs.mkdirSync(a);
    fs.mkdirSync(b);
    const offA = registerInstance({ cwd: a, port: 4001, token: "ta", desktop: false });
    registerInstance({ cwd: b, port: 4002, token: "tb", desktop: false });
    expect(fs.readdirSync(path.join(home, "instances")).sort()).toEqual([`${process.pid}-4001.json`, `${process.pid}-4002.json`]);
    expect(findInstance(a)).toMatchObject({ port: 4001, token: "ta" });
    expect(findInstance(b)).toMatchObject({ port: 4002, token: "tb" });
    offA();
    expect(findInstance(a)).toBeUndefined();
    expect(findInstance(b)).toMatchObject({ port: 4002 });
  });

  it("removeInstance removes only the targeted file, also an old-style <pid>.json of that port", () => {
    registerInstance({ cwd: path.join(home, "a"), port: 4001, token: "ta", desktop: false });
    registerInstance({ cwd: path.join(home, "b"), port: 4002, token: "tb", desktop: false });
    const legacy = path.join(home, "instances", `${process.pid}.json`);
    fs.writeFileSync(legacy, JSON.stringify({ pid: process.pid, cwd: path.join(home, "c"), port: 4003, token: "tc", desktop: false }));
    expect(findInstance(path.join(home, "c"))).toMatchObject({ port: 4003 });
    removeInstance({ pid: process.pid, port: 4001 });
    expect(fs.existsSync(file(4001))).toBe(false);
    expect(fs.existsSync(file(4002))).toBe(true);
    expect(fs.existsSync(legacy)).toBe(true);
    removeInstance({ pid: process.pid, port: 4002 });
    expect(fs.existsSync(legacy)).toBe(true);
    removeInstance({ pid: process.pid, port: 4003 });
    expect(fs.existsSync(legacy)).toBe(false);
    expect(listInstances()).toEqual([]);
  });

  it("drops entries whose pid is dead", () => {
    fs.mkdirSync(path.join(home, "instances"), { recursive: true });
    const dead = path.join(home, "instances", "999999.json");
    fs.writeFileSync(dead, JSON.stringify({ pid: 999999, cwd: "/x", port: 1, token: "t", desktop: false }));
    expect(listInstances()).toEqual([]);
    expect(fs.existsSync(dead)).toBe(false);
  });

  it("ignores null and partial instance files without throwing", () => {
    fs.mkdirSync(path.join(home, "instances"), { recursive: true });
    fs.writeFileSync(path.join(home, "instances", "2001.json"), "null");
    fs.writeFileSync(path.join(home, "instances", "2002.json"), JSON.stringify({ pid: process.pid }));
    expect(listInstances()).toEqual([]);
    expect(findInstance("/x")).toBeUndefined();
  });

  it("ignores corrupt files", () => {
    fs.mkdirSync(path.join(home, "instances"), { recursive: true });
    fs.writeFileSync(path.join(home, "instances", "1234.json"), "{oops");
    expect(listInstances()).toEqual([]);
  });
});
