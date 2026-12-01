import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, resolveKey, saveConfig, type OrthexConfig } from "../src/config";

const ENV_KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "OPENROUTER_API_KEY"];
let home: string;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-cfg-"));
  saved.ORTHEX_HOME = process.env.ORTHEX_HOME;
  process.env.ORTHEX_HOME = home;
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(home, { recursive: true, force: true });
});

const defaults: OrthexConfig = { provider: "anthropic", model: "claude-sonnet-5-5", mode: "ask", keys: {} };

describe("config", () => {
  it("returns defaults when no file exists", () => {
    expect(loadConfig()).toEqual(defaults);
  });

  it("round-trips through saveConfig", () => {
    const c: OrthexConfig = { provider: "openai", model: "gpt-x", mode: "auto-edit", keys: { openai: "sk-test" }, baseURL: "http://x/v1" };
    saveConfig(c);
    expect(loadConfig()).toEqual(c);
  });

  it("returns defaults for corrupt JSON without throwing", () => {
    fs.writeFileSync(path.join(home, "config.json"), "{not json");
    expect(loadConfig()).toEqual(defaults);
  });

  it("env key beats stored key", () => {
    process.env.ANTHROPIC_API_KEY = "sk-env";
    expect(resolveKey({ ...defaults, keys: { anthropic: "sk-file" } })).toBe("sk-env");
  });

  it("falls back to stored key", () => {
    expect(resolveKey({ ...defaults, keys: { anthropic: "sk-file" } })).toBe("sk-file");
  });

  it("ollama needs no key", () => {
    expect(resolveKey({ ...defaults, provider: "ollama" })).toBe("ollama");
  });

  it("does not persist an env key", () => {
    process.env.ANTHROPIC_API_KEY = "sk-env";
    saveConfig(loadConfig());
    expect(fs.readFileSync(path.join(home, "config.json"), "utf8")).not.toContain("sk-env");
  });
});
