import { describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import { verifyLogin } from "../src/siwe";

const DOMAIN = "orthex.test";
const CHAIN = 46630;
const NONCE = "abcdef1234567890";
const CODE = "ABCD-EFGH";

const account = privateKeyToAccount(generatePrivateKey());

function build(over: Partial<Parameters<typeof createSiweMessage>[0]> = {}) {
  return createSiweMessage({
    address: account.address,
    chainId: CHAIN,
    domain: DOMAIN,
    nonce: NONCE,
    uri: `https://${DOMAIN}`,
    version: "1",
    statement: `Log in to Orthex CLI with code ${CODE}`,
    issuedAt: new Date(),
    ...over,
  });
}

async function run(message: string, over: Partial<Parameters<typeof verifyLogin>[0]> = {}, signer = account) {
  const signature = await signer.signMessage({ message });
  return verifyLogin({
    message,
    signature,
    expectedNonce: NONCE,
    expectedDomain: DOMAIN,
    expectedChainId: CHAIN,
    expectedCode: CODE,
    ...over,
  });
}

describe("verifyLogin", () => {
  it("accepts a valid login", async () => {
    const r = await run(build());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.address.toLowerCase()).toBe(account.address.toLowerCase());
      expect(r.chainId).toBe(CHAIN);
    }
  });

  it("accepts the code without a dash and in lower case", async () => {
    expect((await run(build(), { expectedCode: "abcdefgh" })).ok).toBe(true);
  });

  it("rejects the wrong domain", async () => {
    expect((await run(build({ domain: "evil.test" }))).ok).toBe(false);
  });

  it("rejects the wrong chain", async () => {
    expect(await run(build({ chainId: 1 }))).toEqual({ ok: false, reason: "Wrong chain" });
  });

  it("rejects the wrong nonce", async () => {
    expect((await run(build(), { expectedNonce: "other0000000000" })).ok).toBe(false);
  });

  it("rejects a statement without the code", async () => {
    expect((await run(build({ statement: "Log in to Orthex CLI" }))).ok).toBe(false);
  });

  it("rejects a statement with another code", async () => {
    expect((await run(build({ statement: "Log in to Orthex CLI with code WXYZ-2345" }))).ok).toBe(false);
  });

  it("rejects a message issued 11 minutes ago", async () => {
    const r = await run(build({ issuedAt: new Date(Date.now() - 11 * 60 * 1000) }));
    expect(r).toEqual({ ok: false, reason: "Sign-in message is too old" });
  });

  it("rejects a signature from another account", async () => {
    const other = privateKeyToAccount(generatePrivateKey());
    expect(await run(build(), {}, other)).toEqual({ ok: false, reason: "Invalid signature" });
  });

  it("rejects a malformed Issued At", async () => {
    const message = build().replace(/Issued At: .*/, "Issued At: not-a-date");
    expect(await run(message)).toEqual({ ok: false, reason: "Sign-in message has an invalid time" });
  });

  it("rejects a future Issued At", async () => {
    const r = await run(build({ issuedAt: new Date("2099-01-01T00:00:00Z") }));
    expect(r).toEqual({ ok: false, reason: "Sign-in message has an invalid time" });
  });

  it("requires the exact statement, not a substring", async () => {
    expect((await run(build({ statement: `Log in to Orthex CLI with code ${CODE}X` }))).ok).toBe(false);
    expect((await run(build({ statement: `Log in to Orthex CLI with code ${CODE.toLowerCase()}` }))).ok).toBe(false);
    expect((await run(build({ statement: `Please. Log in to Orthex CLI with code ${CODE}` }))).ok).toBe(false);
  });

  it("rejects an expected code outside the alphabet", async () => {
    const code = "ABCD-EF0O";
    const r = await run(build({ statement: `Log in to Orthex CLI with code ${code}` }), { expectedCode: code });
    expect(r.ok).toBe(false);
  });

  it("rejects a message over 2000 characters", async () => {
    const r = await run(build({ statement: `Log in to Orthex CLI with code ${CODE} ${"x".repeat(2000)}` }));
    expect(r).toEqual({ ok: false, reason: "Message too long" });
  });
});
