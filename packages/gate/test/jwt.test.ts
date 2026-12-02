import { exportPKCS8, exportSPKI, generateKeyPair, importSPKI, jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import { issueToken } from "../src/jwt";

describe("issueToken", () => {
  it("issues a verifiable ES256 token with the agreed claims", async () => {
    const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
    const privateKeyPem = await exportPKCS8(privateKey);
    const pub = await importSPKI(await exportSPKI(publicKey), "ES256");
    const token = await issueToken({
      privateKeyPem,
      wallet: "0xAbCdEf0000000000000000000000000000000001",
      chainId: 99801,
      minHold: 25000,
      now: 1_800_000_000,
    });
    const { payload, protectedHeader } = await jwtVerify(token, pub, { issuer: "orthex-gate", audience: "orthex-cli" });
    expect(protectedHeader.alg).toBe("ES256");
    expect(payload.sub).toBe("0xabcdef0000000000000000000000000000000001");
    expect(payload.iat).toBe(1_800_000_000);
    expect(payload.exp! - payload.iat!).toBe(86400);
    expect(payload.chain).toBe(99801);
    expect(payload.min).toBe(25000);
  });

  it("defaults now to the current time", async () => {
    const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
    const token = await issueToken({
      privateKeyPem: await exportPKCS8(privateKey),
      wallet: "0x0000000000000000000000000000000000000002",
      chainId: 1,
      minHold: 1,
    });
    const { payload } = await jwtVerify(token, publicKey);
    expect(Math.abs(payload.iat! - Math.floor(Date.now() / 1000))).toBeLessThan(5);
  });
});
