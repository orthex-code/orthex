import { createPublicClient, defineChain, http, type Hex, type PublicClient } from "viem";
import { z } from "zod";
import {
  fakeBalanceReader,
  isAllowlisted,
  passesGate,
  passesUsdGate,
  TokenNotSetError,
  viemBalanceReader,
  type BalanceReader,
} from "./balance";
import { dexPriceReader, fakePriceReader, type PriceReader } from "./price";
import { siteSettingsFromEnv, type SiteSettingsStore } from "./site-settings";
import { clientIp } from "./client-ip";
import { DeviceCodeStore } from "./codes";
import { issueToken } from "./jwt";
import { createRateLimiter } from "./ratelimit";
import { readSettings, type GateSettings } from "./settings";
import { normalizeCode, verifyLogin } from "./siwe";

/** Requests per IP per window, per endpoint. */
export type GateLimits = { start: number; nonce: number; verify: number; poll: number; windowMs: number };

export const DEFAULT_GATE_LIMITS: GateLimits = { start: 10, nonce: 30, verify: 10, poll: 60, windowMs: 60_000 };

export type GateHandlers = {
  start(req: Request): Promise<Response>;
  nonce(req: Request): Promise<Response>;
  verify(req: Request): Promise<Response>;
  poll(req: Request): Promise<Response>;
};

export type GateDeps = {
  settings: GateSettings;
  store: DeviceCodeStore;
  /** null = token not live: only allowlisted wallets pass. */
  balanceReader: BalanceReader | null;
  /** Needed when settings.minHoldUsd is set. */
  priceReader?: PriceReader | null;
  /** Used only for the ERC-1271 / ERC-6492 signature fallback. */
  client?: PublicClient | null;
  /**
   * Base URL for the login link. Default: https://<appDomain>, or in dev without appDomain the request's
   * origin. That dev fallback trusts the Host header, so a dev server must never be exposed publicly.
   */
  siteUrl?: string;
  now?: () => Date;
  limits?: Partial<GateLimits>;
  /** Env read by clientIp (TRUST_CF_IP / TRUST_PROXY_IP). Defaults to process.env. */
  ipEnv?: Record<string, string | undefined>;
};

const MAX_CODE_INPUT = 16;
/** Largest accepted JSON body. A real verify body (SIWE message ≤ 2000 + signature) is well under this. */
const MAX_BODY_BYTES = 8 * 1024;
const MAX_POLL_TOKEN_INPUT = 128;
const NOT_CONFIGURED = "Login is not configured";
const NOT_LIVE = "$ORTHEX is not live yet.";
const SIGN_IN_EXPIRED = "Sign-in expired, try again";

const verifyBody = z.object({
  code: z.string().max(MAX_CODE_INPUT),
  message: z.string().min(1).max(2000),
  signature: z
    .string()
    .max(4000)
    .regex(/^0x[0-9a-fA-F]+$/),
});

const pollBody = z.object({
  pollToken: z.string().max(MAX_POLL_TOKEN_INPUT).regex(/^[0-9a-f]{64}$/),
});

function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

const badRequest = (error = "Invalid request") => reply(400, { error });
const tooLarge = () => reply(413, { error: "Request too large" });

const TOO_LARGE = Symbol("too large");

/**
 * Reads at most MAX_BODY_BYTES of the body and parses it as JSON. Returns TOO_LARGE (without reading
 * further) when content-length or the bytes actually received exceed the cap, undefined when not JSON.
 */
async function readJsonCapped(req: Request): Promise<unknown | typeof TOO_LARGE> {
  const declared = req.headers.get("content-length");
  if (declared !== null && !(Number(declared) <= MAX_BODY_BYTES)) return TOO_LARGE;
  if (!req.body) return undefined;
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return TOO_LARGE;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    bytes.set(p, offset);
    offset += p.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

function isJson(req: Request): boolean {
  const type = req.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  return type === "application/json";
}

const unsupportedType = () => reply(415, { error: "Content-Type must be application/json" });

export type AccessDecision = { approved: true } | { approved: false; reason: string };

/** "$10" / "$2.50". */
export function formatUsd(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

/** The access rule in words, for copy: "$10 of $ORTHEX" or "25000 $ORTHEX". */
export function minHoldLabel(settings: Pick<GateSettings, "minHold" | "minHoldUsd">): string {
  return settings.minHoldUsd !== undefined ? `${formatUsd(settings.minHoldUsd)} of $ORTHEX` : `${settings.minHold} $ORTHEX`;
}

/**
 * Allowlist first, then the token balance: worth at least minHoldUsd at the DEX price when that is set, else at
 * least minHold tokens. Throws when the balance or the price cannot be read (callers answer 502).
 */
export async function decideAccess(
  wallet: `0x${string}`,
  settings: Pick<GateSettings, "allowlist" | "minHold" | "minHoldUsd">,
  balanceReader: BalanceReader | null,
  priceReader: PriceReader | null = null,
): Promise<AccessDecision> {
  if (isAllowlisted(wallet, settings.allowlist)) return { approved: true };
  if (!balanceReader) return { approved: false, reason: NOT_LIVE };
  let balance: Awaited<ReturnType<BalanceReader>>;
  try {
    balance = await balanceReader(wallet);
  } catch (err) {
    if (err instanceof TokenNotSetError) return { approved: false, reason: NOT_LIVE };
    throw err;
  }
  if (settings.minHoldUsd === undefined) {
    return passesGate(balance, settings.minHold)
      ? { approved: true }
      : { approved: false, reason: `This wallet holds less than ${settings.minHold} $ORTHEX.` };
  }
  const price = priceReader ? await priceReader() : null;
  if (price === null) throw new Error("No $ORTHEX price");
  if (passesUsdGate(balance, price, settings.minHoldUsd)) return { approved: true };
  const need = settings.minHoldUsd / price;
  const tokens = need >= 100 ? Math.ceil(need).toLocaleString("en-US") : need.toPrecision(3);
  return {
    approved: false,
    reason: `This wallet holds less than ${formatUsd(settings.minHoldUsd)} of $ORTHEX (about ${tokens} $ORTHEX at today's price).`,
  };
}

/**
 * The chain client, balance reader and price reader the gate uses. `token` returns the current contract address
 * (the /admin value, else ORTHEX_TOKEN_ADDRESS); it is read on every check.
 */
export function chainFromSettings(
  settings: GateSettings,
  token: () => `0x${string}` | undefined = () => settings.tokenAddress,
): { client: PublicClient | null; balanceReader: BalanceReader | null; priceReader: PriceReader | null } {
  const client = settings.rpcUrl
    ? (createPublicClient({
        chain: defineChain({
          id: settings.chainId,
          name: "Robinhood Chain",
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: { default: { http: [settings.rpcUrl] } },
        }),
        transport: http(settings.rpcUrl),
      }) as PublicClient)
    : null;
  let balanceReader: BalanceReader | null = null;
  if (settings.fakeBalance !== undefined) balanceReader = fakeBalanceReader(settings.fakeBalance);
  else if (client) balanceReader = viemBalanceReader(client, token);
  const priceReader = settings.fakePrice !== undefined ? fakePriceReader(settings.fakePrice) : dexPriceReader({ token });
  return { client, balanceReader, priceReader };
}

/** The contract address in force: the one set in /admin, else ORTHEX_TOKEN_ADDRESS. */
export function currentTokenAddress(settings: GateSettings, store: SiteSettingsStore = siteSettingsFromEnv()) {
  return (): `0x${string}` | undefined => store.get().contractAddress ?? settings.tokenAddress;
}

export function createGateHandlers(deps: GateDeps): GateHandlers {
  const { settings, store, balanceReader } = deps;
  const now = deps.now ?? (() => new Date());
  const limits = { ...DEFAULT_GATE_LIMITS, ...deps.limits };
  const limiters = {
    start: createRateLimiter(limits.start, limits.windowMs),
    nonce: createRateLimiter(limits.nonce, limits.windowMs),
    verify: createRateLimiter(limits.verify, limits.windowMs),
    poll: createRateLimiter(limits.poll, limits.windowMs),
  };

  const configured = Boolean(settings.privateKeyPem) && !(settings.production && !settings.appDomain);

  /** Returns a 429 response when this IP is over the limit for `name`, else null. */
  function limited(name: keyof typeof limiters, req: Request): Response | null {
    const r = limiters[name].check(clientIp(req.headers, deps.ipEnv), now().getTime());
    if (r.ok) return null;
    const seconds = Math.max(1, Math.ceil(r.retryAfterMs / 1000));
    return reply(429, { error: "Too many requests. Try again later." }, { "retry-after": String(seconds) });
  }

  /** SIWE domain: APP_DOMAIN, or the request's host in dev (trusts Host; dev servers must not be exposed). */
  const domainFor = (req: Request) => settings.appDomain ?? new URL(req.url).host;

  /** Login link base. Production without appDomain never gets here: it is "not configured" above. */
  const siteUrlFor = (req: Request) =>
    (deps.siteUrl ?? (settings.appDomain ? `https://${settings.appDomain}` : new URL(req.url).origin)).replace(
      /\/+$/,
      "",
    );

  /** Wraps a handler: config check first, and an unexpected error becomes a plain 500 (never echoes details). */
  function guarded(fn: (req: Request) => Promise<Response>) {
    return async (req: Request): Promise<Response> => {
      if (!configured) return reply(500, { error: NOT_CONFIGURED });
      try {
        return await fn(req);
      } catch (err) {
        // Name only: viem/jose messages can quote request data (signatures, messages).
        console.error(`[orthex-gate] unexpected error: ${err instanceof Error ? err.name : "unknown"}`);
        return reply(500, { error: "Something went wrong. Try again." });
      }
    };
  }

  const decide = (wallet: `0x${string}`) => decideAccess(wallet, settings, balanceReader, deps.priceReader ?? null);

  return {
    start: guarded(async (req) => {
      const tooMany = limited("start", req);
      if (tooMany) return tooMany;
      if (!isJson(req)) return unsupportedType();
      let created: ReturnType<DeviceCodeStore["create"]>;
      try {
        created = store.create();
      } catch (err) {
        if (err instanceof Error && err.message === "Device code store is full") {
          return reply(503, { error: "Login is busy. Try again in a few minutes." }, { "retry-after": "60" });
        }
        throw err;
      }
      return reply(200, { ...created, url: `${siteUrlFor(req)}/login?code=${created.code}` });
    }),

    nonce: guarded(async (req) => {
      const tooMany = limited("nonce", req);
      if (tooMany) return tooMany;
      const raw = new URL(req.url).searchParams.get("code");
      if (!raw || raw.length > MAX_CODE_INPUT) return badRequest("Invalid code");
      const code = normalizeCode(raw);
      if (!code) return badRequest("Invalid code");
      const nonce = store.issueNonce(code);
      if (!nonce) return reply(404, { error: "Unknown or expired code" });
      return reply(200, {
        nonce,
        domain: domainFor(req),
        chainId: settings.chainId,
        statement: `Log in to Orthex CLI with code ${code}`,
      });
    }),

    verify: guarded(async (req) => {
      const tooMany = limited("verify", req);
      if (tooMany) return tooMany;
      if (!isJson(req)) return unsupportedType();
      const body = await readJsonCapped(req);
      if (body === TOO_LARGE) return tooLarge();
      const parsed = verifyBody.safeParse(body);
      if (!parsed.success) return badRequest();
      const code = normalizeCode(parsed.data.code);
      if (!code) return badRequest("Invalid code");

      const nonce = store.currentNonce(code);
      if (!nonce) return reply(401, { error: SIGN_IN_EXPIRED });

      const login = await verifyLogin({
        message: parsed.data.message,
        signature: parsed.data.signature as Hex,
        expectedNonce: nonce,
        expectedDomain: domainFor(req),
        expectedChainId: settings.chainId,
        expectedCode: code,
        now: now(),
        client: deps.client ?? null,
      });
      if (!login.ok) return reply(401, { error: login.reason });
      // Only a verified signature may use up the nonce; a lost race (or a replaced nonce) ends here.
      if (!store.consumeNonce(code, nonce)) return reply(401, { error: SIGN_IN_EXPIRED });

      const wallet = login.address.toLowerCase() as `0x${string}`;
      let decision: Awaited<ReturnType<typeof decide>>;
      try {
        decision = await decide(wallet);
      } catch {
        // Code stays pending; the browser asks for a fresh nonce and the user signs again.
        return reply(502, { error: "Could not read the token balance. Try again." });
      }
      // The balance read is async: the code may have expired meanwhile, so check the store took the decision.
      if (!decision.approved) {
        if (!store.deny(code, decision.reason)) return reply(401, { error: SIGN_IN_EXPIRED });
        return reply(403, { status: "denied", reason: decision.reason });
      }
      const token = await issueToken({
        privateKeyPem: settings.privateKeyPem!,
        wallet,
        chainId: settings.chainId,
        minHold: settings.minHold,
        now: Math.floor(now().getTime() / 1000),
      });
      if (!store.approve(code, token, wallet)) return reply(401, { error: SIGN_IN_EXPIRED });
      return reply(200, { status: "approved", wallet });
    }),

    poll: guarded(async (req) => {
      const tooMany = limited("poll", req);
      if (tooMany) return tooMany;
      if (!isJson(req)) return unsupportedType();
      const body = await readJsonCapped(req);
      if (body === TOO_LARGE) return tooLarge();
      const parsed = pollBody.safeParse(body);
      if (!parsed.success) return badRequest();
      return reply(200, store.poll(parsed.data.pollToken));
    }),
  };
}

let singleton: GateHandlers | undefined;
let warnedFakeBalance = false;
let warnedSharedIp = false;

function notConfiguredHandlers(): GateHandlers {
  const h = async () => reply(500, { error: NOT_CONFIGURED });
  return { start: h, nonce: h, verify: h, poll: h };
}

/** Module singleton for the Next routes, built from process.env on first use. */
export function gateHandlersFromEnv(): GateHandlers {
  if (singleton) return singleton;
  const env = process.env;
  let settings: GateSettings;
  try {
    settings = readSettings(env);
  } catch (err) {
    console.error(`[orthex-gate] ${err instanceof Error ? err.message : "invalid settings"}`);
    singleton = notConfiguredHandlers();
    return singleton;
  }
  if (settings.production && env.ORTHEX_GATE_FAKE_BALANCE?.trim() && !warnedFakeBalance) {
    warnedFakeBalance = true;
    console.warn("[orthex-gate] ORTHEX_GATE_FAKE_BALANCE is set but refused in production; using the real balance check.");
  }
  if (settings.production && env.TRUST_CF_IP !== "true" && env.TRUST_PROXY_IP !== "true" && !warnedSharedIp) {
    warnedSharedIp = true;
    console.warn(
      "[orthex-gate] Neither TRUST_CF_IP nor TRUST_PROXY_IP is set: all clients share one rate-limit bucket.",
    );
  }

  const { client, balanceReader, priceReader } = chainFromSettings(settings, currentTokenAddress(settings));

  singleton = createGateHandlers({
    settings,
    store: new DeviceCodeStore(),
    balanceReader,
    priceReader,
    client,
  });
  return singleton;
}
