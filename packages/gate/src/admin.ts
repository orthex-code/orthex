/*
 * /admin: the owner sets the $ORTHEX contract address while the site runs.
 *
 * GET  /api/admin/nonce     -> { nonce, domain, chainId, statement }
 * POST /api/admin/login     { message, signature } -> sets the httpOnly session cookie (1 h) for an admin wallet
 * GET  /api/admin/settings  -> { wallet, settings, rule } (session)
 * PUT  /api/admin/settings  { contractAddress } -> saved settings (session; "" clears it)
 * POST /api/admin/logout
 *
 * Admin wallets: ORTHEX_ADMIN_WALLETS (comma-separated), default the owner's wallet below. Only a SIWE signature from
 * one of them opens a session. Writes also need a JSON body and, when sent, an Origin equal to the site.
 */
import crypto from "node:crypto";
import { importPKCS8, importSPKI, jwtVerify, SignJWT } from "jose";
import { isAddress, type Hex, type PublicClient } from "viem";
import { clientIp } from "./client-ip";
import { chainFromSettings, minHoldLabel } from "./handlers";
import { createRateLimiter } from "./ratelimit";
import { publicKeyFromPrivate } from "./sandbox";
import { readSettings, type GateSettings } from "./settings";
import { InvalidAddressError, InvalidXUrlError, normalizeXUrl, siteSettingsFromEnv, type SiteSettingsStore } from "./site-settings";
import { verifyLogin } from "./siwe";

/** The owner's wallet (given by the owner on 2026-11-21). Override with ORTHEX_ADMIN_WALLETS. */
export const DEFAULT_ADMIN_WALLETS = ["0xda3f19ac807868dd960e04e584fdac94d46eabb6"];
export const ADMIN_STATEMENT = "Sign in to the Orthex admin";
export const ADMIN_COOKIE = "orthex_admin";
const ADMIN_AUDIENCE = "orthex-admin";
const SESSION_SECONDS = 3600;
const NONCE_TTL_MS = 10 * 60_000;

export type AdminDeps = {
  settings: GateSettings;
  store: SiteSettingsStore;
  admins: string[];
  client?: PublicClient | null;
  now?: () => Date;
  ipEnv?: Record<string, string | undefined>;
};

export type AdminHandlers = {
  nonce(req: Request): Promise<Response>;
  login(req: Request): Promise<Response>;
  getSettings(req: Request): Promise<Response>;
  putSettings(req: Request): Promise<Response>;
  logout(req: Request): Promise<Response>;
};

function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  const h = new Headers(headers);
  h.set("content-type", "application/json; charset=utf-8");
  h.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: h });
}

export function parseAdminWallets(raw: string | undefined): string[] {
  const list = (raw ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => isAddress(s, { strict: false }));
  return list.length ? list : DEFAULT_ADMIN_WALLETS;
}

function cookieValue(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

export function createAdminHandlers(deps: AdminDeps): AdminHandlers {
  const { settings, store } = deps;
  const now = deps.now ?? (() => new Date());
  const admins = deps.admins.map((a) => a.toLowerCase());
  const nonces = new Map<string, number>();
  const limiter = createRateLimiter(20, 60_000);
  const configured = Boolean(settings.privateKeyPem) && !(settings.production && !settings.appDomain);
  const privateKey = settings.privateKeyPem ? importPKCS8(settings.privateKeyPem, "ES256") : null;
  const publicKey = settings.privateKeyPem ? importSPKI(publicKeyFromPrivate(settings.privateKeyPem), "ES256") : null;
  const domainFor = (req: Request) => settings.appDomain ?? new URL(req.url).host;
  const originFor = (req: Request) => (settings.appDomain ? `https://${settings.appDomain}` : new URL(req.url).origin);
  const secure = settings.production ? "; Secure" : "";

  async function sessionWallet(req: Request): Promise<string | null> {
    const token = cookieValue(req, ADMIN_COOKIE);
    if (!token || !publicKey) return null;
    try {
      const { payload } = await jwtVerify(token, await publicKey, {
        algorithms: ["ES256"],
        audience: ADMIN_AUDIENCE,
        currentDate: now(),
        requiredClaims: ["exp"],
      });
      const sub = typeof payload.sub === "string" ? payload.sub : "";
      // Still an admin now (the list may have changed since the cookie was issued).
      return admins.includes(sub) ? sub : null;
    } catch {
      return null;
    }
  }

  function guarded(fn: (req: Request) => Promise<Response>, write = false) {
    return async (req: Request): Promise<Response> => {
      if (!configured) return reply(500, { error: "Admin is not configured" });
      if (!limiter.check(clientIp(req.headers, deps.ipEnv), now().getTime()).ok) {
        return reply(429, { error: "Too many requests. Try again later." });
      }
      if (write) {
        const type = req.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
        if (type !== "application/json") return reply(415, { error: "Content-Type must be application/json" });
        const origin = req.headers.get("origin");
        if (origin !== null && origin !== originFor(req)) return reply(403, { error: "Wrong origin" });
      }
      try {
        return await fn(req);
      } catch (err) {
        console.error(`[orthex-admin] unexpected error: ${err instanceof Error ? err.name : "unknown"}`);
        return reply(500, { error: "Something went wrong. Try again." });
      }
    };
  }

  async function body(req: Request): Promise<Record<string, unknown> | null> {
    const text = await req.text();
    if (text.length > 8192) return null;
    try {
      const v: unknown = JSON.parse(text);
      return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  const view = (wallet: string) => ({
    wallet,
    settings: store.get(),
    rule: minHoldLabel(settings),
    chainId: settings.chainId,
    envContract: settings.tokenAddress ?? null,
  });

  return {
    nonce: guarded(async (req) => {
      const t = now().getTime();
      for (const [n, exp] of nonces) if (exp <= t) nonces.delete(n);
      if (nonces.size > 1000) return reply(503, { error: "Busy. Try again in a minute." });
      const nonce = crypto.randomBytes(16).toString("hex");
      nonces.set(nonce, t + NONCE_TTL_MS);
      return reply(200, { nonce, domain: domainFor(req), chainId: settings.chainId, statement: ADMIN_STATEMENT });
    }),

    login: guarded(async (req) => {
      const b = await body(req);
      const message = typeof b?.message === "string" && b.message.length <= 2000 ? b.message : null;
      const signature = typeof b?.signature === "string" && /^0x[0-9a-fA-F]{2,4000}$/.test(b.signature) ? b.signature : null;
      if (!message || !signature) return reply(400, { error: "Invalid request" });
      const nonce = /\nNonce: ([0-9a-f]{32})\n/.exec(message)?.[1];
      const exp = nonce ? nonces.get(nonce) : undefined;
      if (!nonce || !exp || exp <= now().getTime()) return reply(401, { error: "Sign-in expired, try again" });
      const r = await verifyLogin({
        message,
        signature: signature as Hex,
        expectedNonce: nonce,
        expectedDomain: domainFor(req),
        expectedChainId: settings.chainId,
        expectedStatement: ADMIN_STATEMENT,
        now: now(),
        client: deps.client ?? null,
      });
      if (!r.ok) return reply(401, { error: r.reason });
      nonces.delete(nonce);
      const wallet = r.address.toLowerCase();
      if (!admins.includes(wallet)) return reply(403, { error: "This wallet is not an admin." });
      const iat = Math.floor(now().getTime() / 1000);
      const jwt = await new SignJWT({})
        .setProtectedHeader({ alg: "ES256" })
        .setAudience(ADMIN_AUDIENCE)
        .setSubject(wallet)
        .setIssuedAt(iat)
        .setExpirationTime(iat + SESSION_SECONDS)
        .sign(await privateKey!);
      return reply(200, view(wallet), {
        "set-cookie": `${ADMIN_COOKIE}=${jwt}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure}`,
      });
    }, true),

    getSettings: guarded(async (req) => {
      const wallet = await sessionWallet(req);
      if (!wallet) return reply(401, { error: "Sign in first." });
      return reply(200, view(wallet));
    }),

    putSettings: guarded(async (req) => {
      const wallet = await sessionWallet(req);
      if (!wallet) return reply(401, { error: "Sign in first." });
      const b = await body(req);
      const hasCa = !!b && "contractAddress" in b;
      const hasX = !!b && "xUrl" in b;
      const ca = b?.contractAddress;
      const x = b?.xUrl;
      if (!hasCa && !hasX) return reply(400, { error: "Invalid request" });
      if (hasCa && ca !== null && typeof ca !== "string") return reply(400, { error: "Invalid request" });
      if (hasX && x !== null && (typeof x !== "string" || x.length > 200)) return reply(400, { error: "Invalid request" });
      try {
        // Check both before writing either, so a bad X link never half-saves a new address.
        if (hasX && typeof x === "string" && x.trim()) normalizeXUrl(x);
        if (hasCa) store.setContractAddress(ca as string | null, wallet, now());
        if (hasX) store.setXUrl(x as string | null, wallet, now());
      } catch (err) {
        if (err instanceof InvalidAddressError || err instanceof InvalidXUrlError) return reply(400, { error: err.message });
        throw err;
      }
      console.info(`[orthex-admin] site settings changed by ${wallet}${hasCa ? " (contract address)" : ""}${hasX ? " (X account)" : ""}`);
      return reply(200, view(wallet));
    }, true),

    logout: guarded(async () => {
      return reply(200, { ok: true }, { "set-cookie": `${ADMIN_COOKIE}=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=0${secure}` });
    }, true),
  };
}

let singleton: AdminHandlers | undefined;

/** Module singleton for the /api/admin routes, from process.env. */
export function adminHandlersFromEnv(env: NodeJS.ProcessEnv = process.env): AdminHandlers {
  if (singleton) return singleton;
  let settings: GateSettings;
  try {
    settings = readSettings(env);
  } catch {
    settings = readSettings({} as NodeJS.ProcessEnv);
    settings.privateKeyPem = undefined;
  }
  singleton = createAdminHandlers({
    settings,
    store: siteSettingsFromEnv(env),
    admins: parseAdminWallets(env.ORTHEX_ADMIN_WALLETS),
    client: chainFromSettings(settings).client,
  });
  return singleton;
}

export type PublicSiteInfo = {
  /** null while no contract address is set. */
  contractAddress: string | null;
  /** https://x.com/<handle> set in /admin, or null. */
  xUrl: string | null;
  /** "$10 of $ORTHEX". */
  minHold: string;
  chainId: number;
};

/** What the public pages show: the contract address in force and the access rule. */
export function publicSiteInfo(env: NodeJS.ProcessEnv = process.env): PublicSiteInfo {
  let settings: GateSettings;
  try {
    settings = readSettings(env);
  } catch {
    settings = readSettings({} as NodeJS.ProcessEnv);
  }
  return {
    contractAddress: siteSettingsFromEnv(env).get().contractAddress ?? settings.tokenAddress ?? null,
    xUrl: siteSettingsFromEnv(env).get().xUrl ?? null,
    minHold: minHoldLabel(settings),
    chainId: settings.chainId,
  };
}
