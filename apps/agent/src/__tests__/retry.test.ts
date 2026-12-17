import { describe, expect, it, vi } from "vitest";
import { isRateLimit, rateLimitMessage, retryAfterSeconds, withRateLimitRetry } from "../retry";

const perMinute = new Error("Quota exceeded ... per minute limit exceeded. Please retry in 0.2s.");
const perDay = new Error("Quota exceeded ... per day limit exceeded. Please retry in 12h6m0.519386399s.");

describe("rate-limit handling", () => {
  it("recognizes quota errors and nothing else", () => {
    expect(isRateLimit(perMinute)).toBe(true);
    expect(isRateLimit(new Error("socket hang up"))).toBe(false);
  });
  it("reads short and long waits", () => {
    expect(retryAfterSeconds(new Error("Please retry in 45.83s."))).toBe(46);
    expect(retryAfterSeconds(perDay)).toBe(12 * 3600 + 6 * 60 + 1);
    expect(retryAfterSeconds(new Error("nope"))).toBeNull();
  });
  it("waits out a short limit and retries once", async () => {
    const call = vi.fn().mockRejectedValueOnce(perMinute).mockResolvedValueOnce("ok");
    await expect(withRateLimitRetry(call)).resolves.toBe("ok");
    expect(call).toHaveBeenCalledTimes(2);
  });
  it("does not wait on a daily quota", async () => {
    const call = vi.fn().mockRejectedValue(perDay);
    await expect(withRateLimitRetry(call)).rejects.toBe(perDay);
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("does not retry other errors", async () => {
    const call = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(withRateLimitRetry(call)).rejects.toThrow("boom");
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("tells the learner when the quota is daily", () => {
    expect(rateLimitMessage(perDay)).toMatch(/resets in about 12 hours/);
    expect(rateLimitMessage(perMinute)).toMatch(/Give it a minute/);
  });
});
