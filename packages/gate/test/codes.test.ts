import { describe, expect, it } from "vitest";
import { DeviceCodeStore } from "../src/codes";

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("DeviceCodeStore", () => {
  it("creates codes and poll tokens in the right format", () => {
    const s = new DeviceCodeStore();
    const c = s.create();
    expect(c.code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(c.pollToken).toMatch(/^[0-9a-f]{64}$/);
    expect(c.expiresIn).toBe(600);
    expect(c.interval).toBe(3);
  });

  it("issueNonce returns null for an unknown code", () => {
    expect(new DeviceCodeStore().issueNonce("ABCD-EFGH")).toBeNull();
  });

  it("nonce is single use", () => {
    const s = new DeviceCodeStore();
    const { code } = s.create();
    const n = s.issueNonce(code)!;
    expect(n).toMatch(/^[0-9a-f]{32}$/);
    expect(s.consumeNonce(code, n)).toBe(true);
    expect(s.consumeNonce(code, n)).toBe(false);
  });

  it("a replaced nonce is stale", () => {
    const s = new DeviceCodeStore();
    const { code } = s.create();
    const a = s.issueNonce(code)!;
    const b = s.issueNonce(code)!;
    expect(s.consumeNonce(code, a)).toBe(false);
    expect(s.consumeNonce(code, b)).toBe(true);
  });

  it("currentNonce returns the live nonce of a pending code and does not consume it", () => {
    const c = clock();
    const s = new DeviceCodeStore({ now: c.now });
    const { code } = s.create();
    expect(s.currentNonce(code)).toBeNull();
    const n = s.issueNonce(code)!;
    expect(s.currentNonce(code.replace("-", "").toLowerCase())).toBe(n);
    expect(s.currentNonce(code)).toBe(n);
    expect(s.consumeNonce(code, n)).toBe(true);
    expect(s.currentNonce(code)).toBeNull();
    s.issueNonce(code);
    c.advance(5 * 60_000);
    expect(s.currentNonce(code)).toBeNull();
    expect(s.currentNonce("ABCD-EFGH")).toBeNull();
    expect(s.currentNonce("not a code")).toBeNull();
  });

  it("currentNonce is null once the code is decided", () => {
    const s = new DeviceCodeStore();
    const { code } = s.create();
    s.issueNonce(code);
    s.deny(code, "no");
    expect(s.currentNonce(code)).toBeNull();
  });

  it("approve and deny report whether they took effect", () => {
    const c = clock();
    const s = new DeviceCodeStore({ now: c.now });
    const a = s.create();
    expect(s.approve(a.code, "t", "0x1")).toBe(true);
    expect(s.approve(a.code, "t2", "0x1")).toBe(false);
    expect(s.deny(a.code, "x")).toBe(false);
    const b = s.create();
    expect(s.deny(b.code, "x")).toBe(true);
    expect(s.approve(b.code, "t", "0x1")).toBe(false);
    const d = s.create();
    c.advance(600_000);
    expect(s.approve(d.code, "t", "0x1")).toBe(false);
    expect(s.deny(d.code, "x")).toBe(false);
    expect(s.approve("ABCD-EFGH", "t", "0x1")).toBe(false);
  });

  it("a nonce older than 5 minutes is rejected", () => {
    const k = clock();
    const s = new DeviceCodeStore({ now: k.now });
    const { code } = s.create();
    const n = s.issueNonce(code)!;
    k.advance(5 * 60_000 + 1);
    expect(s.consumeNonce(code, n)).toBe(false);
  });

  it("poll: pending, approved once, then expired", () => {
    const s = new DeviceCodeStore();
    const { code, pollToken } = s.create();
    expect(s.poll(pollToken)).toEqual({ status: "pending" });
    s.approve(code, "jwt.value", "0xabc");
    expect(s.poll(pollToken)).toEqual({ status: "approved", token: "jwt.value" });
    expect(s.poll(pollToken)).toEqual({ status: "expired" });
  });

  it("poll: denied carries the reason", () => {
    const s = new DeviceCodeStore();
    const { code, pollToken } = s.create();
    s.deny(code, "nope");
    expect(s.poll(pollToken)).toEqual({ status: "denied", reason: "nope" });
  });

  it("expires after 600 s", () => {
    const k = clock();
    const s = new DeviceCodeStore({ now: k.now });
    const { code, pollToken } = s.create();
    k.advance(600_000);
    expect(s.poll(pollToken)).toEqual({ status: "expired" });
    expect(s.issueNonce(code)).toBeNull();
  });

  it("the code alone never yields a token", () => {
    const s = new DeviceCodeStore();
    const { code } = s.create();
    s.approve(code, "secret.jwt", "0xabc");
    expect(s.poll(code)).toEqual({ status: "expired" });
    expect(s.poll(code.replace("-", ""))).toEqual({ status: "expired" });
  });

  it("issueNonce refuses a non-pending code", () => {
    const s = new DeviceCodeStore();
    const { code } = s.create();
    s.deny(code, "x");
    expect(s.issueNonce(code)).toBeNull();
  });

  it("sweeps expired entries on create", () => {
    const k = clock();
    const s = new DeviceCodeStore({ now: k.now });
    s.create();
    s.create();
    k.advance(600_001);
    s.create();
    expect(s.size()).toBe(1);
  });

  it("refuses create when full of live entries", () => {
    const s = new DeviceCodeStore({ maxEntries: 3 });
    s.create();
    s.create();
    s.create();
    expect(() => s.create()).toThrow(/full/i);
  });

  it("normalizeCode accepts lowercase and missing dash, rejects I/O/0/1", () => {
    const s = new DeviceCodeStore();
    expect(s.normalizeCode("abcdefgh")).toBe("ABCD-EFGH");
    expect(s.normalizeCode("ABCD-EFGH")).toBe("ABCD-EFGH");
    for (const bad of ["ABCD-EFGI", "ABCD-EFGO", "ABCD-EFG0", "ABCD-EFG1", "ABC"]) {
      expect(s.normalizeCode(bad)).toBeNull();
    }
  });

  it("accepts any form of the code in the API", () => {
    const s = new DeviceCodeStore();
    const { code, pollToken } = s.create();
    s.approve(code.replace("-", "").toLowerCase(), "t", "0x1");
    expect(s.poll(pollToken)).toEqual({ status: "approved", token: "t" });
  });
});
