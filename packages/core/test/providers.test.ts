import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MissingKeyError, createModel } from "../src/providers";
import type { OrthexConfig } from "../src/config";

const ENV_KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "OPENROUTER_API_KEY"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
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
});

const base: OrthexConfig = { provider: "anthropic", model: "claude-sonnet-5-5", mode: "ask", keys: {} };
// createModel returns a LanguageModel; tests only inspect plain fields, never call it.
const info = (c: OrthexConfig) => createModel(c) as unknown as { provider: string; modelId: string; config?: { url?: (o: { path: string }) => string } };

describe("createModel", () => {
  it("throws MissingKeyError when the key is absent", () => {
    try {
      createModel(base);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(MissingKeyError);
      expect((e as MissingKeyError).provider).toBe("anthropic");
    }
  });

  it("builds anthropic, openai and google models", () => {
    const keys = { anthropic: "sk-test", openai: "sk-test", google: "sk-test" };
    expect(info({ ...base, keys }).provider).toContain("anthropic");
    expect(info({ ...base, provider: "openai", model: "gpt-x", keys })).toMatchObject({ modelId: "gpt-x" });
    expect(info({ ...base, provider: "google", model: "gemini-x", keys })).toMatchObject({ modelId: "gemini-x" });
  });

  it("openrouter uses its base URL", () => {
    const m = info({ ...base, provider: "openrouter", model: "a/b", keys: { openrouter: "sk-test" } });
    expect(m.modelId).toBe("a/b");
    expect(m.provider).toContain("openrouter");
    expect(m.config?.url?.({ path: "/chat/completions" })).toBe("https://openrouter.ai/api/v1/chat/completions");
  });

  it("ollama defaults to localhost and baseURL overrides", () => {
    const m = info({ ...base, provider: "ollama", model: "llama3" });
    expect(m.modelId).toBe("llama3");
    expect(m.config?.url?.({ path: "/chat/completions" })).toBe("http://localhost:11434/v1/chat/completions");
    const o = info({ ...base, provider: "ollama", model: "llama3", baseURL: "http://h:1/v1" });
    expect(o.config?.url?.({ path: "/chat/completions" })).toBe("http://h:1/v1/chat/completions");
    const r = info({ ...base, provider: "openrouter", model: "a/b", baseURL: "http://r/v1", keys: { openrouter: "sk-test" } });
    expect(r.config?.url?.({ path: "/chat/completions" })).toBe("http://r/v1/chat/completions");
  });
});
