import { describe, expect, it } from "vitest";
import { readSettings } from "../src/settings";

const A = "0xabcdef0123456789abcdef0123456789abcdef01";

describe("readSettings", () => {
  it("has defaults", () => {
    const s = readSettings({} as NodeJS.ProcessEnv);
    expect(s.chainId).toBe(99901);
    expect(s.minHold).toBe(25000);
    expect(s.allowlist).toEqual([]);
    expect(s.production).toBe(false);
    expect(s.tokenAddress).toBeUndefined();
  });

  it("honours the fake balance outside production", () => {
    expect(readSettings({ ORTHEX_GATE_FAKE_BALANCE: "30000" } as NodeJS.ProcessEnv).fakeBalance).toBe(30000);
  });

  it("ignores the fake balance in production", () => {
    const s = readSettings({ NODE_ENV: "production", ORTHEX_GATE_FAKE_BALANCE: "30000" } as NodeJS.ProcessEnv);
    expect(s.fakeBalance).toBeUndefined();
    expect(s.production).toBe(true);
  });

  it("treats a malformed token address as unset", () => {
    expect(readSettings({ ORTHEX_TOKEN_ADDRESS: "0x123" } as NodeJS.ProcessEnv).tokenAddress).toBeUndefined();
    expect(readSettings({ ORTHEX_TOKEN_ADDRESS: A } as NodeJS.ProcessEnv).tokenAddress).toBe(A);
  });

  it("trims, lowercases and filters the allowlist", () => {
    const upper = "0x" + A.slice(2).toUpperCase();
    const s = readSettings({ GATE_ALLOWLIST: ` ${upper} , nope,, 0x12 ` } as NodeJS.ProcessEnv);
    expect(s.allowlist).toEqual([A]);
  });

  it("turns literal backslash-n in the private key into newlines", () => {
    const s = readSettings({ ORTHEX_GATE_PRIVATE_KEY: "-----BEGIN-----\\nabc\\n-----END-----" } as NodeJS.ProcessEnv);
    expect(s.privateKeyPem).toBe("-----BEGIN-----\nabc\n-----END-----");
  });

  it("rejects non-integer min hold and fake balance forms", () => {
    for (const v of ["1e21", "1e-7", "1.5", "-5", "abc"]) {
      const s = readSettings({ ORTHEX_MIN_HOLD: v, ORTHEX_GATE_FAKE_BALANCE: v } as NodeJS.ProcessEnv);
      expect(s.minHold).toBe(25000);
      expect(s.fakeBalance).toBeUndefined();
    }
  });

  it("falls back on an invalid chain id outside production and throws in production", () => {
    expect(readSettings({ ORTHEX_CHAIN_ID: "abc" } as NodeJS.ProcessEnv).chainId).toBe(99901);
    expect(() => readSettings({ NODE_ENV: "production", ORTHEX_CHAIN_ID: "abc" } as NodeJS.ProcessEnv)).toThrow();
    expect(readSettings({ NODE_ENV: "production" } as NodeJS.ProcessEnv).chainId).toBe(99901);
  });

  it("reads chain, min hold, rpc and domain", () => {
    const s = readSettings({
      ORTHEX_CHAIN_ID: "1",
      ORTHEX_MIN_HOLD: "100",
      ORTHEX_RPC_URL: "http://x",
      APP_DOMAIN: "orthex.test",
    } as NodeJS.ProcessEnv);
    expect([s.chainId, s.minHold, s.rpcUrl, s.appDomain]).toEqual([1, 100, "http://x", "orthex.test"]);
  });
});

describe("dollar minimum", () => {
  it("defaults to $10 of $ORTHEX", () => {
    expect(readSettings({} as NodeJS.ProcessEnv).minHoldUsd).toBe(10);
  });
  it("reads ORTHEX_MIN_HOLD_USD, and a bare ORTHEX_MIN_HOLD switches to a token count", () => {
    expect(readSettings({ ORTHEX_MIN_HOLD_USD: "2.5" } as NodeJS.ProcessEnv).minHoldUsd).toBe(2.5);
    expect(readSettings({ ORTHEX_MIN_HOLD: "100" } as NodeJS.ProcessEnv).minHoldUsd).toBeUndefined();
    expect(readSettings({ ORTHEX_MIN_HOLD: "100", ORTHEX_MIN_HOLD_USD: "5" } as NodeJS.ProcessEnv).minHoldUsd).toBe(5);
  });
  it("ignores a fake price in production", () => {
    expect(readSettings({ ORTHEX_GATE_FAKE_PRICE: "0.01" } as NodeJS.ProcessEnv).fakePrice).toBe(0.01);
    expect(readSettings({ NODE_ENV: "production", ORTHEX_GATE_FAKE_PRICE: "0.01" } as NodeJS.ProcessEnv).fakePrice).toBeUndefined();
  });
});
