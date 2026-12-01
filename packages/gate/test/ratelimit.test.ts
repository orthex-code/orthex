import { describe, expect, it } from "vitest";
import { clientIp } from "../src/client-ip";
import { createRateLimiter } from "../src/ratelimit";

describe("createRateLimiter", () => {
  it("blocks the 11th call in the window", () => {
    const rl = createRateLimiter(10, 60_000);
    for (let i = 0; i < 10; i++) expect(rl.check("a", 1000).ok).toBe(true);
    const r = rl.check("a", 2000);
    expect(r.ok).toBe(false);
    expect(r.retryAfterMs).toBeGreaterThan(0);
    expect(rl.check("b", 2000).ok).toBe(true);
  });
  it("resets after the window", () => {
    const rl = createRateLimiter(1, 1000);
    rl.check("a", 0);
    expect(rl.check("a", 500).ok).toBe(false);
    expect(rl.check("a", 1000).ok).toBe(true);
  });
});

describe("clientIp", () => {
  const h = new Headers({ "cf-connecting-ip": "1.1.1.1", "x-real-ip": "2.2.2.2" });
  it("is unknown without trust flags", () => {
    expect(clientIp(h, {})).toBe("unknown");
  });
  it("uses CF-Connecting-IP when TRUST_CF_IP=true", () => {
    expect(clientIp(h, { TRUST_CF_IP: "true" })).toBe("1.1.1.1");
  });
  it("uses X-Real-IP when TRUST_PROXY_IP=true", () => {
    expect(clientIp(h, { TRUST_PROXY_IP: "true" })).toBe("2.2.2.2");
  });
  it("falls through when the trusted header is missing", () => {
    expect(clientIp(new Headers(), { TRUST_CF_IP: "true", TRUST_PROXY_IP: "true" })).toBe("unknown");
  });
});
