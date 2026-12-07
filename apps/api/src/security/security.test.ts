import Fastify from 'fastify';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '@sp/contracts';
import { loadEnv } from '../env';
import { auditHash, canonicalJson } from '../platform/audit';
import { installErrorHandling } from '../platform/errors';
import { CaptchaGate, DisabledCaptcha, StubCaptcha, TurnstileCaptcha } from './captcha';
import { MemoryErrorReporter, SentryReporter } from './errors-report';
import { securityHeaders } from './headers';
import { loggerOptions, REDACT_PATHS, requestLogController } from './logger';
import { MemoryRateLimiter } from './rate-limiter';
import { buildSecurity, installSecurityHooks } from './security';

const baseEnv = {
  NODE_ENV: 'test', DATABASE_URL: 'postgres://x', AUTH_SECRET: 'test-secret-test-secret-test-secret-0123',
  API_BASE_URL: 'http://localhost:3000', WEB_ORIGINS: 'http://localhost:5173', LOG_LEVEL: 'silent',
};
const env = (extra: Record<string, string> = {}) => loadEnv({ ...baseEnv, ...extra });

describe('rate limiter', () => {
  it('allows up to the limit, then blocks with a retry delay, then recovers in the next window', async () => {
    let now = 1_000_000;
    const l = new MemoryRateLimiter(() => now);
    expect([await l.hit('k', 3, 60_000), await l.hit('k', 3, 60_000), await l.hit('k', 3, 60_000)].map((r) => r.allowed)).toEqual([true, true, true]);
    const blocked = await l.hit('k', 3, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(60);
    now += 60_001;
    expect((await l.hit('k', 3, 60_000)).allowed).toBe(true);
  });

  it('keeps keys apart, counts without recording, and resets', async () => {
    const l = new MemoryRateLimiter();
    await l.hit('a', 1, 1000); await l.hit('a', 1, 1000);
    expect((await l.hit('b', 1, 1000)).allowed).toBe(true);
    expect(await l.count('a')).toBe(2);
    expect(await l.count('a')).toBe(2);
    await l.reset('a');
    expect(await l.count('a')).toBe(0);
  });

  it('is on outside tests and limits per IP in the request hook, but never the health probes', async () => {
    const e = env({ RATE_LIMIT: 'on', RATE_LIMIT_GENERAL_PER_MIN: '3', RATE_LIMIT_AUTH_PER_MIN: '2' });
    const app = Fastify();
    installSecurityHooks(app, e, buildSecurity(e));
    app.get('/health', async () => 'ok');
    app.get('/api/x', async () => 'x');
    app.post('/api/auth/sign-in', async () => 'in');
    const get = (url: string, remoteAddress = '10.0.0.1') => app.inject({ method: 'GET', url, remoteAddress });
    expect((await get('/api/x')).statusCode).toBe(200);
    expect((await get('/api/x')).statusCode).toBe(200);
    expect((await get('/api/x')).statusCode).toBe(200);
    const limited = await get('/api/x');
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect(limited.json().error.code).toBe('RATE_LIMITED');
    expect((await get('/api/x', '10.0.0.2')).statusCode).toBe(200);
    for (let i = 0; i < 10; i++) expect((await get('/health')).statusCode).toBe(200);
    // The auth endpoint has its own, lower limit per IP.
    const post = (ip: string) => app.inject({ method: 'POST', url: '/api/auth/sign-in', remoteAddress: ip });
    expect([(await post('10.0.0.9')).statusCode, (await post('10.0.0.9')).statusCode, (await post('10.0.0.9')).statusCode]).toEqual([200, 200, 429]);
  });

  it('is off by default under NODE_ENV=test', async () => {
    const e = env({ RATE_LIMIT_GENERAL_PER_MIN: '1' });
    const app = Fastify();
    installSecurityHooks(app, e, buildSecurity(e));
    app.get('/api/x', async () => 'x');
    for (let i = 0; i < 5; i++) expect((await app.inject({ method: 'GET', url: '/api/x' })).statusCode).toBe(200);
  });
});

describe('captcha port', () => {
  it('stub accepts only "pass"; disabled never demands', async () => {
    expect(await new StubCaptcha().verify('pass')).toBe(true);
    expect(await new StubCaptcha().verify('nope')).toBe(false);
    const gate = new CaptchaGate(new DisabledCaptcha(), new MemoryRateLimiter(), 3);
    await expect(gate.check('always', undefined)).resolves.toBeUndefined();
  });

  it('turnstile posts the secret, token and IP to siteverify and fails closed', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const ok = new TurnstileCaptcha('s3cret', (async (url: string, init: { body: URLSearchParams }) => {
      calls.push({ url, body: init.body.toString() });
      return { ok: true, json: async () => ({ success: init.body.get('response') === 'good' }) };
    }) as never);
    expect(await ok.verify('good', '1.2.3.4')).toBe(true);
    expect(await ok.verify('bad')).toBe(false);
    expect(calls[0]!.url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(calls[0]!.body).toContain('secret=s3cret');
    expect(calls[0]!.body).toContain('remoteip=1.2.3.4');
    const down = new TurnstileCaptcha('s', (async () => { throw new Error('network'); }) as never);
    expect(await down.verify('good')).toBe(false);
    const http500 = new TurnstileCaptcha('s', (async () => ({ ok: false, json: async () => ({ success: true }) })) as never);
    expect(await http500.verify('good')).toBe(false);
  });

  it('demands a token after N failures for the account or the IP, and clears on success', async () => {
    const gate = new CaptchaGate(new StubCaptcha(), new MemoryRateLimiter(), 3);
    const sign = { afterFailures: { identifier: 'Ana@x.test' } };
    for (let i = 0; i < 3; i++) { await gate.check(sign, undefined, '9.9.9.9'); await gate.recordFailure('ana@x.test', '9.9.9.9'); }
    await expect(gate.check(sign, undefined, '9.9.9.9')).rejects.toMatchObject({ code: 'CAPTCHA_REQUIRED' });
    await expect(gate.check(sign, 'wrong', '9.9.9.9')).rejects.toMatchObject({ code: 'CAPTCHA_FAILED' });
    await expect(gate.check(sign, 'pass', '9.9.9.9')).resolves.toBeUndefined();
    // Same IP, different account: the IP counter alone triggers it.
    await expect(gate.check({ afterFailures: { identifier: 'other@x.test' } }, undefined, '9.9.9.9')).rejects.toMatchObject({ code: 'CAPTCHA_REQUIRED' });
    await gate.recordSuccess('ana@x.test', '9.9.9.9');
    await expect(gate.check(sign, undefined, '9.9.9.9')).resolves.toBeUndefined();
    await expect(gate.check('always', undefined)).rejects.toMatchObject({ code: 'CAPTCHA_REQUIRED' });
  });

  it('turnstile driver needs its secret at boot', () => {
    expect(() => env({ CAPTCHA_DRIVER: 'turnstile' })).toThrow(/TURNSTILE_SECRET_KEY/);
    expect(() => env({ CAPTCHA_DRIVER: 'turnstile', TURNSTILE_SECRET_KEY: 'k' })).not.toThrow();
  });
});

describe('security headers and error reporting', () => {
  it('sets the header set on every response, HSTS only in production', async () => {
    expect(securityHeaders({ NODE_ENV: 'test' })['strict-transport-security']).toBeUndefined();
    expect(securityHeaders({ NODE_ENV: 'production' })['strict-transport-security']).toContain('max-age=');
    const e = env();
    const app = Fastify();
    installSecurityHooks(app, e, buildSecurity(e));
    app.get('/api/x', async () => ({ a: 1 }));
    const res = await app.inject({ method: 'GET', url: '/api/x', headers: { 'x-request-id': 'req-1' } });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('reports unexpected errors, not client errors, and sends nothing without a reporter', async () => {
    const reporter = new MemoryErrorReporter();
    const e = env();
    const app = Fastify();
    installSecurityHooks(app, e, buildSecurity(e, { reporter }));
    installErrorHandling(app);
    app.get('/boom', async () => { throw new Error('bug'); });
    app.get('/forbidden', async () => { throw new AppError('FORBIDDEN'); });
    app.get('/internal', async () => { throw new AppError('INTERNAL'); });
    expect((await app.inject({ url: '/forbidden' })).statusCode).toBe(403);
    expect((await app.inject({ url: '/missing' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/boom' })).statusCode).toBe(500);
    expect((await app.inject({ url: '/internal' })).statusCode).toBe(500);
    expect(reporter.captured.map((c) => (c.err as Error).message)).toEqual(['bug', 'INTERNAL']);
    expect(reporter.captured[0]!.ctx?.route).toBe('/boom');
  });

  it('is a no-op without a DSN and posts an envelope to the DSN host with one', async () => {
    expect(() => buildSecurity(env()).reporter.capture(new Error('x'))).not.toThrow();
    const sent: Array<{ url: string; body: string; auth: string }> = [];
    const r = new SentryReporter('https://pubkey@o1.ingest.example.io/42', {
      environment: 'test', release: 'r1',
      fetchImpl: (async (url: string, init: { body: string; headers: Record<string, string> }) => { sent.push({ url, body: init.body, auth: init.headers['x-sentry-auth']! }); return { ok: true }; }) as never,
    });
    r.capture(new TypeError('bad thing'), { requestId: 'rid', firmId: 'f1' });
    expect(sent[0]!.url).toBe('https://o1.ingest.example.io/api/42/envelope/');
    expect(sent[0]!.auth).toContain('sentry_key=pubkey');
    const event = JSON.parse(sent[0]!.body.split('\n')[2]!);
    expect(event.exception.values[0]).toMatchObject({ type: 'TypeError', value: 'bad thing' });
    expect(event.tags).toMatchObject({ request_id: 'rid', firm_id: 'f1' });
    expect(event.release).toBe('r1');
  });
});

describe('structured logging', () => {
  it('writes JSON with request_id and redacts personal data and secrets', async () => {
    const lines: string[] = [];
    const app = Fastify({ logger: loggerOptions({ LOG_LEVEL: 'info', APP_RELEASE: 'r9' }, { write: (m) => lines.push(m) }), logController: requestLogController() });
    app.get('/api/x', async (req) => {
      req.log.info({ jmbg: '0101990100001', body: { password: 'hunter2', owner_name: 'Ana Anić', iban: 'BA39...' }, firm_id: 'f1' }, 'handled');
      return 'ok';
    });
    await app.inject({ url: '/api/x?token=abc', headers: { 'x-request-id': 'x' } });
    const all = lines.join('');
    const handled = JSON.parse(lines.find((l) => l.includes('"handled"'))!);
    expect(handled.request_id).toBeDefined();
    expect(handled.service).toBe('api');
    expect(handled.release).toBe('r9');
    expect(handled.firm_id).toBe('f1');
    expect(handled.jmbg).toBe('[redacted]');
    expect(handled.body).toEqual({ password: '[redacted]', owner_name: '[redacted]', iban: '[redacted]' });
    expect(all).not.toContain('hunter2');
    expect(all).not.toContain('Ana Anić');
    expect(all).not.toContain('token=abc'); // query strings are not logged
    expect(REDACT_PATHS).toContain('jmbg');
  });
});

describe('audit hash', () => {
  const row = { seq: 1, prevHash: null, at: new Date('2026-12-07T10:00:00.000Z'), firmId: 'f', spId: null, actorType: 'member', actorId: 'u', action: 'a', entity: 'e', entityId: 'i', before: null, after: { b: 1, a: [2, { z: 1, y: 2 }] }, source: 'api', requestId: 'r' };
  it('canonical JSON ignores key order, so a jsonb round trip keeps the hash', () => {
    expect(canonicalJson({ b: 1, a: { d: 1, c: undefined } })).toBe('{"a":{"d":1},"b":1}');
    expect(auditHash(row)).toBe(auditHash({ ...row, after: { a: [2, { y: 2, z: 1 }], b: 1 } }));
  });
  it('any changed field or link changes the hash', () => {
    const h = auditHash(row);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    for (const change of [{ action: 'x' }, { seq: 2 }, { prevHash: 'p' }, { after: { b: 2 } }, { at: new Date('2026-12-07T10:00:00.001Z') }, { actorId: null }]) {
      expect(auditHash({ ...row, ...change })).not.toBe(h);
    }
    expect(createHash('sha256').update('').digest('hex')).toHaveLength(64);
  });
});

void vi;
