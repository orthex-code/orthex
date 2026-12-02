import { exportPKCS8, generateKeyPair } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { fakeBalanceReader, type BalanceReader } from "../src/balance";
import { issueToken } from "../src/jwt";
import { createSandboxHandlers, type SandboxDriver, type SandboxSpec } from "../src/sandbox";
import type { GateSettings } from "../src/settings";

const WALLET = "0x" + "a".repeat(40);
let privateKeyPem: string;
let otherKeyPem: string;

beforeAll(async () => {
  privateKeyPem = await exportPKCS8((await generateKeyPair("ES256", { extractable: true })).privateKey);
  otherKeyPem = await exportPKCS8((await generateKeyPair("ES256", { extractable: true })).privateKey);
});

const settings = (over: Partial<GateSettings> = {}): GateSettings => ({
  chainId: 46630,
  minHold: 25000,
  allowlist: [],
  privateKeyPem,
  production: false,
  ...over,
});

function fakeDriver() {
  const started: SandboxSpec[] = [];
  const killed: string[] = [];
  const driver: SandboxDriver = {
    name: "fake",
    async start(spec) {
      started.push(spec);
      return { id: `sbx-${started.length}`, wsUrl: `wss://3000-sbx-${started.length}.example/ws` };
    },
    async kill(id) {
      killed.push(id);
    },
  };
  return { driver, started, killed };
}

function setup(o: { balance?: BalanceReader | null; limits?: object; now?: () => number; s?: Partial<GateSettings> } = {}) {
  const fake = fakeDriver();
  const h = createSandboxHandlers({
    settings: settings(o.s),
    driver: fake.driver,
    balanceReader: o.balance === undefined ? fakeBalanceReader(30000) : o.balance,
    limits: o.limits,
    now: o.now,
  });
  return { h, ...fake };
}

const token = (pem = privateKeyPem, wallet = WALLET) => issueToken({ privateKeyPem: pem, wallet, chainId: 46630, minHold: 25000 });
const req = (method: string, auth?: string) =>
  new Request("http://localhost:3400/api/sandbox", { method, headers: auth ? { authorization: `Bearer ${auth}` } : {} });

describe("sandbox broker", () => {
  it("is off without a driver or a signing key", () => {
    expect(createSandboxHandlers({ settings: settings(), driver: null, balanceReader: null }).enabled).toBe(false);
    expect(createSandboxHandlers({ settings: settings({ privateKeyPem: undefined }), driver: fakeDriver().driver, balanceReader: null }).enabled).toBe(false);
  });

  it("needs a gate token signed by this gate", async () => {
    const { h, started } = setup();
    expect((await h.create(req("POST"))).status).toBe(401);
    expect((await h.create(req("POST", await token(otherKeyPem)))).status).toBe(401);
    expect(started).toEqual([]);
  });

  it("starts one sandbox per wallet with a fresh token, the JWT and the site origin", async () => {
    const { h, started } = setup();
    const jwt = await token();
    const res = await h.create(req("POST", jwt));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { wsUrl: string; expiresAt: string };
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ wallet: WALLET, gateToken: jwt, origin: "http://localhost:3400", ttlMs: 15 * 60_000 });
    expect(started[0].remoteToken).toMatch(/^[0-9a-f]{64}$/);
    expect(body.wsUrl).toBe(`wss://3000-sbx-1.example/ws?token=${started[0].remoteToken}`);
    // A reload gets the same sandbox back.
    expect(await (await h.create(req("POST", jwt))).json()).toEqual(body);
    expect(started).toHaveLength(1);
  });

  it("checks the balance again for every new sandbox", async () => {
    const low = setup({ balance: fakeBalanceReader(10) });
    const res = await low.h.create(req("POST", await token()));
    expect(res.status).toBe(403);
    expect(low.started).toEqual([]);
    const down = setup({ balance: async () => Promise.reject(new Error("rpc")) });
    expect((await down.h.create(req("POST", await token()))).status).toBe(502);
  });

  it("enforces the daily quota and the global cap", async () => {
    let t = 1_000_000;
    const { h } = setup({ limits: { perWalletDaily: 1, ttlMs: 1000 }, now: () => t });
    expect((await h.create(req("POST", await token()))).status).toBe(200);
    t += 2000; // the first one expired
    expect((await h.create(req("POST", await token()))).status).toBe(429);

    const cap = setup({ limits: { maxLive: 1 } });
    expect((await cap.h.create(req("POST", await token()))).status).toBe(200);
    expect((await cap.h.create(req("POST", await token(privateKeyPem, "0x" + "b".repeat(40))))).status).toBe(503);
  });

  it("ends the caller's sandbox", async () => {
    const { h, killed } = setup();
    const jwt = await token();
    await h.create(req("POST", jwt));
    expect((await h.end(req("DELETE", jwt))).status).toBe(204);
    expect(killed).toEqual(["sbx-1"]);
    expect((await h.end(req("DELETE", jwt))).status).toBe(204);
    expect(killed).toEqual(["sbx-1"]);
  });

  it("answers 502 without details when the driver fails", async () => {
    const h = createSandboxHandlers({
      settings: settings(),
      driver: { name: "x", start: async () => Promise.reject(new Error("token=secret")), kill: async () => {} },
      balanceReader: fakeBalanceReader(30000),
    });
    const res = await h.create(req("POST", await token()));
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("secret");
  });
});
