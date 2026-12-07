/** Counts hits per key in fixed windows. The in-process adapter is per instance; a Redis adapter replaces it behind the same port. */
export interface RateLimiter {
  /** Records one hit and says whether it is still within `limit` per `windowMs`. */
  hit(key: string, limit: number, windowMs: number): { allowed: boolean; retryAfterSec: number };
  /** Forgets a key (a successful sign-in clears its failure counters). */
  reset(key: string): void;
  /** Hits counted so far in the key's current window, without recording one. */
  count(key: string): number;
}

export class MemoryRateLimiter implements RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();
  private sweptAt = 0;

  constructor(private readonly now: () => number = Date.now) {}

  hit(key: string, limit: number, windowMs: number) {
    const t = this.now();
    this.sweep(t);
    let w = this.windows.get(key);
    if (!w || w.resetAt <= t) {
      w = { count: 0, resetAt: t + windowMs };
      this.windows.set(key, w);
    }
    w.count += 1;
    return { allowed: w.count <= limit, retryAfterSec: Math.max(1, Math.ceil((w.resetAt - t) / 1000)) };
  }

  reset(key: string): void {
    this.windows.delete(key);
  }

  count(key: string): number {
    const w = this.windows.get(key);
    return w && w.resetAt > this.now() ? w.count : 0;
  }

  /** Drops expired windows at most once a minute so the map cannot grow without bound. */
  private sweep(t: number): void {
    if (t - this.sweptAt < 60_000) return;
    this.sweptAt = t;
    for (const [k, w] of this.windows) if (w.resetAt <= t) this.windows.delete(k);
  }
}

/** Never limits: development and test defaults. */
export class NoRateLimiter implements RateLimiter {
  hit() {
    return { allowed: true, retryAfterSec: 1 };
  }
  reset(): void {}
  count(): number {
    return 0;
  }
}
