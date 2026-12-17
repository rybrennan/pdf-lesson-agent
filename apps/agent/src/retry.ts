/**
 * Rate-limit handling for model calls. Kept free of provider SDK imports so
 * the validators that use it can be unit-tested on their own.
 */
/** True for provider rate-limit / quota errors (HTTP 429 and friends). */
export function isRateLimit(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /\b429\b|quota|rate.?limit|resource.?exhausted/i.test(message);
}

/**
 * Seconds the provider asked us to wait, if it said. Handles both the
 * per-minute form ("retry in 45.8s") and the daily form ("retry in 12h6m0.5s").
 */
export function retryAfterSeconds(err: unknown): number | null {
  const message = err instanceof Error ? err.message : String(err);
  const match = /retry in\s+(?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i.exec(message);
  if (!match) return null;
  const [, h, m, sec] = match;
  return Math.ceil(Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(sec));
}

/** A message for the learner when a model call is refused for quota. */
export function rateLimitMessage(err: unknown): string {
  const wait = retryAfterSeconds(err);
  if (wait !== null && wait > MAX_WAIT_SECONDS) {
    const hours = Math.max(1, Math.round(wait / 3600));
    return `This API key has used up its quota for now. It resets in about ${hours} ${hours === 1 ? "hour" : "hours"}. To keep going, set LLM_MODEL to a different model or use another key.`;
  }
  return "The model provider is rate limiting this key right now. Give it a minute and send your message again.";
}

const MAX_WAIT_SECONDS = 65;

/**
 * Run a model call, waiting out one rate-limit window if the provider
 * reports one. Free-tier keys allow few requests per minute, and a lesson
 * makes several calls in a row. Any other error, and a quota that will not
 * reset within the window, is rethrown at once.
 */
export async function withRateLimitRetry<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    if (!isRateLimit(err)) throw err;
    const asked = retryAfterSeconds(err);
    // A wait of hours means a daily quota. Waiting a minute cannot help.
    if (asked !== null && asked > MAX_WAIT_SECONDS) throw err;
    const wait = asked ?? 20;
    console.warn(`[model] rate limited; retrying once in ${wait}s`);
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    return call();
  }
}
