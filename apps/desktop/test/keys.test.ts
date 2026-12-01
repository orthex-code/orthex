import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeyStoreUnavailableError } from "@orthex/core";
import { desktopKeysPath, safeStorageKeyStore, type SafeStorageLike } from "../src/keys";

let home: string;
let saved: string | undefined;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-dkeys-"));
  saved = process.env.ORTHEX_HOME;
  process.env.ORTHEX_HOME = home;
});

afterEach(() => {
  if (saved === undefined) delete process.env.ORTHEX_HOME;
  else process.env.ORTHEX_HOME = saved;
  fs.rmSync(home, { recursive: true, force: true });
});

/** A stand-in cipher: base64 of the reversed text, so the file never holds the plaintext. */
const fakeSafeStorage = (available = true): SafeStorageLike => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from(Buffer.from([...s].reverse().join(""), "utf8").toString("base64")),
  decryptString: (b) => [...Buffer.from(b.toString(), "base64").toString("utf8")].reverse().join(""),
});

describe("safeStorageKeyStore", () => {
  it("stores keys encrypted in <ORTHEX_HOME>/desktop-keys.bin", () => {
    const store = safeStorageKeyStore(fakeSafeStorage());
    store.set("anthropic", "sk-ant-secret");
    expect(desktopKeysPath()).toBe(path.join(home, "desktop-keys.bin"));
    expect(fs.readFileSync(desktopKeysPath(), "utf8")).not.toContain("sk-ant-secret");
    expect(store.get("anthropic")).toBe("sk-ant-secret");
    expect(store.has("openai")).toBe(false);
  });

  it("refuses to store when encryption is unavailable", () => {
    const store = safeStorageKeyStore(fakeSafeStorage(false));
    expect(() => store.set("anthropic", "k")).toThrow(KeyStoreUnavailableError);
    expect(store.has("anthropic")).toBe(false);
    expect(fs.existsSync(desktopKeysPath())).toBe(false);
  });
});
