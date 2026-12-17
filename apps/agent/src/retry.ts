/**
 * Rate-limit handling for model calls. Kept free of provider SDK imports so
 * the validators that use it can be unit-tested on their own.
 */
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
