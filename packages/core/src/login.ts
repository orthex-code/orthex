import fs from "node:fs";
import path from "node:path";
import { verifyGateToken } from "./gate";
import { orthexHome } from "./paths";

/** Base URL of the Orthex site, without a trailing slash. */
export function siteUrl(): string {
  return (process.env.ORTHEX_SITE_URL ?? "https://orthex.codes").replace(/\/+$/, "");
}

export interface DeviceCode {
  code: string;
  url: string;
  expiresIn: number;
}

export interface DeviceLoginOptions {
  fetch?: typeof fetch;
  site?: string;
  signal?: AbortSignal;
  onCode: (c: DeviceCode) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Per-request timeout; default 15 s. */
  requestTimeoutMs?: number;
  /** Clock for the wall-clock deadline; default Date.now. */
  now?: () => number;
}

export type DeviceLoginResult = { ok: true; wallet: string } | { ok: false; reason: string };

const MIN_INTERVAL_MS = 1000;
const MAX_INTERVAL_S = 30;
const MAX_EXPIRES_S = 900;
const MAX_RETRY_AFTER_MS = 60_000;
const MAX_NETWORK_ERRORS = 3;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 8 * 1024;
const MAX_TOKEN_CHARS = 4 * 1024;
const MAX_REASON_CHARS = 200;
const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/;
const WALLET_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const EXPIRED = "The code expired. Run orthex login again.";
const CANCELLED = "Login cancelled.";
const UNEXPECTED = "The site sent an unexpected login response.";
const KEY_MISMATCH = "The site's login token does not match this Orthex build's gate key.";

const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), hi);

/** Site text is shown in a terminal: drop control characters (including ESC) and cap the length. */
function cleanText(v: string): string {
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").slice(0, MAX_REASON_CHARS);
}

/** Sleep that ends early (without throwing) when the signal aborts. */
function defaultSleep(signal?: AbortSignal): (ms: number) => Promise<void> {
  return (ms) =>
    new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      const done = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener("abort", done, { once: true });
    });
}

function retryAfterMs(headers: Headers, fallbackMs: number): number {
  const n = Number(headers.get("retry-after"));
  const ms = Number.isFinite(n) && n > 0 ? n * 1000 : fallbackMs;
  return clamp(ms, MIN_INTERVAL_MS, MAX_RETRY_AFTER_MS);
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

/** Cheap shape check before verification: the JWT `sub` must be a 0x address (it is shown in a terminal). */
function walletFromToken(token: string): string | undefined {
  if (token.length > MAX_TOKEN_CHARS) return undefined;
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as { sub?: unknown };
    const sub = str(payload.sub);
    return sub && WALLET_PATTERN.test(sub) ? sub : undefined;
  } catch {
    return undefined;
  }
}

/** Write to a temp file in the same folder, then rename: a crash never leaves a half-written token. */
function writeAuth(token: string): void {
  const dir = orthexHome();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `auth.json.${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, JSON.stringify({ token }), { mode: 0o600 });
    fs.renameSync(tmp, path.join(dir, "auth.json"));
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/** Reads at most `cap` bytes; returns undefined (and cancels the stream) when the body is larger. */
async function readCapped(res: Response, cap: number): Promise<string | undefined> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

interface Reply {
  status: number;
  headers: Headers;
  /** Parsed JSON object, or undefined when the body was too large or not a JSON object. */
  body?: Record<string, unknown>;
}

/** http is only allowed for a loopback site; everything else must be https. */
function insecureSite(site: string): boolean {
  let u: URL;
  try {
    u = new URL(site);
  } catch {
    return true;
  }
  if (u.protocol === "https:") return false;
  return !(u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));
}

/**
 * Device-flow login: ask the site for a code, let the caller show it, poll until the user signs with a wallet.
 * The site is untrusted input: bodies, timings and strings are bounded and validated. The token is verified
 * with the gate key, then stored in auth.json; it is never returned or logged.
 */
export async function startDeviceLogin(o: DeviceLoginOptions): Promise<DeviceLoginResult> {
  const f = o.fetch ?? globalThis.fetch;
  const site = (o.site ?? siteUrl()).replace(/\/+$/, "");
  const sleep = o.sleep ?? defaultSleep(o.signal);
  const now = o.now ?? Date.now;
  const timeoutMs = o.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const cancelled = (): DeviceLoginResult | undefined => (o.signal?.aborted ? { ok: false, reason: CANCELLED } : undefined);
  const unreachable: DeviceLoginResult = { ok: false, reason: `Could not reach ${site}.` };
  if (insecureSite(site)) {
    return { ok: false, reason: `Refusing to log in over an insecure address (${cleanText(site)}). Use https.` };
  }

  /** One bounded request. undefined = network error, timeout, or a failed body read. */
  const call = async (route: string, payload: unknown): Promise<Reply | undefined> => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
    try {
      const res = await f(`${site}${route}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal,
      });
      const text = await readCapped(res, MAX_BODY_BYTES);
      let body: Record<string, unknown> | undefined;
      try {
        const v: unknown = text === undefined ? undefined : JSON.parse(text);
        body = typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
      } catch {
        body = undefined;
      }
      return { status: res.status, headers: res.headers, body };
    } catch {
      return undefined;
    }
  };

  // Start: network errors and malformed replies are retried a few times.
  let begin: { code: string; pollToken: string; expiresIn: number; interval: number } | undefined;
  for (let errors = 0; !begin; ) {
    const stop = cancelled();
    if (stop) return stop;
    const res = await call("/api/device/start", {});
    const stop2 = cancelled();
    if (stop2) return stop2;
    if (res?.status === 429) {
      return { ok: false, reason: `Too many login attempts. Try again in ${Math.ceil(retryAfterMs(res.headers, 60_000) / 1000)} seconds.` };
    }
    if (res?.status === 500) return { ok: false, reason: `Login is not configured on ${site}.` };
    if (res?.status === 503) return { ok: false, reason: `Login is busy on ${site}. Try again in a minute.` };
    if (res && res.status >= 400 && res.status < 500) return { ok: false, reason: `Login could not start (HTTP ${res.status}).` };
    const v = res?.status === 200 ? res.body : undefined;
    if (v) {
      const code = str(v.code);
      const pollToken = str(v.pollToken);
      if (!code || !CODE_PATTERN.test(code)) return { ok: false, reason: "The site sent an invalid login code." };
      if (pollToken && typeof v.expiresIn === "number" && Number.isFinite(v.expiresIn) && typeof v.interval === "number" && Number.isFinite(v.interval)) {
        begin = { code, pollToken, expiresIn: clamp(v.expiresIn, 1, MAX_EXPIRES_S), interval: clamp(v.interval, 1, MAX_INTERVAL_S) };
        break;
      }
    }
    if (++errors >= MAX_NETWORK_ERRORS) return unreachable;
    await sleep(MIN_INTERVAL_MS);
  }

  // The URL is built here, never taken from the site, so only this site's login page can be opened.
  o.onCode({ code: begin.code, url: `${site}/login?code=${encodeURIComponent(begin.code)}`, expiresIn: begin.expiresIn });
  const intervalMs = begin.interval * 1000;
  const deadlineMs = begin.expiresIn * 1000;
  const startedAt = now();

  // Poll. Expired when either the time we waited or the wall clock passes the deadline.
  let slept = 0;
  let errors = 0;
  let wait = intervalMs;
  for (;;) {
    await sleep(wait);
    slept += wait;
    wait = intervalMs;
    const stop = cancelled();
    if (stop) return stop;
    if (slept > deadlineMs || now() - startedAt > deadlineMs) return { ok: false, reason: EXPIRED };

    const res = await call("/api/device/poll", { pollToken: begin.pollToken });
    const stop2 = cancelled();
    if (stop2) return stop2;
    if (res?.status === 429) {
      wait = retryAfterMs(res.headers, intervalMs);
      continue;
    }
    if (res?.status === 500) return { ok: false, reason: `Login is not configured on ${site}.` };
    if (!res || res.status >= 500 || !res.body) {
      if (++errors >= MAX_NETWORK_ERRORS) return unreachable;
      continue;
    }
    errors = 0;
    const body = res.body;
    if (res.status !== 200) return { ok: false, reason: `Login failed (HTTP ${res.status}).` };

    switch (body.status) {
      case "pending":
        continue;
      case "denied":
        return { ok: false, reason: cleanText(str(body.reason) ?? "") || "Login was denied." };
      case "expired":
        return { ok: false, reason: EXPIRED };
      case "approved": {
        const token = str(body.token);
        const wallet = token ? walletFromToken(token) : undefined;
        if (!token || !wallet) return { ok: false, reason: "The site sent an invalid login token." };
        // Verify before writing: a token this build cannot verify (site/CLI key mismatch, a wrong ORTHEX_SITE_URL)
        // must not replace a working auth.json or be reported as a login.
        const verified = await verifyGateToken(token, now());
        if (!verified.ok || verified.wallet !== wallet) return { ok: false, reason: KEY_MISMATCH };
        try {
          writeAuth(token);
        } catch {
          return { ok: false, reason: "Could not save the login. Check that the Orthex folder is writable." };
        }
        return { ok: true, wallet };
      }
      default:
        return { ok: false, reason: UNEXPECTED };
    }
  }
}
