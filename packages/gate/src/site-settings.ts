/*
 * Settings the owner changes from /admin while the site runs: the $ORTHEX contract address and the X account.
 * Kept in a small JSON file (ORTHEX_DATA_DIR, default ./.data) so they survive restarts. One server instance only,
 * like the rest of the gate's state.
 */
import fs from "node:fs";
import path from "node:path";
import { isAddress } from "viem";

export type SiteSettings = {
  /** Lowercase 0x address, or undefined while not set. */
  contractAddress?: `0x${string}`;
  /** https://x.com/<handle>, or undefined while not set (the site then shows no X link). */
  xUrl?: string;
  updatedAt?: string;
  /** Wallet of the admin who made the last change. */
  updatedBy?: string;
};

export interface SiteSettingsStore {
  get(): SiteSettings;
  setContractAddress(address: string | null, by: string, now?: Date): SiteSettings;
  setXUrl(url: string | null, by: string, now?: Date): SiteSettings;
}

export class InvalidXUrlError extends Error {
  constructor() {
    super("Use an X handle like @orthex or a link like https://x.com/orthex.");
    this.name = "InvalidXUrlError";
  }
}

/** Accepts "@name", "name", "x.com/name" or "https://x.com/name" (twitter.com too); returns https://x.com/name. */
export function normalizeXUrl(input: string): string {
  const s = input.trim();
  const m = /^(?:https?:\/\/)?(?:(?:www\.|mobile\.)?(?:x|twitter)\.com\/)?@?([A-Za-z0-9_]{1,15})\/?(?:[?#].*)?$/.exec(s);
  // A full link must be on x.com or twitter.com, not just any site whose path looks like a handle.
  if (!m || (/^https?:/i.test(s) && !/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//i.test(s))) throw new InvalidXUrlError();
  return `https://x.com/${m[1]}`;
}

export class InvalidAddressError extends Error {
  constructor() {
    super("That is not a valid contract address.");
    this.name = "InvalidAddressError";
  }
}

function parse(raw: unknown): SiteSettings {
  if (typeof raw !== "object" || raw === null) return {};
  const o = raw as Record<string, unknown>;
  const out: SiteSettings = {};
  if (typeof o.contractAddress === "string" && isAddress(o.contractAddress, { strict: false })) {
    out.contractAddress = o.contractAddress.toLowerCase() as `0x${string}`;
  }
  if (typeof o.xUrl === "string") {
    try {
      out.xUrl = normalizeXUrl(o.xUrl);
    } catch {
      /* ignore a bad value in the file */
    }
  }
  if (typeof o.updatedAt === "string") out.updatedAt = o.updatedAt;
  if (typeof o.updatedBy === "string") out.updatedBy = o.updatedBy;
  return out;
}

/**
 * A store backed by `<dir>/site-settings.json`, written atomically. Every read goes to the (tiny) file, so every
 * copy of this module (Next can load one per route) sees a change made through another at once.
 */
export function fileSiteSettingsStore(dir: string): SiteSettingsStore {
  const file = path.join(dir, "site-settings.json");
  const read = (): SiteSettings => {
    try {
      return parse(JSON.parse(fs.readFileSync(file, "utf8")));
    } catch {
      return {};
    }
  };
  const write = (next: SiteSettings, by: string, now: Date): SiteSettings => {
    next.updatedAt = now.toISOString();
    next.updatedBy = by.toLowerCase();
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, file);
    return { ...next };
  };
  return {
    get: () => ({ ...read() }),
    setContractAddress(address, by, now = new Date()) {
      if (address === null || address.trim() === "") return write({ ...read(), contractAddress: undefined }, by, now);
      const a = address.trim();
      if (!isAddress(a, { strict: false })) throw new InvalidAddressError();
      return write({ ...read(), contractAddress: a.toLowerCase() as `0x${string}` }, by, now);
    },
    setXUrl(url, by, now = new Date()) {
      const xUrl = url === null || url.trim() === "" ? undefined : normalizeXUrl(url);
      return write({ ...read(), xUrl }, by, now);
    },
  };
}

/** An in-memory store, for tests. */
export function memorySiteSettingsStore(initial: SiteSettings = {}): SiteSettingsStore {
  let s = { ...initial };
  return {
    get: () => ({ ...s }),
    setContractAddress(address, by, now = new Date()) {
      if (address && !isAddress(address.trim(), { strict: false })) throw new InvalidAddressError();
      s = {
        ...s,
        contractAddress: address?.trim() ? (address.trim().toLowerCase() as `0x${string}`) : undefined,
        updatedAt: now.toISOString(),
        updatedBy: by.toLowerCase(),
      };
      return { ...s };
    },
    setXUrl(url, by, now = new Date()) {
      const xUrl = url === null || url.trim() === "" ? undefined : normalizeXUrl(url);
      s = { ...s, xUrl, updatedAt: now.toISOString(), updatedBy: by.toLowerCase() };
      return { ...s };
    },
  };
}

let shared: SiteSettingsStore | undefined;

/** One store per process, shared by the gate, the sandbox broker, /admin and the public pages. */
export function siteSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): SiteSettingsStore {
  shared ??= fileSiteSettingsStore(env.ORTHEX_DATA_DIR?.trim() || path.join(process.cwd(), ".data"));
  return shared;
}
