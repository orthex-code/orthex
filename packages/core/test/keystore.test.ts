import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, resolveKey, saveConfig, type OrthexConfig } from "../src/config";
import { OrthexCore } from "../src/core";
import { createFakeModel } from "../src/fake-model";
import { configKeyStore, encryptedFileKeyStore, KeyStoreError, KeyStoreUnavailableError, type KeyStore } from "../src/keystore";

// Fake reversible "encryption": base64 of the reversed string. Never real crypto.
const fakeEnc = (s: string): Buffer => Buffer.from(Buffer.from([...s].reverse().join("")).toString("base64"), "utf8");
const fakeDec = (b: Buffer): string => [...Buffer.from(b.toString("utf8"), "base64").toString("utf8")].reverse().join("");

let home: string;
let cwd: string;
let file: string;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-ks-"));
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-ks-cwd-"));
  file = path.join(home, "sub", "keys.bin");
  for (const k of ["ORTHEX_HOME", "ORTHEX_DEV_GATE", "ORTHEX_FAKE_MODEL", "OPENAI_API_KEY"]) saved[k] = process.env[k];
  process.env.ORTHEX_HOME = home;
  process.env.ORTHEX_DEV_GATE = "1";
  delete process.env.ORTHEX_FAKE_MODEL;
  delete process.env.OPENAI_API_KEY;
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(cwd, { recursive: true, force: true });
});

const make = (available = true): KeyStore => encryptedFileKeyStore({ file, encrypt: fakeEnc, decrypt: fakeDec, available: () => available });

describe("encryptedFileKeyStore", () => {
  it("round-trips a key and never writes it in plaintext", () => {
    const s = make();
    expect(s.has("openai")).toBe(false);
    s.set("openai", "sk-test-plain");
    s.set("anthropic", "sk-test-ant");
    expect(s.get("openai")).toBe("sk-test-plain");
    expect(s.get("anthropic")).toBe("sk-test-ant");
    expect(s.has("openai")).toBe(true);
    expect(s.get("google")).toBeUndefined();
    const raw = fs.readFileSync(file, "utf8");
    expect(raw).not.toContain("sk-test-plain");
    expect(fs.readdirSync(path.dirname(file))).toEqual(["keys.bin"]);
    expect(make().get("openai")).toBe("sk-test-plain");
  });

  it("throws KeyStoreUnavailableError and writes nothing when unavailable", () => {
    const s = make(false);
    expect(() => s.set("openai", "sk-test-x")).toThrow(KeyStoreUnavailableError);
    expect(() => s.set("openai", "sk-test-x")).toThrow("Secure key storage is not available on this system.");
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(path.dirname(file))).toBe(false);
  });

  it("returns undefined for a missing or corrupt file", () => {
    const s = make();
    expect(s.get("openai")).toBeUndefined();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "not-encrypted-garbage");
    expect(s.get("openai")).toBeUndefined();
    expect(s.has("openai")).toBe(false);
  });

  it("set refuses to overwrite a file it cannot decrypt, leaving it untouched", () => {
    make().set("anthropic", "sk-test-other");
    const before = fs.readFileSync(file);
    const broken = encryptedFileKeyStore({
      file,
      encrypt: fakeEnc,
      decrypt: () => {
        throw new Error("decrypt failed sk-test-other");
      },
      available: () => true,
    });
    expect(broken.get("anthropic")).toBeUndefined();
    expect(broken.has("anthropic")).toBe(false);
    let err: unknown;
    try {
      broken.set("openai", "sk-test-new");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(KeyStoreError);
    expect((err as Error).message).toBe("Could not read the existing secure key file; it was left unchanged.");
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    expect(fs.readdirSync(path.dirname(file))).toEqual(["keys.bin"]);
    expect(make().get("anthropic")).toBe("sk-test-other");
  });

  it("set throws on a read error other than a missing file (a directory at the path)", () => {
    fs.mkdirSync(file, { recursive: true });
    const s = make();
    expect(s.get("openai")).toBeUndefined();
    expect(s.has("openai")).toBe(false);
    expect(() => s.set("openai", "sk-test-x")).toThrow(KeyStoreError);
    expect(fs.statSync(file).isDirectory()).toBe(true);
    expect(fs.readdirSync(file)).toEqual([]);
  });

  it("set throws on a corrupt (undecodable) file instead of replacing it", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "not-encrypted-garbage");
    expect(() => make().set("openai", "sk-test-new")).toThrow(KeyStoreError);
    expect(fs.readFileSync(file, "utf8")).toBe("not-encrypted-garbage");
  });

  it("does not leak key material in errors from encrypt", () => {
    const s = encryptedFileKeyStore({
      file,
      encrypt: (x) => {
        throw new Error(`boom ${x}`);
      },
      decrypt: fakeDec,
      available: () => true,
    });
    let msg = "";
    try {
      s.set("openai", "sk-test-leak");
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).not.toBe("");
    expect(msg).not.toContain("sk-test-leak");
  });
});

describe("resolveKey with a store", () => {
  const cfg = (keys: OrthexConfig["keys"] = {}): OrthexConfig => ({ provider: "openai", model: "m", mode: "ask", keys });

  it("env wins over the store, the store wins over legacy config keys", () => {
    const s = make();
    s.set("openai", "sk-test-store");
    expect(resolveKey(cfg({ openai: "sk-test-legacy" }), "openai", s)).toBe("sk-test-store");
    process.env.OPENAI_API_KEY = "sk-test-env";
    expect(resolveKey(cfg(), "openai", s)).toBe("sk-test-env");
    delete process.env.OPENAI_API_KEY;
    expect(resolveKey(cfg({ openai: "sk-test-legacy" }), "google", s)).toBeUndefined();
    expect(resolveKey(cfg({ google: "sk-test-legacy" }), "google", s)).toBe("sk-test-legacy");
  });
});

describe("configKeyStore", () => {
  it("reads and writes config.json keys, preserving the rest", () => {
    saveConfig({ ...loadConfig(), mode: "full" });
    const s = configKeyStore();
    expect(s.has("openai")).toBe(false);
    s.set("openai", "sk-test-cfg");
    expect(s.get("openai")).toBe("sk-test-cfg");
    expect(loadConfig().keys.openai).toBe("sk-test-cfg");
    expect(loadConfig().mode).toBe("full");
  });
});

describe("OrthexCore with a key store", () => {
  const coreWith = (keyStore: KeyStore) =>
    new OrthexCore({ cwd, keyStore, modelFactory: () => createFakeModel([[{ text: "hello" }]]) });

  it("setKey writes to the store, not config.json, and keySet is true", () => {
    const store = make();
    const core = coreWith(store);
    core.setModel("openai", "gpt-5");
    expect(core.state().keySet).toBe(false);
    core.setKey("openai", "sk-test-core");
    expect(core.state().keySet).toBe(true);
    expect(store.get("openai")).toBe("sk-test-core");
    expect(loadConfig().keys.openai).toBeUndefined();
    expect(fs.readFileSync(path.join(home, "config.json"), "utf8")).not.toContain("sk-test-core");
  });

  it("keySet reflects a key already in the store", () => {
    const store = make();
    store.set("anthropic", "sk-test-pre");
    expect(coreWith(store).state().keySet).toBe(true);
  });

  it("redacts store-held keys of any provider in model errors", async () => {
    const store = make();
    store.set("google", "sk-test-other-provider");
    const core = new OrthexCore({
      cwd,
      keyStore: store,
      modelFactory: () => {
        throw new Error("upstream said sk-test-other-provider is bad");
      },
    });
    await core.init();
    const events: unknown[] = [];
    core.onEvent((e) => events.push(e));
    await core.prompt("hi");
    const out = JSON.stringify(events);
    expect(out).toContain("Model call failed");
    expect(out).not.toContain("sk-test-other-provider");
  });
});

describe("memoryKeyStore", () => {
  it("keeps keys in memory only and never touches ORTHEX_HOME", async () => {
    const { memoryKeyStore } = await import("../src/keystore");
    const store = memoryKeyStore();
    expect(store.has("anthropic")).toBe(false);
    store.set("anthropic", "sk-test");
    expect(store.get("anthropic")).toBe("sk-test");
    expect(store.has("openai")).toBe(false);
    expect(memoryKeyStore().has("anthropic")).toBe(false);
  });
});
