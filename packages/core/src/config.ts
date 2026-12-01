import fs from "node:fs";
import path from "node:path";
import type { KeyStore } from "./keystore";
import { orthexHome } from "./paths";

export type ProviderId = "anthropic" | "openai" | "google" | "openrouter" | "ollama";
export type PermissionMode = "ask" | "auto-edit" | "full";

export interface OrthexConfig {
  provider: ProviderId;
  model: string;
  mode: PermissionMode;
  keys: Partial<Record<ProviderId, string>>;
  baseURL?: string;
}

export const PROVIDER_IDS: readonly ProviderId[] = ["anthropic", "openai", "google", "openrouter", "ollama"];
const PROVIDERS = PROVIDER_IDS;
const MODES: PermissionMode[] = ["ask", "auto-edit", "full"];

export const ENV_KEY_NAMES: Partial<Record<ProviderId, string>> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

function defaults(): OrthexConfig {
  return { provider: "anthropic", model: "claude-sonnet-5-5", mode: "ask", keys: {} };
}

const configPath = (): string => path.join(orthexHome(), "config.json");

export function loadConfig(): OrthexConfig {
  const d = defaults();
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(configPath(), "utf8"));
  } catch {
    return d;
  }
  if (typeof raw !== "object" || raw === null) return d;
  const r = raw as Record<string, unknown>;
  const keys: OrthexConfig["keys"] = {};
  if (typeof r.keys === "object" && r.keys !== null) {
    for (const p of PROVIDERS) {
      const v = (r.keys as Record<string, unknown>)[p];
      if (typeof v === "string" && v) keys[p] = v;
    }
  }
  const out: OrthexConfig = {
    provider: PROVIDERS.includes(r.provider as ProviderId) ? (r.provider as ProviderId) : d.provider,
    model: typeof r.model === "string" && r.model ? r.model : d.model,
    mode: MODES.includes(r.mode as PermissionMode) ? (r.mode as PermissionMode) : d.mode,
    keys,
  };
  if (typeof r.baseURL === "string" && r.baseURL) out.baseURL = r.baseURL;
  return out;
}

export function saveConfig(c: OrthexConfig): void {
  const home = orthexHome();
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(configPath(), JSON.stringify(c, null, 2) + "\n", { mode: 0o600 });
}

/** Env var first, then the key store, then the legacy config.json keys. Ollama needs no key. */
export function resolveKey(c: OrthexConfig, p: ProviderId = c.provider, store?: KeyStore): string | undefined {
  if (p === "ollama") return "ollama";
  const envName = ENV_KEY_NAMES[p];
  const fromEnv = envName ? process.env[envName] : undefined;
  return fromEnv || store?.get(p) || c.keys[p] || undefined;
}

/** Every API key value Orthex knows (stored for any provider, or in a provider env var), for redaction. */
export function knownKeys(c: OrthexConfig, store?: KeyStore): string[] {
  const out = new Set<string>();
  if (store) {
    for (const p of PROVIDER_IDS) {
      const v = store.get(p);
      if (v) out.add(v);
    }
  }
  for (const v of Object.values(c.keys)) if (v) out.add(v);
  for (const name of Object.values(ENV_KEY_NAMES)) {
    const v = name ? process.env[name] : undefined;
    if (v) out.add(v);
  }
  return [...out];
}
