import { exportPKCS8, exportSPKI, generateKeyPair, importSPKI, jwtVerify } from "jose";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fakeBalanceReader, type BalanceReader } from "../src/balance";
import { DeviceCodeStore } from "../src/codes";
import { createGateHandlers } from "../src/handlers";
import type { GateSettings } from "../src/settings";

const DOMAIN = "orthex.test";
const SITE = `https://${DOMAIN}`;
const CHAIN = 99801;
const IP_ENV = { TRUST_PROXY_IP: "true" };

let privateKeyPem = "";
let publicKeyPem = "";

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
  privateKeyPem = await exportPKCS8(privateKey);
  publicKeyPem = await exportSPKI(publicKey);
});

function settings(over: Partial<GateSettings> = {}): GateSettings {
  return {
    chainId: CHAIN,
    minHold: 25000,
    allowlist: [],
    appDomain: DOMAIN,
    privateKeyPem,
    production: false,
    ...over,
  };
}

function setup(o: { settings?: Partial<GateSettings>; balanceReader?: BalanceReader | null; siteUrl?: string } = {}) {
  const store = new DeviceCodeStore();
  const h = createGateHandlers({
    settings: settings(o.settings),
    store,
    balanceReader: o.balanceReader === undefined ? fakeBalanceReader(30000) : o.balanceReader,
    siteUrl: "siteUrl" in o ? o.siteUrl : SITE,
    ipEnv: IP_ENV,
  });
  return { h, store };
}

function req(
  path: string,
  init: { method?: string; body?: unknown; ip?: string; headers?: Record<string, string> } = {},
) {
  const method = init.method ?? (init.body !== undefined ? "POST" : "GET");
  const headers: Record<string, string> = { "x-real-ip": init.ip ?? "203.0.113.7" };
  if (method === "POST") headers["content-type"] = "application/json";
  Object.assign(headers, init.headers);
  return new Request(`${SITE}${path}`, {
    method,
    headers,
    body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body),
  });
}

/** A request whose body is a stream of `chunks` x 1 KB, counting how many chunks were pulled. */
function streamReq(path: string, chunks: number, headers: Record<string, string> = {}) {
  const pulled = { n: 0 };
  const chunk = new TextEncoder().encode("x".repeat(1024));
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled.n >= chunks) return controller.close();
      pulled.n += 1;
      controller.enqueue(chunk);
    },
  });
  const r = new Request(`${SITE}${path}`, {
    method: "POST",
    headers: { "x-real-ip": "203.0.113.7", "content-type": "application/json", ...headers },
    body,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
  return { r, pulled };
}

async function json(res: Response) {
  return (await res.json()) as Record<string, unknown>;
}

type H = ReturnType<typeof createGateHandlers>;

async function start(h: H) {
  const res = await h.start(req("/api/device/start", { method: "POST" }));
  expect(res.status).toBe(200);
  return (await res.json()) as { code: string; pollToken: string; url: string; expiresIn: number; interval: number };
}

async function getNonce(h: H, code: string) {
  const res = await h.nonce(req(`/api/device/nonce?code=${encodeURIComponent(code)}`));
  expect(res.status).toBe(200);
  return (await res.json()) as { nonce: string; domain: string; chainId: number; statement: string };
}

async function signFor(
  account: PrivateKeyAccount,
  n: { nonce: string; domain: string; chainId: number; statement: string },
  over: Partial<Parameters<typeof createSiweMessage>[0]> = {},
) {
  const message = createSiweMessage({
    address: account.address,
    chainId: n.chainId,
    domain: n.domain,
    nonce: n.nonce,
    uri: `https://${n.domain}`,
    version: "1",
    statement: n.statement,
    issuedAt: new Date(),
    ...over,
  });
  const signature = await account.signMessage({ message });
  return { message, signature };
}

async function verify(h: H, code: string, signed: { message: string; signature: string }) {
  return h.verify(req("/api/device/verify", { body: { code, ...signed } }));
}

async function poll(h: H, pollToken: string) {
  return h.poll(req("/api/device/poll", { body: { pollToken } }));
}

describe("gate handlers", () => {
  it("full happy path: start, nonce, sign, verify, poll yields a verifiable token", async () => {
    const { h } = setup();
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    expect(s.code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(s.pollToken).toMatch(/^[0-9a-f]{64}$/);
    expect(s.url).toBe(`${SITE}/login?code=${s.code}`);
    expect(s.expiresIn).toBe(600);
    expect(s.interval).toBe(3);

    const pending = await poll(h, s.pollToken);
    expect(await json(pending)).toEqual({ status: "pending" });

    const n = await getNonce(h, s.code);
    expect(n.domain).toBe(DOMAIN);
    expect(n.chainId).toBe(CHAIN);
    expect(n.statement).toBe(`Log in to Orthex CLI with code ${s.code}`);

    const res = await verify(h, s.code, await signFor(account, n));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await json(res)).toEqual({ status: "approved", wallet: account.address.toLowerCase() });

    const p = await poll(h, s.pollToken);
    expect(p.status).toBe(200);
    const body = (await p.json()) as { status: string; token: string };
    expect(body.status).toBe("approved");
    const { payload } = await jwtVerify(body.token, await importSPKI(publicKeyPem, "ES256"), {
      issuer: "orthex-gate",
      audience: "orthex-cli",
    });
    expect(payload.sub).toBe(account.address.toLowerCase());
    expect(payload.chain).toBe(CHAIN);
    expect(payload.min).toBe(25000);

    // returned once, then gone
    expect(await json(await poll(h, s.pollToken))).toEqual({ status: "expired" });
  });

  it("every response is JSON with cache-control no-store", async () => {
    const { h } = setup();
    for (const res of [
      await h.start(req("/api/device/start", { method: "POST" })),
      await h.nonce(req("/api/device/nonce?code=ABCD-EFGH")),
      await h.verify(req("/api/device/verify", { body: "not json" })),
      await h.poll(req("/api/device/poll", { body: {} })),
    ]) {
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("content-type")).toMatch(/application\/json/);
    }
  });

  it("accepts the code without a dash and in lower case", async () => {
    const { h } = setup();
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    const loose = s.code.replace("-", "").toLowerCase();
    const n = await getNonce(h, loose);
    expect(n.statement).toBe(`Log in to Orthex CLI with code ${s.code}`);
    expect((await verify(h, loose, await signFor(account, n))).status).toBe(200);
  });

  it("balance below the minimum is denied, and poll shows the exact reason", async () => {
    const { h } = setup({ balanceReader: fakeBalanceReader(10) });
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    const res = await verify(h, s.code, await signFor(account, await getNonce(h, s.code)));
    expect(res.status).toBe(403);
    const reason = "This wallet holds less than 25000 $ORTHEX.";
    expect(await json(res)).toEqual({ status: "denied", reason });
    expect(await json(await poll(h, s.pollToken))).toEqual({ status: "denied", reason });
  });

  it("an allowlisted wallet passes with no balance reader", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const { h } = setup({ balanceReader: null, settings: { allowlist: [account.address.toLowerCase()] } });
    const s = await start(h);
    const res = await verify(h, s.code, await signFor(account, await getNonce(h, s.code)));
    expect(res.status).toBe(200);
    expect((await json(res)).status).toBe("approved");
    expect((await json(await poll(h, s.pollToken))).status).toBe("approved");
  });

  it("an allowlisted wallet passes even when the balance is too low", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const reader = vi.fn(fakeBalanceReader(0));
    const { h } = setup({ balanceReader: reader, settings: { allowlist: [account.address] } });
    const s = await start(h);
    expect((await verify(h, s.code, await signFor(account, await getNonce(h, s.code)))).status).toBe(200);
    expect(reader).not.toHaveBeenCalled();
  });

  it("a wallet not on the allowlist is denied when the token is not live", async () => {
    const { h } = setup({ balanceReader: null, settings: { allowlist: ["0x0000000000000000000000000000000000000001"] } });
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    const res = await verify(h, s.code, await signFor(account, await getNonce(h, s.code)));
    expect(res.status).toBe(403);
    expect(await json(res)).toEqual({ status: "denied", reason: "$ORTHEX is not live yet." });
    expect(await json(await poll(h, s.pollToken))).toEqual({ status: "denied", reason: "$ORTHEX is not live yet." });
  });

  it("a balance read error returns 502 and leaves the code pending for a retry", async () => {
    let fail = true;
    const reader: BalanceReader = async (address) => {
      if (fail) throw new Error("rpc down");
      return fakeBalanceReader(30000)(address);
    };
    const { h } = setup({ balanceReader: reader });
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    const res = await verify(h, s.code, await signFor(account, await getNonce(h, s.code)));
    expect(res.status).toBe(502);
    expect(await json(res)).toEqual({ error: "Could not read the token balance. Try again." });
    expect(await json(await poll(h, s.pollToken))).toEqual({ status: "pending" });

    fail = false;
    const again = await verify(h, s.code, await signFor(account, await getNonce(h, s.code)));
    expect(again.status).toBe(200);
    expect((await json(await poll(h, s.pollToken))).status).toBe("approved");
  });

  it("a SIWE failure returns 401 and the code stays pending", async () => {
    const { h } = setup();
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    const n = await getNonce(h, s.code);
    const signed = await signFor(account, n);
    const other = privateKeyToAccount(generatePrivateKey());
    const forged = { message: signed.message, signature: await other.signMessage({ message: signed.message }) };
    const res = await verify(h, s.code, forged);
    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ error: "Invalid signature" });
    expect(await json(await poll(h, s.pollToken))).toEqual({ status: "pending" });
    // the nonce was not burned by the failure: the real signature still works
    expect((await verify(h, s.code, signed)).status).toBe(200);
  });

  it("nonce reuse is rejected with 401", async () => {
    const { h } = setup({ balanceReader: async () => Promise.reject(new Error("rpc down")) });
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    const signed = await signFor(account, await getNonce(h, s.code));
    expect((await verify(h, s.code, signed)).status).toBe(502); // signature verified, nonce consumed
    const res = await verify(h, s.code, signed);
    expect(res.status).toBe(401);
  });

  it("a signature for code A submitted to code B is rejected with 401", async () => {
    const { h } = setup();
    const account = privateKeyToAccount(generatePrivateKey());
    const a = await start(h);
    const b = await start(h);
    const signedA = await signFor(account, await getNonce(h, a.code));
    await getNonce(h, b.code);
    const res = await verify(h, b.code, signedA);
    expect(res.status).toBe(401);
    expect(await json(await poll(h, b.pollToken))).toEqual({ status: "pending" });
    expect(await json(await poll(h, a.pollToken))).toEqual({ status: "pending" });
  });

  it("a wrong domain is rejected with 401", async () => {
    const { h } = setup();
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    const n = await getNonce(h, s.code);
    const res = await verify(h, s.code, await signFor(account, { ...n, domain: "evil.test" }));
    expect(res.status).toBe(401);
  });

  it("verify for a code with no live nonce returns 401 Sign-in expired", async () => {
    const { h } = setup();
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    const signed = await signFor(account, { nonce: "abcdef1234567890", domain: DOMAIN, chainId: CHAIN, statement: `Log in to Orthex CLI with code ${s.code}` });
    const res = await verify(h, s.code, signed);
    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ error: "Sign-in expired, try again" });
  });

  it("a signature over code A's statement with code B's nonce fails the code binding", async () => {
    const { h } = setup();
    const account = privateKeyToAccount(generatePrivateKey());
    const a = await start(h);
    const b = await start(h);
    const nb = await getNonce(h, b.code);
    const signed = await signFor(account, { ...nb, statement: `Log in to Orthex CLI with code ${a.code}` });
    const res = await verify(h, b.code, signed);
    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ error: "Sign-in code does not match" });
    expect(await json(await poll(h, b.pollToken))).toEqual({ status: "pending" });
  });

  it("a code that expires during the balance read is not approved: 401 Sign-in expired", async () => {
    let t = Date.now();
    const store = new DeviceCodeStore({ now: () => t });
    const reader: BalanceReader = async (address) => {
      t += 601_000;
      return fakeBalanceReader(30000)(address);
    };
    const h = createGateHandlers({ settings: settings(), store, balanceReader: reader, siteUrl: SITE, ipEnv: IP_ENV });
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    const res = await verify(h, s.code, await signFor(account, await getNonce(h, s.code)));
    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ error: "Sign-in expired, try again" });
    expect(await json(await poll(h, s.pollToken))).toEqual({ status: "expired" });
  });

  it("a code that expires during the balance read is not denied either: 401 Sign-in expired", async () => {
    let t = Date.now();
    const store = new DeviceCodeStore({ now: () => t });
    const reader: BalanceReader = async (address) => {
      t += 601_000;
      return fakeBalanceReader(1)(address);
    };
    const h = createGateHandlers({ settings: settings(), store, balanceReader: reader, siteUrl: SITE, ipEnv: IP_ENV });
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    const res = await verify(h, s.code, await signFor(account, await getNonce(h, s.code)));
    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ error: "Sign-in expired, try again" });
  });

  it("a 1 MB body with a content-length is 413 without reading the body", async () => {
    const { h } = setup();
    for (const path of ["/api/device/verify", "/api/device/poll"]) {
      const { r, pulled } = streamReq(path, 1024, { "content-length": String(1024 * 1024) });
      const res = await (path.endsWith("verify") ? h.verify(r) : h.poll(r));
      expect(res.status).toBe(413);
      expect(await json(res)).toEqual({ error: "Request too large" });
      expect(pulled.n).toBeLessThanOrEqual(1);
    }
  });

  it("a chunked body without content-length is cut off past 8 KB with 413", async () => {
    const { h } = setup();
    for (const path of ["/api/device/verify", "/api/device/poll"]) {
      const { r, pulled } = streamReq(path, 1024);
      expect(r.headers.get("content-length")).toBeNull();
      const res = await (path.endsWith("verify") ? h.verify(r) : h.poll(r));
      expect(res.status).toBe(413);
      expect(await json(res)).toEqual({ error: "Request too large" });
      expect(pulled.n).toBeLessThan(20);
    }
  });

  it("POST endpoints require a JSON content type (415)", async () => {
    const { h } = setup();
    const text = { "content-type": "text/plain" };
    const res = [
      await h.start(req("/api/device/start", { method: "POST", headers: text })),
      await h.verify(req("/api/device/verify", { body: { code: "ABCD-EFGH", message: "x", signature: "0x00" }, headers: text })),
      await h.poll(req("/api/device/poll", { body: { pollToken: "a".repeat(64) }, headers: text })),
    ];
    for (const r of res) {
      expect(r.status).toBe(415);
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
    const ok = await h.poll(
      req("/api/device/poll", {
        body: { pollToken: "a".repeat(64) },
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
    );
    expect(ok.status).toBe(200);
  });

  it("invalid requests count against the rate limit", async () => {
    const { h } = setup();
    for (let i = 0; i < 10; i++) {
      expect((await h.verify(req("/api/device/verify", { body: "not json" }))).status).toBe(400);
    }
    const res = await h.verify(req("/api/device/verify", { body: "not json" }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    for (let i = 0; i < 60; i++) await h.poll(req("/api/device/poll", { body: {} }));
    expect((await h.poll(req("/api/device/poll", { body: {} }))).status).toBe(429);
  });

  it("in production with appDomain and no siteUrl, the login link uses https://appDomain", async () => {
    const h = createGateHandlers({
      settings: settings({ production: true, appDomain: "orthex.example" }),
      store: new DeviceCodeStore(),
      balanceReader: null,
      ipEnv: IP_ENV,
    });
    const s = await start(h);
    expect(s.url).toBe(`https://orthex.example/login?code=${s.code}`);
  });

  it("nonce: unknown code is 404, a malformed or oversized code is 400", async () => {
    const { h } = setup();
    const unknown = await h.nonce(req("/api/device/nonce?code=ABCD-EFGH"));
    expect(unknown.status).toBe(404);
    expect(await json(unknown)).toEqual({ error: "Unknown or expired code" });
    expect((await h.nonce(req("/api/device/nonce"))).status).toBe(400);
    expect((await h.nonce(req("/api/device/nonce?code=0000-0000"))).status).toBe(400);
    expect((await h.nonce(req(`/api/device/nonce?code=${"A".repeat(5000)}`))).status).toBe(400);
  });

  it("verify: bad input is 400", async () => {
    const { h } = setup();
    const s = await start(h);
    const good = { code: s.code, message: "x", signature: "0xabcd" };
    for (const body of [
      "not json",
      {},
      { ...good, code: "A".repeat(17) },
      { ...good, code: "0000-0000" },
      { ...good, message: "x".repeat(2001) },
      { ...good, signature: "abcd" },
      { ...good, signature: `0x${"a".repeat(4000)}` },
      { ...good, signature: "0xzz" },
    ]) {
      const res = await h.verify(req("/api/device/verify", { body }));
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
  });

  it("poll: bad input is 400, an unknown token is expired", async () => {
    const { h } = setup();
    expect((await h.poll(req("/api/device/poll", { body: {} }))).status).toBe(400);
    expect((await h.poll(req("/api/device/poll", { body: { pollToken: "x".repeat(5000) } }))).status).toBe(400);
    const res = await poll(h, "a".repeat(64));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ status: "expired" });
  });

  it("11 starts from one IP within a minute are rate limited with Retry-After", async () => {
    const { h } = setup();
    for (let i = 0; i < 10; i++) {
      expect((await h.start(req("/api/device/start", { method: "POST", ip: "198.51.100.1" }))).status).toBe(200);
    }
    const res = await h.start(req("/api/device/start", { method: "POST", ip: "198.51.100.1" }));
    expect(res.status).toBe(429);
    const ra = Number(res.headers.get("retry-after"));
    expect(ra).toBeGreaterThanOrEqual(1);
    expect(ra).toBeLessThanOrEqual(60);
    // another IP is unaffected
    expect((await h.start(req("/api/device/start", { method: "POST", ip: "198.51.100.2" }))).status).toBe(200);
  });

  it("a full code store maps to 503 with Retry-After", async () => {
    const store = new DeviceCodeStore({ maxEntries: 1 });
    const h = createGateHandlers({ settings: settings(), store, balanceReader: null, siteUrl: SITE, ipEnv: IP_ENV });
    expect((await h.start(req("/api/device/start", { method: "POST" }))).status).toBe(200);
    const res = await h.start(req("/api/device/start", { method: "POST" }));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(await json(res)).toEqual({ error: "Login is busy. Try again in a few minutes." });
  });

  it("a missing private key is a 500 on every endpoint", async () => {
    const { h } = setup({ settings: { privateKeyPem: undefined } });
    for (const res of [
      await h.start(req("/api/device/start", { method: "POST" })),
      await h.nonce(req("/api/device/nonce?code=ABCD-EFGH")),
      await h.verify(req("/api/device/verify", { body: { code: "ABCD-EFGH", message: "x", signature: "0x00" } })),
      await h.poll(req("/api/device/poll", { body: { pollToken: "a".repeat(64) } })),
    ]) {
      expect(res.status).toBe(500);
      expect(await json(res)).toEqual({ error: "Login is not configured" });
    }
  });

  it("production with no appDomain is a 500 on every endpoint", async () => {
    const { h } = setup({ settings: { production: true, appDomain: undefined } });
    for (const res of [
      await h.start(req("/api/device/start", { method: "POST" })),
      await h.nonce(req("/api/device/nonce?code=ABCD-EFGH")),
      await h.verify(req("/api/device/verify", { body: { code: "ABCD-EFGH", message: "x", signature: "0x00" } })),
      await h.poll(req("/api/device/poll", { body: { pollToken: "a".repeat(64) } })),
    ]) {
      expect(res.status).toBe(500);
      expect(await json(res)).toEqual({ error: "Login is not configured" });
    }
  });

  it("in dev with no appDomain or siteUrl, uses the request's origin and host", async () => {
    const { h } = setup({ settings: { appDomain: undefined }, siteUrl: undefined });
    const account = privateKeyToAccount(generatePrivateKey());
    const s = await start(h);
    expect(s.url).toBe(`${SITE}/login?code=${s.code}`);
    const n = await getNonce(h, s.code);
    expect(n.domain).toBe(DOMAIN);
    expect((await verify(h, s.code, await signFor(account, n))).status).toBe(200);
  });

  it("start and poll bodies never contain the private key", async () => {
    const { h } = setup();
    const account = privateKeyToAccount(generatePrivateKey());
    const startRes = await h.start(req("/api/device/start", { method: "POST" }));
    const startText = await startRes.text();
    const s = JSON.parse(startText) as { code: string; pollToken: string };
    await verify(h, s.code, await signFor(account, await getNonce(h, s.code)));
    const pollText = await (await poll(h, s.pollToken)).text();
    const keyBody = privateKeyPem.split("\n").filter((l) => l && !l.startsWith("-----")).join("");
    for (const text of [startText, pollText]) {
      expect(text).not.toContain("PRIVATE KEY");
      expect(text).not.toContain(keyBody.slice(0, 40));
    }
  });
});

describe("gateHandlersFromEnv", () => {
  it("refuses a fake balance in production with a single warning that names no values", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_DOMAIN", DOMAIN);
    vi.stubEnv("ORTHEX_GATE_PRIVATE_KEY", privateKeyPem);
    vi.stubEnv("ORTHEX_GATE_FAKE_BALANCE", "999999");
    vi.stubEnv("ORTHEX_TOKEN_ADDRESS", "");
    vi.stubEnv("ORTHEX_RPC_URL", "");
    vi.stubEnv("GATE_ALLOWLIST", "");
    vi.stubEnv("TRUST_PROXY_IP", "true");
    vi.stubEnv("TRUST_CF_IP", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { gateHandlersFromEnv } = await import("../src/handlers");
      const h = gateHandlersFromEnv();
      expect(gateHandlersFromEnv()).toBe(h);
      expect(warn).toHaveBeenCalledTimes(1);
      const text = String(warn.mock.calls[0][0]);
      expect(text).toContain("ORTHEX_GATE_FAKE_BALANCE");
      expect(text).not.toContain("999999");
      expect(text).not.toContain("PRIVATE KEY");

      // the fake balance is not used: with no token, a non-allowlisted wallet is told the token is not live
      const account = privateKeyToAccount(generatePrivateKey());
      const s = await start(h);
      const res = await verify(h, s.code, await signFor(account, await getNonce(h, s.code)));
      expect(await json(res)).toEqual({ status: "denied", reason: "$ORTHEX is not live yet." });
    } finally {
      warn.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("warns once in production when no client-IP header is trusted", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_DOMAIN", DOMAIN);
    vi.stubEnv("ORTHEX_GATE_PRIVATE_KEY", privateKeyPem);
    vi.stubEnv("ORTHEX_GATE_FAKE_BALANCE", "");
    vi.stubEnv("TRUST_PROXY_IP", "");
    vi.stubEnv("TRUST_CF_IP", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { gateHandlersFromEnv } = await import("../src/handlers");
      gateHandlersFromEnv();
      gateHandlersFromEnv();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toMatch(/TRUST_CF_IP.*TRUST_PROXY_IP/);
    } finally {
      warn.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("is not configured without a private key", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ORTHEX_GATE_PRIVATE_KEY", "");
    try {
      const { gateHandlersFromEnv } = await import("../src/handlers");
      const res = await gateHandlersFromEnv().start(req("/api/device/start", { method: "POST" }));
      expect(res.status).toBe(500);
      expect(await json(res)).toEqual({ error: "Login is not configured" });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
