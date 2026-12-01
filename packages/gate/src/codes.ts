import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { normalizeCode } from "./siwe";

export type CodeStatus = "pending" | "approved" | "denied" | "expired";
export type PollResult =
  | { status: "pending" }
  | { status: "approved"; token: string }
  | { status: "denied"; reason: string }
  | { status: "expired" };

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const NONCE_TTL_MS = 5 * 60_000;
const POLL_INTERVAL_S = 3;
const DEFAULT_MAX_ENTRIES = 10_000;

type Entry = {
  code: string;
  pollToken: string;
  expiresAt: number;
  status: "pending" | "approved" | "denied";
  nonce?: { value: string; expiresAt: number };
  token?: string;
  wallet?: string;
  reason?: string;
};

/**
 * In-memory device-login store. Entries are keyed by code (browser side) and indexed by pollToken (CLI side).
 * The code alone can never produce a token: only poll(pollToken) returns one, once.
 *
 * Capacity: every create() first sweeps expired entries. If the store still holds `maxEntries` live entries
 * (default 10,000), create() throws instead of evicting a live login, so a flood cannot kick out real users;
 * the per-IP rate limit on /start is what keeps that from being reachable in practice.
 */
export class DeviceCodeStore {
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly byCode = new Map<string, Entry>();
  private readonly byPoll = new Map<string, Entry>();

  constructor(o: { now?: () => number; ttlMs?: number; maxEntries?: number } = {}) {
    this.now = o.now ?? Date.now;
    this.ttlMs = o.ttlMs ?? 600_000;
    this.maxEntries = o.maxEntries ?? DEFAULT_MAX_ENTRIES;
  }

  normalizeCode(input: string): string | null {
    return normalizeCode(input);
  }

  size(): number {
    return this.byCode.size;
  }

  create(): { code: string; pollToken: string; expiresIn: number; interval: number } {
    this.sweep();
    if (this.byCode.size >= this.maxEntries) throw new Error("Device code store is full");
    let code = "";
    do {
      let c = "";
      for (let i = 0; i < 8; i++) c += ALPHABET[randomInt(ALPHABET.length)];
      code = `${c.slice(0, 4)}-${c.slice(4)}`;
    } while (this.byCode.has(code));
    const pollToken = randomBytes(32).toString("hex");
    const entry: Entry = { code, pollToken, expiresAt: this.now() + this.ttlMs, status: "pending" };
    this.byCode.set(code, entry);
    this.byPoll.set(pollToken, entry);
    return { code, pollToken, expiresIn: Math.floor(this.ttlMs / 1000), interval: POLL_INTERVAL_S };
  }

  issueNonce(code: string): string | null {
    const e = this.live(code);
    if (!e || e.status !== "pending") return null;
    const value = randomBytes(16).toString("hex");
    e.nonce = { value, expiresAt: this.now() + NONCE_TTL_MS };
    return value;
  }

  /** The live (unexpired, unused) nonce of a pending code, without consuming it; null otherwise. */
  currentNonce(code: string): string | null {
    const e = this.live(code);
    if (!e || e.status !== "pending" || !e.nonce) return null;
    return this.now() < e.nonce.expiresAt ? e.nonce.value : null;
  }

  consumeNonce(code: string, nonce: string): boolean {
    const e = this.live(code);
    const n = e?.nonce;
    if (!e || !n) return false;
    if (this.now() >= n.expiresAt) {
      e.nonce = undefined;
      return false;
    }
    const a = Buffer.from(n.value);
    const b = Buffer.from(nonce);
    const match = a.length === b.length && timingSafeEqual(a, b);
    if (match) e.nonce = undefined; // single use; a wrong guess does not burn the live nonce
    return match;
  }

  /** Marks a live pending code approved. Returns false if it expired or was already decided. */
  approve(code: string, token: string, wallet: string): boolean {
    const e = this.live(code);
    if (!e || e.status !== "pending") return false;
    e.status = "approved";
    e.token = token;
    e.wallet = wallet;
    e.nonce = undefined;
    return true;
  }

  /** Marks a live pending code denied. Returns false if it expired or was already decided. */
  deny(code: string, reason: string): boolean {
    const e = this.live(code);
    if (!e || e.status !== "pending") return false;
    e.status = "denied";
    e.reason = reason;
    e.nonce = undefined;
    return true;
  }

  poll(pollToken: string): PollResult {
    const e = this.byPoll.get(pollToken);
    if (!e) return { status: "expired" };
    if (this.now() >= e.expiresAt) {
      this.remove(e);
      return { status: "expired" };
    }
    if (e.status === "approved") {
      this.remove(e);
      return { status: "approved", token: e.token! };
    }
    if (e.status === "denied") return { status: "denied", reason: e.reason ?? "Denied" };
    return { status: "pending" };
  }

  private live(code: string): Entry | undefined {
    const norm = normalizeCode(code);
    const e = norm ? this.byCode.get(norm) : undefined;
    if (!e) return undefined;
    if (this.now() >= e.expiresAt) {
      this.remove(e);
      return undefined;
    }
    return e;
  }

  private remove(e: Entry): void {
    this.byCode.delete(e.code);
    this.byPoll.delete(e.pollToken);
  }

  private sweep(): void {
    const t = this.now();
    for (const e of [...this.byCode.values()]) if (t >= e.expiresAt) this.remove(e);
  }
}
