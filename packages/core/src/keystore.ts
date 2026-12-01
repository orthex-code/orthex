import fs from "node:fs";
import path from "node:path";
import { loadConfig, PROVIDER_IDS, saveConfig, type ProviderId } from "./config";

/** Where API keys live. The default is config.json; the desktop app plugs in an encrypted file. */
export interface KeyStore {
  get(p: ProviderId): string | undefined;
  set(p: ProviderId, key: string): void;
  /** Whether a key is stored. Never returns the key itself. */
  has(p: ProviderId): boolean;
}

export class KeyStoreUnavailableError extends Error {
  constructor() {
    super("Secure key storage is not available on this system.");
    this.name = "KeyStoreUnavailableError";
  }
}

/** Generic failure; the message never carries key material. */
export class KeyStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KeyStoreError";
  }
}

/** Today's behaviour: keys live in the `keys` object of config.json. */
export function configKeyStore(): KeyStore {
  const get = (p: ProviderId): string | undefined => loadConfig().keys[p] || undefined;
  return {
    get,
    set(p, key) {
      const disk = loadConfig();
      saveConfig({ ...disk, keys: { ...disk.keys, [p]: key } });
    },
    has: (p) => get(p) !== undefined,
  };
}

/**
 * Keys held only in this process's memory (the live web demo sandbox): nothing is written to disk, and the keys
 * are gone when the process ends.
 */
export function memoryKeyStore(): KeyStore {
  const keys = new Map<ProviderId, string>();
  return {
    get: (p) => keys.get(p),
    set: (p, key) => void keys.set(p, key),
    has: (p) => keys.has(p),
  };
}

export interface EncryptedFileKeyStoreOptions {
  file: string;
  encrypt(s: string): Buffer;
  decrypt(b: Buffer): string;
  available(): boolean;
}

/** A file holding encrypted JSON `{ [provider]: key }`. The cipher is injected (Electron safeStorage in the desktop app). */
export function encryptedFileKeyStore(o: EncryptedFileKeyStoreOptions): KeyStore {
  /** The stored keys. A missing file is an empty store; any other failure (unreadable, undecryptable, not JSON) throws. */
  function readStrict(): Partial<Record<ProviderId, string>> {
    let raw: Buffer;
    try {
      raw = fs.readFileSync(o.file);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw err;
    }
    const parsed: unknown = JSON.parse(o.decrypt(raw));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not a key object");
    const out: Partial<Record<ProviderId, string>> = {};
    for (const p of PROVIDER_IDS) {
      const v = (parsed as Record<string, unknown>)[p];
      if (typeof v === "string" && v) out[p] = v;
    }
    return out;
  }

  /** For get/has: any failure reads as "no key". */
  function read(): Partial<Record<ProviderId, string>> {
    try {
      return o.available() ? readStrict() : {};
    } catch {
      return {};
    }
  }

  return {
    get: (p) => read()[p],
    has: (p) => read()[p] !== undefined,
    set(p, key) {
      if (!o.available()) throw new KeyStoreUnavailableError();
      let current: Partial<Record<ProviderId, string>>;
      try {
        current = readStrict();
      } catch {
        // Never overwrite a file that cannot be read: it may hold other providers' keys. The cause is dropped.
        throw new KeyStoreError("Could not read the existing secure key file; it was left unchanged.");
      }
      const next = { ...current, [p]: key };
      const dir = path.dirname(o.file);
      const tmp = `${o.file}.${process.pid}.tmp`;
      try {
        const data = o.encrypt(JSON.stringify(next));
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(tmp, data, { mode: 0o600 });
        fs.renameSync(tmp, o.file);
      } catch {
        try {
          fs.rmSync(tmp, { force: true });
        } catch {
          /* best effort */
        }
        // Deliberately drops the original error: it could echo the plaintext.
        throw new KeyStoreError("Could not save the key to secure storage.");
      }
    },
  };
}
