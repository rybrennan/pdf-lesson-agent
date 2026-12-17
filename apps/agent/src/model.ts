/**
 * One place that decides which chat model the agent uses.
 *
 * The graph never imports a vendor SDK directly. Swap providers by changing
 * two env vars, not by editing nodes:
 *   LLM_PROVIDER = google | openai   (default: google)
 *   LLM_MODEL    = the vendor's model id (required)
 */
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatGoogle } from "@langchain/google";
import { ChatOpenAI } from "@langchain/openai";

export type Provider = "google" | "openai";

const KEY_FOR: Record<Provider, string> = {
  google: "GOOGLE_API_KEY",
  openai: "OPENAI_API_KEY",
};

export function modelConfig(env: NodeJS.ProcessEnv = process.env): {
  provider: Provider;
  model: string;
} {
  const provider = (env.LLM_PROVIDER ?? "google") as Provider;
  if (!(provider in KEY_FOR)) {
    throw new Error(
      `LLM_PROVIDER must be "google" or "openai"; got "${env.LLM_PROVIDER}".`,
    );
  }
  const model = env.LLM_MODEL;
  if (!model) {
    throw new Error("LLM_MODEL is not set. See apps/agent/.env.example.");
  }
  if (!env[KEY_FOR[provider]]) {
    throw new Error(
      `${KEY_FOR[provider]} is not set, and LLM_PROVIDER is "${provider}". See apps/agent/.env.example.`,
    );
  }
  return { provider, model };
}

export function getModel(env: NodeJS.ProcessEnv = process.env): BaseChatModel {
  const { provider, model } = modelConfig(env);
  return provider === "google"
    ? new ChatGoogle({ model, temperature: 0, maxRetries: 1 })
    : new ChatOpenAI({ model, temperature: 0, maxRetries: 1 });
}

export { isRateLimit, rateLimitMessage, retryAfterSeconds, withRateLimitRetry } from "./retry";
