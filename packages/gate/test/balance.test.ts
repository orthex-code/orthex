import { describe, expect, it } from "vitest";
import { parseUnits } from "viem";
import { fakeBalanceReader, isAllowlisted, passesGate } from "../src/balance";

describe("passesGate", () => {
  it("passes at exactly the minimum", () => {
    expect(passesGate({ raw: parseUnits("25000", 18), decimals: 18 }, 25000)).toBe(true);
  });
  it("fails one wei below", () => {
    expect(passesGate({ raw: parseUnits("25000", 18) - 1n, decimals: 18 }, 25000)).toBe(false);
  });
});

describe("fakeBalanceReader", () => {
  it("returns whole tokens with 18 decimals", async () => {
    const b = await fakeBalanceReader(10)("0x0000000000000000000000000000000000000001");
    expect(b).toEqual({ raw: 10n * 10n ** 18n, decimals: 18 });
  });
});

describe("isAllowlisted", () => {
  const addr = "0xAbCdEf0123456789aBcDeF0123456789abcdef01";
  it("is case-insensitive", () => {
    expect(isAllowlisted(addr, [addr.toLowerCase()])).toBe(true);
    expect(isAllowlisted(addr.toLowerCase(), [addr])).toBe(true);
  });
  it("rejects others and invalid addresses", () => {
    expect(isAllowlisted(addr, [])).toBe(false);
    expect(isAllowlisted("nope", ["nope"])).toBe(false);
  });
});
