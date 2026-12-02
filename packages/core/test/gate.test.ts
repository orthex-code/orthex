import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportPKCS8, exportSPKI, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { issueToken } from "@orthex/gate";
import { checkGate, verifyGateToken } from "../src/gate";

let home: string;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-gate-"));
  for (const k of ["ORTHEX_HOME", "ORTHEX_DEV_GATE", "ORTHEX_GATE_PUBLIC_KEY", "ORTHEX_GATE_TOKEN"]) saved[k] = process.env[k];
  process.env.ORTHEX_HOME = home;
  delete process.env.ORTHEX_DEV_GATE;
  delete process.env.ORTHEX_GATE_PUBLIC_KEY;
  delete process.env.ORTHEX_GATE_TOKEN;
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(home, { recursive: true, force: true });
});

const writeToken = (token: string) => fs.writeFileSync(path.join(home, "auth.json"), JSON.stringify({ token }));
const sign = (privateKey: CryptoKey, sub: string, exp: number | string, iss = "orthex-gate", aud = "orthex-cli") =>
  new SignJWT({})
    .setProtectedHeader({ alg: "ES256" })
    .setIssuer(iss)
    .setAudience(aud)
    .setSubject(sub)
    .setExpirationTime(exp)
    .sign(privateKey);
const claims = () => new SignJWT({}).setProtectedHeader({ alg: "ES256" }).setIssuer("orthex-gate").setAudience("orthex-cli");

describe("checkGate", () => {
  it("requires login when no auth file exists", async () => {
    expect(await checkGate()).toEqual({ ok: false, reason: "login_required" });
  });

  it("requires login when the auth file is unreadable or has no token", async () => {
    fs.writeFileSync(path.join(home, "auth.json"), "not json");
    expect(await checkGate()).toEqual({ ok: false, reason: "login_required" });
    fs.writeFileSync(path.join(home, "auth.json"), "{}");
    expect(await checkGate()).toEqual({ ok: false, reason: "login_required" });
  });

  it("accepts a valid token and returns the wallet from sub", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    writeToken(await sign(privateKey, "0xabc", "1h"));
    expect(await checkGate(Date.now(), await exportSPKI(publicKey))).toEqual({ ok: true, wallet: "0xabc" });
  });

  it("prefers ORTHEX_GATE_TOKEN (live demo sandbox) over auth.json", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    writeToken(await sign(privateKey, "0xfile", "1h"));
    process.env.ORTHEX_GATE_TOKEN = await sign(privateKey, "0xenv", "1h");
    expect(await checkGate(Date.now(), await exportSPKI(publicKey))).toEqual({ ok: true, wallet: "0xenv" });
  });

  it("reports an expired token", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    writeToken(await sign(privateKey, "0xabc", Math.floor(Date.now() / 1000) - 3600));
    expect(await checkGate(Date.now(), await exportSPKI(publicKey))).toEqual({ ok: false, reason: "expired" });
  });

  it("honours the injected clock", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    writeToken(await sign(privateKey, "0xabc", "1h"));
    const later = Date.now() + 2 * 3600 * 1000;
    expect(await checkGate(later, await exportSPKI(publicKey))).toEqual({ ok: false, reason: "expired" });
  });

  it("rejects a token signed by another key", async () => {
    const real = await generateKeyPair("ES256");
    const other = await generateKeyPair("ES256");
    writeToken(await sign(other.privateKey, "0xabc", "1h"));
    expect(await checkGate(Date.now(), await exportSPKI(real.publicKey))).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a token without exp", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    writeToken(await claims().setSubject("0xabc").sign(privateKey));
    expect(await checkGate(Date.now(), await exportSPKI(publicKey))).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a valid token without a sub", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    writeToken(await claims().setExpirationTime("1h").sign(privateKey));
    expect(await checkGate(Date.now(), await exportSPKI(publicKey))).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a garbage token against the bundled key", async () => {
    writeToken("garbage");
    expect(await checkGate()).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a token with the wrong issuer", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    writeToken(await sign(privateKey, "0xabc", "1h", "someone-else"));
    expect(await checkGate(Date.now(), await exportSPKI(publicKey))).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a token with the wrong audience", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    writeToken(await sign(privateKey, "0xabc", "1h", "orthex-gate", "other-app"));
    expect(await checkGate(Date.now(), await exportSPKI(publicKey))).toEqual({ ok: false, reason: "invalid" });
  });

  it("accepts a token issued by @orthex/gate issueToken", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256", { extractable: true });
    const token = await issueToken({ privateKeyPem: await exportPKCS8(privateKey), wallet: "0xAbC", chainId: 46630, minHold: 1 });
    writeToken(token);
    expect(await checkGate(Date.now(), await exportSPKI(publicKey))).toEqual({ ok: true, wallet: "0xabc" });
  });

  it("uses ORTHEX_GATE_PUBLIC_KEY from the environment when set", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256", { extractable: true });
    writeToken(await issueToken({ privateKeyPem: await exportPKCS8(privateKey), wallet: "0xabc", chainId: 1, minHold: 1 }));
    expect(await checkGate()).toEqual({ ok: false, reason: "invalid" });
    process.env.ORTHEX_GATE_PUBLIC_KEY = await exportSPKI(publicKey);
    try {
      expect(await checkGate()).toEqual({ ok: true, wallet: "0xabc" });
    } finally {
      delete process.env.ORTHEX_GATE_PUBLIC_KEY;
    }
  });

  it("returns invalid for a malformed ORTHEX_GATE_PUBLIC_KEY without throwing", async () => {
    const { privateKey } = await generateKeyPair("ES256", { extractable: true });
    writeToken(await sign(privateKey, "0xabc", "1h"));
    process.env.ORTHEX_GATE_PUBLIC_KEY = "garbage";
    expect(await checkGate()).toEqual({ ok: false, reason: "invalid" });
  });

  it("never throws on garbage auth.json", async () => {
    for (const content of ['{"token": 42}', "not json", "", "null", "[]", '{"token": ""}']) {
      fs.writeFileSync(path.join(home, "auth.json"), content);
      const r = await checkGate();
      expect(r.ok).toBe(false);
      expect(["login_required", "invalid"]).toContain((r as { reason: string }).reason);
    }
  });

  it("bypasses with ORTHEX_DEV_GATE=1", async () => {
    process.env.ORTHEX_DEV_GATE = "1";
    expect(await checkGate()).toEqual({ ok: true, wallet: "DEV", dev: true });
  });
});

describe("verifyGateToken", () => {
  it("accepts a token from the active key (env override) and rejects another key, expiry and a wrong audience", async () => {
    const good = await generateKeyPair("ES256", { extractable: true });
    const other = await generateKeyPair("ES256");
    process.env.ORTHEX_GATE_PUBLIC_KEY = (await exportSPKI(good.publicKey)).replace(/\n/g, "\n");
    const sub = "0x1234567890abcdef1234567890abcdef1234abcd";
    const now = Date.now();
    expect(await verifyGateToken(await sign(good.privateKey, sub, "1h"))).toEqual({ ok: true, wallet: sub });
    expect(await verifyGateToken(await sign(other.privateKey, sub, "1h"))).toEqual({ ok: false, reason: "invalid" });
    expect(await verifyGateToken(await sign(good.privateKey, sub, Math.floor(now / 1000) - 10))).toEqual({ ok: false, reason: "expired" });
    expect(await verifyGateToken(await sign(good.privateKey, sub, "1h", "orthex-gate", "x"))).toEqual({ ok: false, reason: "invalid" });
    // An explicit key wins over the environment.
    const otherPem = await exportSPKI((await generateKeyPair("ES256", { extractable: true })).publicKey);
    expect(await verifyGateToken(await sign(good.privateKey, sub, "1h"), now, otherPem)).toEqual({ ok: false, reason: "invalid" });
  });
});
