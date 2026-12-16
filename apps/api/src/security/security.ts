import { AppError } from '@sp/contracts';
import type { FastifyInstance } from 'fastify';
import type { Env } from '../env';
import { envelope } from '../platform/errors';
import { CaptchaGate, createCaptcha, type CaptchaVerifier } from './captcha';
import { NoopErrorReporter, SentryReporter, type ErrorReporter } from './errors-report';
import { securityHeaders } from './headers';
import type { Redis } from 'ioredis';
import { createRedis } from '../platform/redis';
import { MemoryRateLimiter, NoRateLimiter, RedisRateLimiter, type RateLimiter } from './rate-limiter';

/** Everything the security baseline wires from env; tests replace any part. */
export type SecurityServices = {
  limiter: RateLimiter;
  captcha: CaptchaVerifier;
  gate: CaptchaGate;
  reporter: ErrorReporter;
  /** The Redis connection behind the rate limiters, closed with the app. */
  redis?: Redis | undefined;
};

export function buildSecurity(env: Env, overrides: Partial<Pick<SecurityServices, 'limiter' | 'captcha' | 'reporter'>> = {}): SecurityServices {
  const rateLimitOn = (env.RATE_LIMIT ?? (env.NODE_ENV === 'test' ? 'off' : 'on')) === 'on';
  const captcha = overrides.captcha ?? createCaptcha(env);
  const redis = env.REDIS_URL ? createRedis(env.REDIS_URL, { name: 'sp-rate-limit' }) : undefined;
  const counters = (): RateLimiter => (redis ? new RedisRateLimiter(redis) : new MemoryRateLimiter());
  return {
    limiter: overrides.limiter ?? (rateLimitOn ? counters() : new NoRateLimiter()),
    captcha,
    gate: new CaptchaGate(captcha, redis ? new RedisRateLimiter(redis, 'rl:fail:') : new MemoryRateLimiter(), env.CAPTCHA_AFTER_FAILURES),
    redis,
    reporter: overrides.reporter ?? (env.SENTRY_DSN
      ? new SentryReporter(env.SENTRY_DSN, { environment: env.NODE_ENV, release: env.APP_RELEASE })
      : new NoopErrorReporter()),
  };
}

const UNLIMITED = new Set(['/health', '/ready']);
const MINUTE = 60_000;

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the request pipeline once the firm is known; read by error reporting. */
    firmId?: string;
  }
}

/**
 * Request hooks that must exist before any route: request id echo, rate limits, security headers, error reporting.
 * Called on the Fastify instance before Nest registers routes, so Nest controllers and generated operations get them all.
 */
export function installSecurityHooks(app: FastifyInstance, env: Env, security: SecurityServices): void {
  const headers = securityHeaders(env);

  app.addHook('onRequest', async (req, reply) => {
    void reply.header('x-request-id', req.id);
    const path = req.url.split('?')[0]!;
    if (UNLIMITED.has(path)) return;
    const pending = [security.limiter.hit(`gen:${req.ip}`, env.RATE_LIMIT_GENERAL_PER_MIN, MINUTE)];
    // Client registration and the token endpoint are unauthenticated too: same per-IP budget as sign-in.
    if (req.method === 'POST' && (path === '/api/auth/sign-in' || path === '/api/oauth/register' || path === '/api/oauth/token')) pending.push(security.limiter.hit(`auth:${req.ip}`, env.RATE_LIMIT_AUTH_PER_MIN, MINUTE));
    const blocked = (await Promise.all(pending)).find((h) => !h.allowed);
    if (blocked) {
      void reply.header('retry-after', String(blocked.retryAfterSec));
      return reply.code(429).send(envelope(new AppError('RATE_LIMITED'), req.id));
    }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    for (const [k, v] of Object.entries(headers)) void reply.header(k, v);
    if (req.url.startsWith('/api/') && !reply.hasHeader('cache-control')) void reply.header('cache-control', 'no-store');
    return payload;
  });

  app.addHook('onError', async (req, _reply, err) => {
    if (err instanceof AppError) {
      if (err.code !== 'INTERNAL') return;
    } else if (typeof (err as { statusCode?: number }).statusCode === 'number' && (err as { statusCode: number }).statusCode < 500) {
      return;
    }
    security.reporter.capture(err, { requestId: req.id, firmId: req.firmId, method: req.method, route: req.routeOptions?.url, release: env.APP_RELEASE });
  });
}
