export type RateLimitCheckResult = { limited: boolean; retryAfter: number };

export class SlidingWindowRateLimiter {
  private timestamps: number[] = [];
  private readonly max: number;
  private readonly windowMs: number;
  private readonly clock: () => number;

  constructor(options: { max: number; windowMs: number; clock?: () => number }) {
    if (options.max < 1) throw new Error("max must be >= 1");
    if (options.windowMs < 1) throw new Error("windowMs must be >= 1");
    this.max = options.max;
    this.windowMs = options.windowMs;
    this.clock = options.clock ?? (() => Date.now());
  }

  check(): RateLimitCheckResult {
    const now = this.clock();
    const cutoff = now - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] < cutoff) {
      this.timestamps.shift();
    }
    if (this.timestamps.length >= this.max) {
      const retryAfter = Math.max(
        1,
        Math.ceil((this.timestamps[0] + this.windowMs - now) / 1000)
      );
      return { limited: true, retryAfter };
    }
    this.timestamps.push(now);
    return { limited: false, retryAfter: 0 };
  }

  reset(): void {
    this.timestamps = [];
  }
}
