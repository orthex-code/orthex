import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseUnits } from "viem";
import { describe, expect, it, vi } from "vitest";
import { fakeBalanceReader, passesUsdGate, TokenNotSetError } from "../src/balance";
import { decideAccess, formatUsd, minHoldLabel } from "../src/handlers";
import { dexPriceReader, fakePriceReader, priceFromDexScreener, priceFromGeckoTerminal } from "../src/price";
import { fileSiteSettingsStore } from "../src/site-settings";

const T = "0x" + "c".repeat(40);
const W = ("0x" + "1".repeat(40)) as `0x${string}`;

describe("price parsing", () => {
  it("takes the most liquid DexScreener pair where the token is the base", () => {
    const json = [
      { baseToken: { address: T.toUpperCase().replace("0X", "0x") }, priceUsd: "0.002", liquidity: { usd: 500 } },
      { baseToken: { address: T }, priceUsd: "0.0025", liquidity: { usd: 9000 } },
      { baseToken: { address: "0x" + "d".repeat(40) }, priceUsd: "5", liquidity: { usd: 1e9 } },
    ];
    expect(priceFromDexScreener(json, T)).toBe(0.0025);
    expect(priceFromDexScreener({ pairs: [] }, T)).toBeNull();
  });
  it("reads GeckoTerminal token_prices", () => {
    expect(priceFromGeckoTerminal({ data: { attributes: { token_prices: { [T]: "0.5" } } } }, T)).toBe(0.5);
    expect(priceFromGeckoTerminal({}, T)).toBeNull();
  });
  it("falls back to GeckoTerminal, caches a minute, and follows the current token", async () => {
    let t = 0;
    let token: string | undefined = T;
    const fetchFn = vi.fn(async (url: string) =>
      url.includes("dexscreener")
        ? new Response("[]")
        : new Response(JSON.stringify({ data: { attributes: { token_prices: { [token!]: "0.1" } } } })),
    );
    const read = dexPriceReader({ token: () => token, fetchFn, now: () => t });
    expect(await read()).toBe(0.1);
    expect(await read()).toBe(0.1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    t += 61_000;
    await read();
    expect(fetchFn).toHaveBeenCalledTimes(4);
    token = undefined;
    expect(await read()).toBeNull();
  });
});

describe("dollar rule", () => {
  it("compares the balance's USD value with the minimum", () => {
    expect(passesUsdGate({ raw: parseUnits("1000", 18), decimals: 18 }, 0.01, 10)).toBe(true);
    expect(passesUsdGate({ raw: parseUnits("999", 18), decimals: 18 }, 0.01, 10)).toBe(false);
  });
  it("labels the rule", () => {
    expect(formatUsd(10)).toBe("$10");
    expect(formatUsd(2.5)).toBe("$2.50");
    expect(minHoldLabel({ minHold: 25000, minHoldUsd: 10 })).toBe("$10 of $ORTHEX");
    expect(minHoldLabel({ minHold: 25000 })).toBe("25000 $ORTHEX");
  });
  it("approves $10 worth, explains a shortfall in tokens, and needs a price", async () => {
    const rule = { allowlist: [], minHold: 25000, minHoldUsd: 10 };
    expect(await decideAccess(W, rule, fakeBalanceReader(1000), fakePriceReader(0.01))).toEqual({ approved: true });
    const low = await decideAccess(W, rule, fakeBalanceReader(10), fakePriceReader(0.01));
    expect(low).toEqual({ approved: false, reason: "This wallet holds less than $10 of $ORTHEX (about 1,000 $ORTHEX at today's price)." });
    await expect(decideAccess(W, rule, fakeBalanceReader(1000), null)).rejects.toThrow(/price/);
  });
  it("treats a missing contract address as not live", async () => {
    const reader = async () => Promise.reject(new TokenNotSetError());
    expect(await decideAccess(W, { allowlist: [], minHold: 1, minHoldUsd: 10 }, reader, fakePriceReader(1))).toEqual({
      approved: false,
      reason: "$ORTHEX is not live yet.",
    });
  });
});

describe("fileSiteSettingsStore", () => {
  it("validates, persists, and is seen by a second store on the same file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-site-"));
    try {
      const a = fileSiteSettingsStore(dir);
      const b = fileSiteSettingsStore(dir);
      expect(a.get()).toEqual({});
      expect(() => a.setContractAddress("nope", W)).toThrow(/valid/);
      a.setContractAddress(T.toUpperCase().replace("0X", "0x"), W, new Date("2026-11-21T00:00:00Z"));
      expect(b.get()).toEqual({ contractAddress: T, updatedAt: "2026-11-21T00:00:00.000Z", updatedBy: W });
      a.setContractAddress(null, W);
      expect(b.get().contractAddress).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
