export interface LimitResult {
  allowed: boolean;
  remaining: number;
  /** Seconds until the window resets (what a client should wait before retrying). */
  retryAfterSec: number;
}

/**
 * A fixed-window counter per key, held in memory. Pure (the clock is injectable) so it is cheap to test.
 *
 * Honest limits: counters live in ONE process. Behind several API instances each instance counts separately, so the
 * effective limit is (limit x instances); a shared store (Redis / the database) would be needed for an exact global limit.
 * It still blunts credential stuffing and the "lock somebody else out" trick, which is what it is here for.
 */
export class FixedWindowLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly clock: () => number = Date.now,
    private readonly maxKeys = 10_000,
  ) {}

  hit(key: string): LimitResult {
    const now = this.clock();
    let w = this.windows.get(key);
    if (!w || w.resetAt <= now) {
      if (this.windows.size >= this.maxKeys) this.sweep(now);
      w = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, w);
    }
    w.count++;
    const retryAfterSec = Math.max(1, Math.ceil((w.resetAt - now) / 1000));
    return { allowed: w.count <= this.limit, remaining: Math.max(0, this.limit - w.count), retryAfterSec };
  }

  /** Drops expired windows; if the map is still full of live ones, the oldest are dropped (bounded memory beats an exact count). */
  private sweep(now: number) {
    for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
    if (this.windows.size >= this.maxKeys) {
      for (const k of this.windows.keys()) {
        this.windows.delete(k);
        if (this.windows.size < this.maxKeys * 0.9) break;
      }
    }
  }

  reset() {
    this.windows.clear();
  }

  get size() {
    return this.windows.size;
  }
}
