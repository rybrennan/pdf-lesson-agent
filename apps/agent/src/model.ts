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

export function getModel(): BaseChatModel {
  const { provider, model } = modelConfig();
  return provider === "google"
    ? new ChatGoogle({ model, temperature: 0, maxRetries: 1 })
    : new ChatOpenAI({ model, temperature: 0, maxRetries: 1 });
}

/** True for provider rate-limit / quota errors (HTTP 429 and friends). */
export function isRateLimit(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /\b429\b|quota|rate.?limit|resource.?exhausted/i.test(message);
}

/** Seconds the provider asked us to wait, if it said. */
export function retryAfterSeconds(err: unknown): number | null {
  const message = err instanceof Error ? err.message : String(err);
  const match = /retry in\s+([\d.]+)\s*s/i.exec(message);
  return match ? Math.ceil(Number(match[1])) : null;
}

const MAX_WAIT_SECONDS = 65;

/**
 * Run a model call, waiting out one rate-limit window if the provider
 * reports one. Free-tier keys allow few requests per minute, and a lesson
 * makes several calls in a row. Any other error is rethrown at once.
 */
export async function withRateLimitRetry<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    if (!isRateLimit(err)) throw err;
    const wait = Math.min(retryAfterSeconds(err) ?? 20, MAX_WAIT_SECONDS);
    console.warn(`[model] rate limited; retrying once in ${wait}s`);
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    return call();
  }
}
