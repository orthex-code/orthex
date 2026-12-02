import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportPKCS8, generateKeyPair } from "jose";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_COOKIE, ADMIN_STATEMENT, createAdminHandlers, DEFAULT_ADMIN_WALLETS, parseAdminWallets } from "../src/admin";
import type { GateSettings } from "../src/settings";
import { fileSiteSettingsStore } from "../src/site-settings";

const admin = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());
const CA = "0x" + "e".repeat(40);
let dir: string;
let settings: GateSettings;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-admin-"));
  settings = {
    chainId: 99901,
    minHold: 25000,
    minHoldUsd: 10,
    allowlist: [],
    production: false,
    privateKeyPem: await exportPKCS8((await generateKeyPair("ES256", { extractable: true })).privateKey),
  };
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const BASE = "http://localhost:3400";
const setup = () => createAdminHandlers({ settings, store: fileSiteSettingsStore(dir), admins: [admin.address.toLowerCase()] });
const json = (method: string, url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(BASE + url, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

async function signIn(h: ReturnType<typeof setup>, account = admin) {
  const n = (await (await h.nonce(new Request(BASE + "/api/admin/nonce"))).json()) as {
    nonce: string;
    domain: string;
    chainId: number;
    statement: string;
  };
  expect(n.statement).toBe(ADMIN_STATEMENT);
  const message = createSiweMessage({
    domain: n.domain,
    address: account.address,
    statement: n.statement,
    uri: BASE,
    version: "1",
    chainId: n.chainId,
    nonce: n.nonce,
    issuedAt: new Date(),
  });
  const signature = await account.signMessage({ message });
  return h.login(json("POST", "/api/admin/login", { message, signature }));
}

const cookieOf = (res: Response) => res.headers.get("set-cookie")!.split(";")[0];

describe("admin", () => {
  it("defaults to the owner's wallet", () => {
    expect(parseAdminWallets(undefined)).toEqual(DEFAULT_ADMIN_WALLETS);
    expect(parseAdminWallets("nope")).toEqual(DEFAULT_ADMIN_WALLETS);
    expect(parseAdminWallets(` ${CA.toUpperCase().replace("0X", "0x")} `)).toEqual([CA]);
  });

  it("refuses a wallet that is not an admin", async () => {
    const res = await signIn(setup(), stranger);
    expect(res.status).toBe(403);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("signs the admin in, then reads and saves the contract address", async () => {
    const h = setup();
    const res = await signIn(h);
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(new RegExp(`^${ADMIN_COOKIE}=.+; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=3600$`));
    const cookie = cookieOf(res);

    expect((await h.getSettings(new Request(BASE + "/api/admin/settings"))).status).toBe(401);
    const view = await (await h.getSettings(new Request(BASE + "/api/admin/settings", { headers: { cookie } }))).json();
    expect(view).toMatchObject({ wallet: admin.address.toLowerCase(), rule: "$10 of $ORTHEX", settings: {} });

    expect((await h.putSettings(json("PUT", "/api/admin/settings", { contractAddress: "0x12" }, { cookie }))).status).toBe(400);
    expect((await h.putSettings(json("PUT", "/api/admin/settings", { contractAddress: CA }, { cookie, origin: "https://evil.example" }))).status).toBe(403);
    const saved = await h.putSettings(json("PUT", "/api/admin/settings", { contractAddress: CA }, { cookie, origin: BASE }));
    expect(saved.status).toBe(200);
    expect(fileSiteSettingsStore(dir).get()).toMatchObject({ contractAddress: CA, updatedBy: admin.address.toLowerCase() });
  });

  it("saves the X account on its own, normalised, and refuses links to other sites", async () => {
    const h = setup();
    const cookie = cookieOf(await signIn(h));
    const put = (b: unknown) => h.putSettings(json("PUT", "/api/admin/settings", b, { cookie, origin: BASE }));
    expect((await put({ xUrl: "https://evil.example/orthex" })).status).toBe(400);
    expect((await put({ xUrl: "not a handle!" })).status).toBe(400);
    expect((await put({})).status).toBe(400);
    for (const input of ["@orthex", "orthex", "x.com/orthex", "https://twitter.com/orthex", "https://x.com/orthex?s=20"]) {
      expect((await put({ xUrl: input })).status).toBe(200);
      expect(fileSiteSettingsStore(dir).get().xUrl).toBe("https://x.com/orthex");
    }
    // Saving the X account leaves the contract address alone, and the other way round.
    expect((await put({ contractAddress: CA })).status).toBe(200);
    expect(fileSiteSettingsStore(dir).get()).toMatchObject({ contractAddress: CA, xUrl: "https://x.com/orthex" });
    // A bad X link in the same request saves nothing.
    expect((await put({ contractAddress: null, xUrl: "https://evil.example/x" })).status).toBe(400);
    expect(fileSiteSettingsStore(dir).get().contractAddress).toBe(CA);
    expect((await put({ xUrl: null })).status).toBe(200);
    expect(fileSiteSettingsStore(dir).get().xUrl).toBeUndefined();
  });

  it("does not reuse a nonce and needs a session to write", async () => {
    const h = setup();
    expect((await h.putSettings(json("PUT", "/api/admin/settings", { contractAddress: CA }))).status).toBe(401);
    const n = (await (await h.nonce(new Request(BASE + "/api/admin/nonce"))).json()) as { nonce: string; domain: string; chainId: number };
    const message = createSiweMessage({ domain: n.domain, address: admin.address, statement: ADMIN_STATEMENT, uri: BASE, version: "1", chainId: n.chainId, nonce: n.nonce, issuedAt: new Date() });
    const signature = await admin.signMessage({ message });
    expect((await h.login(json("POST", "/api/admin/login", { message, signature }))).status).toBe(200);
    expect((await h.login(json("POST", "/api/admin/login", { message, signature }))).status).toBe(401);
  });
});
