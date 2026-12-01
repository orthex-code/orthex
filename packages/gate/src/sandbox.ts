/*
 * Live web demo broker (docs/design/specs/2026-11-21-live-web-demo-design.md).
 *
 * POST /api/sandbox   Authorization: Bearer <gate JWT>  -> { wsUrl, expiresAt } (wsUrl carries the server token)
 * DELETE /api/sandbox Authorization: Bearer <gate JWT>  -> 204
 *
 * The broker never sees a model key: the browser sends it straight to its own sandbox over the WebSocket.
 * State is in process memory, like the gate's rate limiter: one server instance only.
 */
import crypto from "node:crypto";
import { importSPKI, jwtVerify } from "jose";
import type { BalanceReader } from "./balance";
import type { PriceReader } from "./price";
import { clientIp } from "./client-ip";
import { decideAccess } from "./handlers";
import { JWT_AUDIENCE, JWT_ISSUER } from "./jwt";
import { createRateLimiter } from "./ratelimit";
import type { GateSettings } from "./settings";

export type SandboxSpec = {
  wallet: string;
  /** The holder's gate JWT, so the core inside passes its own gate check. */
  gateToken: string;
  /** Fresh per sandbox; the browser needs it to open the WebSocket. */
  remoteToken: string;
  /** The website origin; the sandbox accepts WebSocket upgrades only from it. */
  origin: string;
  ttlMs: number;
};

export type StartedSandbox = {
  id: string;
  /** ws:// or wss:// URL of /ws, without the token. */
  wsUrl: string;
};

export interface SandboxDriver {
  readonly name: string;
  start(spec: SandboxSpec): Promise<StartedSandbox>;
  kill(id: string): Promise<void>;
}

export type SandboxLimits = {
  /** Live sandboxes in total. */
  maxLive: number;
  /** New sandboxes per wallet per 24 h. */
  perWalletDaily: number;
  /** POST/DELETE per IP per minute. */
  perIpPerMinute: number;
  ttlMs: number;
};

export const DEFAULT_SANDBOX_LIMITS: SandboxLimits = {
  maxLive: 20,
  perWalletDaily: 6,
  perIpPerMinute: 10,
  ttlMs: 15 * 60_000,
};

export type SandboxDeps = {
  settings: GateSettings;
  driver: SandboxDriver | null;
  balanceReader: BalanceReader | null;
  priceReader?: PriceReader | null;
  limits?: Partial<SandboxLimits>;
  now?: () => number;
  ipEnv?: Record<string, string | undefined>;
};

export type SandboxHandlers = {
  create(req: Request): Promise<Response>;
  end(req: Request): Promise<Response>;
  /** For tests and the status of the feature. */
  enabled: boolean;
};

type Live = { id: string; wsUrl: string; remoteToken: string; expiresAt: number };

function reply(status: number, body?: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

/** Public key (SPKI PEM) of the gate's signing key. */
export function publicKeyFromPrivate(privateKeyPem: string): string {
  return crypto.createPublicKey(privateKeyPem).export({ type: "spki", format: "pem" }).toString();
}

export function createSandboxHandlers(deps: SandboxDeps): SandboxHandlers {
  const { settings, driver, balanceReader } = deps;
  const now = deps.now ?? Date.now;
  const limits = { ...DEFAULT_SANDBOX_LIMITS, ...deps.limits };
  const live = new Map<string, Live>();
  const starting = new Set<string>();
  const daily = createRateLimiter(limits.perWalletDaily, 24 * 60 * 60_000);
  const perIp = createRateLimiter(limits.perIpPerMinute, 60_000);
  const enabled = Boolean(driver && settings.privateKeyPem) && !(settings.production && !settings.appDomain);
  const publicKey = settings.privateKeyPem ? importSPKI(publicKeyFromPrivate(settings.privateKeyPem), "ES256") : null;

  const sweep = (): void => {
    const t = now();
    for (const [wallet, s] of live) if (s.expiresAt <= t) live.delete(wallet);
  };

  async function walletOf(req: Request): Promise<string | null> {
    const m = /^Bearer ([A-Za-z0-9_.-]{20,4000})$/.exec(req.headers.get("authorization") ?? "");
    if (!m || !publicKey) return null;
    try {
      const { payload } = await jwtVerify(m[1], await publicKey, {
        algorithms: ["ES256"],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        requiredClaims: ["exp"],
        currentDate: new Date(now()),
      });
      return typeof payload.sub === "string" && /^0x[0-9a-f]{40}$/.test(payload.sub) ? payload.sub : null;
    } catch {
      return null;
    }
  }

  const originFor = (req: Request) => (settings.appDomain ? `https://${settings.appDomain}` : new URL(req.url).origin);

  function guarded(fn: (req: Request) => Promise<Response>) {
    return async (req: Request): Promise<Response> => {
      if (!enabled) return reply(404, { error: "The live demo is not available." });
      const ip = perIp.check(clientIp(req.headers, deps.ipEnv), now());
      if (!ip.ok) return reply(429, { error: "Too many requests. Try again later." }, { "retry-after": String(Math.ceil(ip.retryAfterMs / 1000)) });
      try {
        return await fn(req);
      } catch (err) {
        // Name only: driver errors can quote env values (tokens).
        console.error(`[orthex-sandbox] unexpected error: ${err instanceof Error ? err.name : "unknown"}`);
        return reply(502, { error: "Could not start your sandbox. Try again." });
      }
    };
  }

  const answer = (s: Live) =>
    reply(200, { wsUrl: `${s.wsUrl}?token=${encodeURIComponent(s.remoteToken)}`, expiresAt: new Date(s.expiresAt).toISOString() });

  return {
    enabled,

    create: guarded(async (req) => {
      const auth = req.headers.get("authorization") ?? "";
      const wallet = await walletOf(req);
      if (!wallet) return reply(401, { error: "Log in with your wallet first." });
      sweep();
      const current = live.get(wallet);
      if (current) return answer(current);
      if (starting.has(wallet)) return reply(409, { error: "Your sandbox is already starting." });
      if (live.size + starting.size >= limits.maxLive) {
        return reply(503, { error: "All live sandboxes are busy. Try again in a few minutes." }, { "retry-after": "60" });
      }
      // The balance is checked again for every new sandbox, not only at login.
      let decision;
      try {
        decision = await decideAccess(wallet as `0x${string}`, settings, balanceReader, deps.priceReader ?? null);
      } catch {
        return reply(502, { error: "Could not read the token balance. Try again." });
      }
      if (!decision.approved) return reply(403, { error: decision.reason });
      const quota = daily.check(wallet, now());
      if (!quota.ok) {
        return reply(429, { error: `You used today's ${limits.perWalletDaily} live sandboxes. Try again later.` }, {
          "retry-after": String(Math.ceil(quota.retryAfterMs / 1000)),
        });
      }
      const remoteToken = crypto.randomBytes(32).toString("hex");
      starting.add(wallet);
      try {
        const started = await driver!.start({
          wallet,
          gateToken: auth.slice("Bearer ".length),
          remoteToken,
          origin: originFor(req),
          ttlMs: limits.ttlMs,
        });
        const s: Live = { ...started, remoteToken, expiresAt: now() + limits.ttlMs };
        live.set(wallet, s);
        return answer(s);
      } finally {
        starting.delete(wallet);
      }
    }),

    end: guarded(async (req) => {
      const wallet = await walletOf(req);
      if (!wallet) return reply(401, { error: "Log in with your wallet first." });
      const s = live.get(wallet);
      live.delete(wallet);
      if (s) await driver!.kill(s.id);
      return reply(204);
    }),
  };
}
