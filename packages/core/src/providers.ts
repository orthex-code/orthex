import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import type { KeyStore } from "./keystore";
import { resolveKey, type OrthexConfig, type ProviderId } from "./config";

export class MissingKeyError extends Error {
  constructor(public readonly provider: ProviderId) {
    super(`No API key for provider "${provider}"`);
    this.name = "MissingKeyError";
  }
}

const OPENROUTER_URL = "https://openrouter.ai/api/v1";
const OLLAMA_URL = "http://localhost:11434/v1";

export function createModel(c: OrthexConfig, store?: KeyStore): LanguageModel {
  const apiKey = resolveKey(c, c.provider, store);
  if (!apiKey) throw new MissingKeyError(c.provider);
  const { model, baseURL } = c;
  switch (c.provider) {
    case "anthropic":
      return createAnthropic({ apiKey, ...(baseURL && { baseURL }) })(model);
    case "openai":
      return createOpenAI({ apiKey, ...(baseURL && { baseURL }) })(model);
    case "google":
      return createGoogleGenerativeAI({ apiKey, ...(baseURL && { baseURL }) })(model);
    case "openrouter":
      return createOpenAICompatible({ name: "openrouter", apiKey, baseURL: baseURL ?? OPENROUTER_URL })(model);
    case "ollama":
      return createOpenAICompatible({ name: "ollama", baseURL: baseURL ?? OLLAMA_URL })(model);
  }
}
