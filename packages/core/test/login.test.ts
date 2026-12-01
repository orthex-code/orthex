import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { siteUrl, startDeviceLogin } from "../src/login";

let home: string;
let savedHome: string | undefined;
let savedSite: string | undefined;
let savedKey: string | undefined;
/** The gate key pair this test run trusts (set as ORTHEX_GATE_PUBLIC_KEY), and a second, untrusted one. */
let gateKey: CryptoKey;
let otherKey: CryptoKey;
let TOKEN: string;

async function sign(key: CryptoKey, claims: { sub?: string; aud?: string; exp?: string | number } = {}): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256" })
    .setIssuer("orthex-gate")
    .setAudience(claims.aud ?? "orthex-cli")
    .setSubject(claims.sub ?? WALLET)
    .setIssuedAt()
    .setExpirationTime(claims.exp ?? "1h")
    .sign(key);
}

beforeAll(async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  gateKey = pair.privateKey;
  savedKey = process.env.ORTHEX_GATE_PUBLIC_KEY;
  process.env.ORTHEX_GATE_PUBLIC_KEY = await exportSPKI(pair.publicKey);
  otherKey = (await generateKeyPair("ES256")).privateKey;
  TOKEN = await sign(gateKey);
  return () => {
    if (savedKey === undefined) delete process.env.ORTHEX_GATE_PUBLIC_KEY;
    else process.env.ORTHEX_GATE_PUBLIC_KEY = savedKey;
  };
});

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-login-"));
  savedHome = process.env.ORTHEX_HOME;
  savedSite = process.env.ORTHEX_SITE_URL;
  process.env.ORTHEX_HOME = home;
  delete process.env.ORTHEX_SITE_URL;
});

afterEach(() => {
  if (savedHome === undefined) delete process.env.ORTHEX_HOME;
  else process.env.ORTHEX_HOME = savedHome;
  if (savedSite === undefined) delete process.env.ORTHEX_SITE_URL;
  else process.env.ORTHEX_SITE_URL = savedSite;
  fs.rmSync(home, { recursive: true, force: true });
});

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const WALLET = "0x1234567890abcdef1234567890abcdef1234abcd";
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const START_OK = () => json({ code: "ABCD-2345", pollToken: "pt", url: "http://evil.example/x", expiresIn: 600, interval: 2 });

interface Calls {
  polls: number;
  sleeps: number[];
}

function fake(poll: (n: number) => Response, start: () => Response = START_OK) {
  const calls: Calls = { polls: 0, sleeps: [] };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["content-type"]).toBe("application/json");
    if (url.endsWith("/api/device/start")) return start();
    if (url.endsWith("/api/device/poll")) {
      expect(JSON.parse(String(init?.body))).toEqual({ pollToken: "pt" });
      return poll(++calls.polls);
    }
    throw new Error("unexpected " + url);
  }) as typeof fetch;
  const sleep = async (ms: number) => {
    calls.sleeps.push(ms);
  };
  return { fetchFn, sleep, calls };
}

const run = (f: ReturnType<typeof fake>, extra: Partial<Parameters<typeof startDeviceLogin>[0]> = {}) =>
  startDeviceLogin({ fetch: f.fetchFn, sleep: f.sleep, site: "http://localhost:3000", onCode: () => {}, ...extra });

describe("siteUrl", () => {
  it("defaults to https://orthex.codes and strips a trailing slash", () => {
    expect(siteUrl()).toBe("https://orthex.codes");
    process.env.ORTHEX_SITE_URL = "https://example.test//";
    expect(siteUrl()).toBe("https://example.test");
  });
});

describe("startDeviceLogin", () => {
  it("approves after two pendings, writes auth.json and returns the wallet", async () => {
    const f = fake((n) => (n < 3 ? json({ status: "pending" }) : json({ status: "approved", token: TOKEN })));
    const codes: unknown[] = [];
    const r = await run(f, { onCode: (c) => codes.push(c) });
    expect(r).toEqual({ ok: true, wallet: WALLET });
    expect(codes).toEqual([{ code: "ABCD-2345", url: "http://localhost:3000/login?code=ABCD-2345", expiresIn: 600 }]);
    expect(f.calls.sleeps).toEqual([2000, 2000, 2000]);
    const file = path.join(home, "auth.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ token: TOKEN });
    expect(fs.readdirSync(home)).toEqual(["auth.json"]);
    if (process.platform !== "win32") {
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      expect(fs.statSync(home).mode & 0o777).toBe(0o700);
    }
  });

  it("returns the denial reason and writes nothing", async () => {
    const f = fake(() => json({ status: "denied", reason: "Not enough tokens." }));
    expect(await run(f)).toEqual({ ok: false, reason: "Not enough tokens." });
    expect(fs.existsSync(path.join(home, "auth.json"))).toBe(false);
  });

  it("reports expiry when the server says so", async () => {
    const f = fake(() => json({ status: "expired" }));
    expect(await run(f)).toEqual({ ok: false, reason: "The code expired. Run orthex login again." });
  });

  it("stops after expiresIn with a bounded number of polls", async () => {
    const f = fake(() => json({ status: "pending" }));
    expect(await run(f)).toEqual({ ok: false, reason: "The code expired. Run orthex login again." });
    expect(f.calls.polls).toBeLessThanOrEqual(301);
    expect(f.calls.polls).toBeGreaterThan(100);
  });

  it("gives up after 3 network errors in a row", async () => {
    const f = fake(() => {
      throw new TypeError("fetch failed");
    });
    expect(await run(f)).toEqual({ ok: false, reason: "Could not reach http://localhost:3000." });
    expect(f.calls.polls).toBe(3);
  });

  it("resets the network-error streak after a good poll, and counts 5xx as errors", async () => {
    const f = fake((n) => {
      if (n === 1 || n === 2) return new Response("boom", { status: 502 });
      if (n === 3) return json({ status: "pending" });
      if (n === 4 || n === 5) throw new TypeError("fetch failed");
      return json({ status: "approved", token: TOKEN });
    });
    expect(await run(f)).toEqual({ ok: true, wallet: WALLET });
  });

  it("waits Retry-After on a 429 (bounded to 60 s) without counting an error", async () => {
    const f = fake((n) => {
      if (n <= 4) return json({ error: "slow" }, 429, { "retry-after": n === 1 ? "7" : "999" });
      return json({ status: "approved", token: TOKEN });
    });
    expect(await run(f)).toEqual({ ok: true, wallet: WALLET });
    expect(f.calls.sleeps.slice(1, 5)).toEqual([7000, 60000, 60000, 60000]);
  });

  it("is cancelled by an abort signal", async () => {
    const ac = new AbortController();
    const f = fake(() => json({ status: "pending" }));
    expect(await run(f, { signal: ac.signal, sleep: async () => ac.abort() })).toEqual({ ok: false, reason: "Login cancelled." });
  });

  it("clamps a server interval of 0 to 1000 ms", async () => {
    const f = fake(
      (n) => (n < 2 ? json({ status: "pending" }) : json({ status: "approved", token: TOKEN })),
      () => json({ code: "ABCD-2345", pollToken: "pt", url: "u", expiresIn: 600, interval: 0 }),
    );
    await run(f);
    expect(f.calls.sleeps).toEqual([1000, 1000]);
  });

  it("reports start failures plainly", async () => {
    const limited = fake(() => json({}), () => json({ error: "x" }, 429, { "retry-after": "30" }));
    const r = await run(limited);
    expect(r).toEqual({ ok: false, reason: "Too many login attempts. Try again in 30 seconds." });
    expect(limited.calls.polls).toBe(0);
    const broken = fake(() => json({}), () => json({ error: "x" }, 500));
    expect(await run(broken)).toEqual({ ok: false, reason: "Login is not configured on http://localhost:3000." });
  });

  it("refuses a token signed with another key and leaves an existing auth.json untouched", async () => {
    const file = path.join(home, "auth.json");
    fs.writeFileSync(file, JSON.stringify({ token: "previous-good-token" }));
    const bad = await sign(otherKey);
    const f = fake(() => json({ status: "approved", token: bad }));
    expect(await run(f)).toEqual({ ok: false, reason: "The site's login token does not match this Orthex build's gate key." });
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ token: "previous-good-token" });
    expect(fs.readdirSync(home)).toEqual(["auth.json"]);
  });

  it("refuses an expired token, a wrong audience and an unsigned token without writing auth.json", async () => {
    const unsigned = `${b64({ alg: "ES256" })}.${b64({ sub: WALLET, iss: "orthex-gate", aud: "orthex-cli", exp: 9e9 })}.sig`;
    const bad = [await sign(gateKey, { exp: Math.floor(Date.now() / 1000) - 60 }), await sign(gateKey, { aud: "someone-else" }), unsigned];
    for (const token of bad) {
      const f = fake(() => json({ status: "approved", token }));
      expect(await run(f)).toEqual({ ok: false, reason: "The site's login token does not match this Orthex build's gate key." });
    }
    expect(fs.existsSync(path.join(home, "auth.json"))).toBe(false);
  });

  it("rejects a malformed token without writing auth.json", async () => {
    const f = fake(() => json({ status: "approved", token: "not-a-jwt" }));
    expect((await run(f)).ok).toBe(false);
    expect(fs.existsSync(path.join(home, "auth.json"))).toBe(false);
  });
});

describe("startDeviceLogin treats the site as untrusted", () => {
  const noAuth = () => expect(fs.existsSync(path.join(home, "auth.json"))).toBe(false);
  const tokenFor = (sub: unknown) => `${b64({ alg: "ES256" })}.${b64({ sub })}.sig`;

  it("ignores a hostile url from the site and builds its own", async () => {
    const f = fake(() => json({ status: "expired" }), () =>
      json({ code: "ABCD-2345", pollToken: "pt", url: "file:///etc/passwd", expiresIn: 600, interval: 2 }),
    );
    const urls: string[] = [];
    await run(f, { onCode: (c) => urls.push(c.url) });
    expect(urls).toEqual(["http://localhost:3000/login?code=ABCD-2345"]);
  });

  it("times out a silent server and counts it as a network error", async () => {
    const f = fake(() => json({}));
    const hang = ((_u: unknown, init?: RequestInit) =>
      new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted"))))) as unknown as typeof fetch;
    const r = await startDeviceLogin({ fetch: hang, sleep: f.sleep, site: "http://localhost:3000", onCode: () => {}, requestTimeoutMs: 20 });
    expect(r).toEqual({ ok: false, reason: "Could not reach http://localhost:3000." });
  });

  it("enforces a wall-clock deadline even when sleeping is instant", async () => {
    let t = 0;
    const f = fake(() => json({ status: "pending" }), () => json({ code: "ABCD-2345", pollToken: "pt", url: "u", expiresIn: 10, interval: 1 }));
    const r = await run(f, { now: () => (t += 20_000) });
    expect(r).toEqual({ ok: false, reason: "The code expired. Run orthex login again." });
    expect(f.calls.polls).toBeLessThanOrEqual(1);
  });

  it("clamps a huge expiresIn and interval", async () => {
    const f = fake(() => json({ status: "pending" }), () => json({ code: "ABCD-2345", pollToken: "pt", url: "u", expiresIn: 1e9, interval: 1e6 }));
    const codes: number[] = [];
    await run(f, { onCode: (c) => codes.push(c.expiresIn) });
    expect(codes).toEqual([900]);
    expect(new Set(f.calls.sleeps)).toEqual(new Set([30000]));
    expect(f.calls.polls).toBeLessThanOrEqual(31);
  });

  it("rejects non-finite timing values", async () => {
    const f = fake(() => json({}), () => json({ code: "ABCD-2345", pollToken: "pt", url: "u", expiresIn: "9", interval: null }));
    expect(await run(f)).toEqual({ ok: false, reason: "Could not reach http://localhost:3000." });
  });

  it("rejects a 1 MB body", async () => {
    const f = fake(() => new Response("x".repeat(1_000_000), { status: 200 }));
    expect(await run(f)).toEqual({ ok: false, reason: "Could not reach http://localhost:3000." });
    const g = fake(() => json({}), () => new Response("x".repeat(1_000_000), { status: 200 }));
    expect(await run(g)).toEqual({ ok: false, reason: "Could not reach http://localhost:3000." });
  });

  it("rejects a token longer than 4 KB", async () => {
    const big = `${b64({ alg: "x" })}.${b64({ sub: WALLET })}.${"a".repeat(5000)}`;
    const f = fake(() => json({ status: "approved", token: big }));
    expect(await run(f)).toEqual({ ok: false, reason: "The site sent an invalid login token." });
    noAuth();
  });

  it("strips escape sequences from the denial reason and caps its length", async () => {
    const f = fake(() => json({ status: "denied", reason: "\u001b[31mred\u001b]0;pwn\u0007" + "z".repeat(500) }));
    const r = await run(f);
    expect(r.ok).toBe(false);
    const reason = (r as { reason: string }).reason;
    expect(reason).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    expect(reason.startsWith("[31mred]0;pwn")).toBe(true);
    expect(reason.length).toBe(200);
  });

  it("rejects a bad code and a bad wallet sub", async () => {
    const badCode = fake(() => json({}), () => json({ code: "\u001b[2Jhi", pollToken: "pt", url: "u", expiresIn: 60, interval: 1 }));
    expect(await run(badCode)).toEqual({ ok: false, reason: "The site sent an invalid login code." });
    const lowI = fake(() => json({}), () => json({ code: "ABCD-2I45", pollToken: "pt", url: "u", expiresIn: 60, interval: 1 }));
    expect((await run(lowI)).ok).toBe(false);
    for (const sub of ["0x12", "\u001b[2J" + WALLET, 5, undefined]) {
      const f = fake(() => json({ status: "approved", token: tokenFor(sub) }));
      expect(await run(f)).toEqual({ ok: false, reason: "The site sent an invalid login token." });
    }
    noAuth();
  });

  it("refuses http for a non-loopback site but allows loopback and https", async () => {
    const f = fake(() => json({ status: "expired" }));
    const r = await run(f, { site: "http://example.test" });
    expect(r.ok).toBe(false);
    expect((r as { reason: string }).reason).toContain("insecure");
    expect(f.calls.polls).toBe(0);
    for (const site of ["https://example.test", "http://127.0.0.1:3000", "http://[::1]:3000", "http://localhost"]) {
      const g = fake(() => json({ status: "expired" }));
      expect(await run(g, { site })).toEqual({ ok: false, reason: "The code expired. Run orthex login again." });
    }
  });

  it("answers 'Login cancelled.' when the user aborts during a bad response or a timeout", async () => {
    const ac = new AbortController();
    const f = fake(() => {
      ac.abort();
      return new Response("not json", { status: 200 });
    });
    expect(await run(f, { signal: ac.signal })).toEqual({ ok: false, reason: "Login cancelled." });
    const ac2 = new AbortController();
    const hang = ((_u: unknown, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener("abort", () => rej(new Error("aborted")));
        setTimeout(() => ac2.abort(), 5);
      })) as unknown as typeof fetch;
    const r = await startDeviceLogin({ fetch: hang, sleep: f.sleep, site: "http://localhost:3000", onCode: () => {}, signal: ac2.signal });
    expect(r).toEqual({ ok: false, reason: "Login cancelled." });
  });

  it("reports a poll 500 as not configured", async () => {
    const f = fake(() => json({ error: "x" }, 500));
    expect(await run(f)).toEqual({ ok: false, reason: "Login is not configured on http://localhost:3000." });
  });
});
