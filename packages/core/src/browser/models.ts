/**
 * Model factories for the browser agent: the tab calls the provider itself with the holder's key, so the Orthex
 * site never sees the key or the prompts.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import type { ProviderId } from "../config";

export const OLLAMA_IN_BROWSER =
  "Ollama runs on your own machine and cannot be reached from this page. Use the Orthex CLI or desktop app for local models.";

const OPENROUTER_URL = "https://openrouter.ai/api/v1";

export type BrowserModelFactory = (provider: ProviderId, model: string, key: string) => LanguageModel;

export const createBrowserModel: BrowserModelFactory = (provider, model, key) => {
  switch (provider) {
    case "anthropic":
      // Anthropic refuses browser calls unless the caller says it means to make them.
      return createAnthropic({ apiKey: key, headers: { "anthropic-dangerous-direct-browser-access": "true" } })(model);
    case "openai":
      return createOpenAI({ apiKey: key })(model);
    case "google":
      return createGoogleGenerativeAI({ apiKey: key })(model);
    case "openrouter":
      return createOpenAICompatible({ name: "openrouter", apiKey: key, baseURL: OPENROUTER_URL })(model);
    case "ollama":
      throw new Error(OLLAMA_IN_BROWSER);
  }
};
