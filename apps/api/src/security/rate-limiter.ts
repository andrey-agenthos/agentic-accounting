import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';

export type RateLimitResult = { allowed: boolean; retryAfterSec: number };

/**
 * Counts hits per key in fixed windows. `MemoryRateLimiter` is per process; `RedisRateLimiter` is shared by every
 * API instance (tech spec 02 §2.10). The port is async because the shared counters live in Redis.
 */
export interface RateLimiter {
  /** Records one hit and says whether it is still within `limit` per `windowMs`. */
  hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult>;
  /** Forgets a key (a successful sign-in clears its failure counters). */
  reset(key: string): Promise<void>;
  /** Hits counted so far in the key's current window, without recording one. */
  count(key: string): Promise<number>;
}

export class MemoryRateLimiter implements RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();
  private sweptAt = 0;

  constructor(private readonly now: () => number = Date.now) {}

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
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

  async reset(key: string): Promise<void> {
    this.windows.delete(key);
  }

  async count(key: string): Promise<number> {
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
  async hit(): Promise<RateLimitResult> {
    return { allowed: true, retryAfterSec: 1 };
  }
  async reset(): Promise<void> {}
  async count(): Promise<number> {
    return 0;
  }
}

/** Atomic fixed window: the first hit sets the expiry, later hits only count. Returns { count, ms until the window ends }. */
const HIT_SCRIPT = `
local c = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if c == 1 or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { c, ttl }`;

/**
 * Redis adapter: one counter per key shared by all API instances. If Redis is unreachable it fails open (a Redis
 * outage must not take sign-in and the whole API down) and logs the error.
 */
export class RedisRateLimiter implements RateLimiter {
  private readonly log = new Logger('RateLimiter');

  constructor(private readonly redis: Redis, private readonly prefix = 'rl:') {}

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    try {
      const [count, ttl] = (await this.redis.eval(HIT_SCRIPT, 1, this.prefix + key, String(windowMs))) as [number, number];
      return { allowed: count <= limit, retryAfterSec: Math.max(1, Math.ceil(ttl / 1000)) };
    } catch (err) {
      this.log.warn(`Redis unavailable, not limiting: ${err instanceof Error ? err.message : String(err)}`);
      return { allowed: true, retryAfterSec: 1 };
    }
  }

  async reset(key: string): Promise<void> {
    await this.redis.del(this.prefix + key).catch((err: unknown) => this.log.warn(`reset failed: ${String(err)}`));
  }

  async count(key: string): Promise<number> {
    try {
      return Number((await this.redis.get(this.prefix + key)) ?? 0);
    } catch {
      return 0;
    }
  }
}
