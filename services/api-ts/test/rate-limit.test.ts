import { describe, expect, test } from "vitest";
import { SlidingWindowRateLimiter } from "../src/rate-limit.js";

describe("SlidingWindowRateLimiter", () => {
  test("allows requests under the limit", () => {
    let now = 1_000_000;
    const limiter = new SlidingWindowRateLimiter({ max: 3, windowMs: 10_000, clock: () => now });

    expect(limiter.check().limited).toBe(false);
    expect(limiter.check().limited).toBe(false);
    expect(limiter.check().limited).toBe(false);
  });

  test("blocks requests over the limit with a retry-after seconds value", () => {
    let now = 1_000_000;
    const limiter = new SlidingWindowRateLimiter({ max: 2, windowMs: 10_000, clock: () => now });

    expect(limiter.check().limited).toBe(false);
    expect(limiter.check().limited).toBe(false);
    const blocked = limiter.check();
    expect(blocked.limited).toBe(true);
    expect(blocked.retryAfter).toBe(10);
  });

  test("resets after the window elapses", () => {
    let now = 1_000_000;
    const limiter = new SlidingWindowRateLimiter({ max: 1, windowMs: 10_000, clock: () => now });

    expect(limiter.check().limited).toBe(false);
    expect(limiter.check().limited).toBe(true);

    now += 10_001;
    expect(limiter.check().limited).toBe(false);
  });

  test("rejects invalid configuration", () => {
    expect(() => new SlidingWindowRateLimiter({ max: 0, windowMs: 10_000 })).toThrow();
    expect(() => new SlidingWindowRateLimiter({ max: 1, windowMs: 0 })).toThrow();
  });

  test("reset clears the window", () => {
    let now = 1_000_000;
    const limiter = new SlidingWindowRateLimiter({ max: 1, windowMs: 10_000, clock: () => now });

    expect(limiter.check().limited).toBe(false);
    expect(limiter.check().limited).toBe(true);
    limiter.reset();
    expect(limiter.check().limited).toBe(false);
  });
});
