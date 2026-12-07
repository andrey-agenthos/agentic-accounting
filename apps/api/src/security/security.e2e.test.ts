import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { verifyAuditChain } from '../platform/audit';
import { DATABASE } from '../platform/tokens';
import { AuditChainVerifier } from './security.module';
import { MemoryErrorReporter } from './errors-report';

let h: Harness;
const reporter = new MemoryErrorReporter();
const logs: string[] = [];
let ipSeq = 0;

beforeAll(async () => {
  h = await startHarness({
    env: { RATE_LIMIT: 'on', RATE_LIMIT_AUTH_PER_MIN: '1000', RATE_LIMIT_GENERAL_PER_MIN: '10000', CAPTCHA_DRIVER: 'stub', CAPTCHA_AFTER_FAILURES: '3', LOG_LEVEL: 'info' },
    security: { reporter },
    logStream: { write: (m) => logs.push(m) },
  });
});
afterAll(async () => { await h?.stop(); });

describe('health and readiness', () => {
  it('answers liveness and readiness without a session, with security headers and a request id', async () => {
    const live = await h.fastify.inject({ url: '/health' });
    expect(live.statusCode).toBe(200);
    expect(live.json().status).toBe('ok');
    expect(live.headers['x-content-type-options']).toBe('nosniff');
    expect(live.headers['x-request-id']).toBeDefined();
    const ready = await h.fastify.inject({ url: '/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ready' });
  });

  it('reports 503 when the database is down', async () => {
    const db = h.app.get(DATABASE);
    const spy = vi.spyOn(db, 'ping').mockRejectedValueOnce(new Error('connection refused'));
    const res = await h.fastify.inject({ url: '/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'unavailable' });
    spy.mockRestore();
  });
});

describe('sign-in protection', () => {
  it('demands a captcha after three failures and accepts the right password with a good token', async () => {
    await h.fixtures.member(await h.fixtures.firm('Biro C'), 'ana@c.test', 'OWNER');
    const c = h.client('10.3.0.1');
    const wrong = () => c.call('POST', '/auth/sign-in', { email: 'ana@c.test', password: 'wrong-password' });
    for (let i = 0; i < 3; i++) expect((await wrong()).status).toBe(401);
    const required = await wrong();
    expect(required.status).toBe(422);
    expect(required.body.error.code).toBe('CAPTCHA_REQUIRED');
    const failed = await c.call('POST', '/auth/sign-in', { email: 'ana@c.test', password: 'wrong-password', captcha_token: 'bad' });
    expect(failed.body.error.code).toBe('CAPTCHA_FAILED');
    const ok = await c.signIn('ana@c.test').then(() => c.call('POST', '/auth/sign-in', { email: 'ana@c.test', password: 'correct horse battery staple', captcha_token: 'pass' }));
    expect(ok.status).toBe(200);
    // Success clears the counter: no captcha needed for the next sign-in.
    const again = await h.client('10.3.0.2').signIn('ana@c.test');
    expect(again.status).toBe(200);
  });

  it('limits attempts per account (429 with the error envelope)', async () => {
    const c = h.client('10.4.0.1');
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await c.call('POST', '/auth/sign-in', { email: 'nobody@c.test', password: 'x', captcha_token: 'pass' })).status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });
});

describe('structured logs', () => {
  it('carry request_id, firm_id and actor on scoped requests, and never the credentials', async () => {
    const firm = await h.fixtures.firm('Biro D');
    const sp = await h.fixtures.sp(firm, 'SP D');
    const userId = await h.fixtures.member(firm, 'log@d.test', 'OWNER');
    const c = h.client('10.2.0.1');
    await c.signIn('log@d.test');
    logs.length = 0;
    await c.call('POST', `/sp/${sp}/customers/query`, { first: 5 }, { 'x-request-id': 'trace-me-1' });
    const lines = logs.map((l) => JSON.parse(l)).filter((l) => l.request_id === 'trace-me-1');
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.some((l) => l.firm_id === firm && l.actor === userId)).toBe(true);
    expect(logs.join('')).not.toContain('correct horse battery staple');
  });
});

describe('audit hash chain', () => {
  const domestic = (n: number) => ({ name: `Kupac ${n}`, type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: `44000000000${String(n).padStart(2, '0')}`, address: 'Ulica 1', city: 'Banja Luka' });

  async function firmWithEvents(name: string, count: number) {
    const firm = await h.fixtures.firm(name);
    const sp = await h.fixtures.sp(firm, `SP ${name}`);
    await h.fixtures.member(firm, `${name.toLowerCase().replace(/\W/g, '')}@x.test`, 'OWNER');
    const c = h.client(`10.1.0.${++ipSeq}`);
    await c.signIn(`${name.toLowerCase().replace(/\W/g, '')}@x.test`);
    const results = await Promise.all(Array.from({ length: count }, (_, i) => c.call('POST', `/sp/${sp}/customers`, domestic(i + 1))));
    expect(results.map((r) => r.status)).toEqual(Array(count).fill(201));
    return firm;
  }
  const verify = (firm: string) => h.t.db.runCrossFirm('test verify', (tx) => verifyAuditChain(tx, firm));

  it('chains concurrent writes without gaps or forks', async () => {
    const firm = await firmWithEvents('Chain A', 8);
    const report = await verify(firm);
    expect(report).toMatchObject({ ok: true, checked: 8 });
    const rows = await h.t.db.runCrossFirm('test read', (tx) => tx.select({ seq: schema.auditEvent.seq, prev: schema.auditEvent.prevHash, hash: schema.auditEvent.hash }).from(schema.auditEvent).where(sql`firm_id = ${firm}`).orderBy(schema.auditEvent.seq));
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rows[0]!.prev).toBeNull();
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.prev).toBe(rows[i - 1]!.hash);
  });

  it('detects an edited event, a removed event, a removed tail and a rewritten link', async () => {
    const edited = await firmWithEvents('Chain B', 4);
    await h.t.exec('ALTER TABLE audit_event DISABLE TRIGGER USER');
    try {
      await h.t.exec(`UPDATE audit_event SET after = '{"forged":true}'::jsonb WHERE firm_id = '${edited}' AND seq = 2`);
      expect(await verify(edited)).toMatchObject({ ok: false, brokenAtSeq: 2, reason: 'hash_mismatch' });

      const removed = await firmWithEvents('Chain C', 4);
      await h.t.exec(`DELETE FROM audit_event WHERE firm_id = '${removed}' AND seq = 2`);
      expect(await verify(removed)).toMatchObject({ ok: false, brokenAtSeq: 3, reason: 'seq_gap' });

      const relinked = await firmWithEvents('Chain D', 3);
      await h.t.exec(`UPDATE audit_event SET prev_hash = repeat('0', 64) WHERE firm_id = '${relinked}' AND seq = 3`);
      expect(await verify(relinked)).toMatchObject({ ok: false, brokenAtSeq: 3, reason: 'prev_hash_mismatch' });

      const truncated = await firmWithEvents('Chain F', 3);
      await h.t.exec(`DELETE FROM audit_event WHERE firm_id = '${truncated}' AND seq = 3`);
      expect(await verify(truncated)).toMatchObject({ ok: false, reason: 'head_mismatch' });

      // The scheduled verifier finds all four and reports them.
      const mem = new MemoryErrorReporter();
      const reports = await h.app.get(AuditChainVerifier).verifyAll(mem);
      expect(reports.filter((r) => !r.report.ok).map((r) => r.firmId).sort()).toEqual([edited, removed, relinked, truncated].sort());
      expect(mem.captured).toHaveLength(4);
    } finally {
      await h.t.exec('ALTER TABLE audit_event ENABLE TRIGGER USER');
    }
  });

  it('stays append only for the app roles', async () => {
    const firm = await firmWithEvents('Chain E', 1);
    await expect(h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`UPDATE audit_event SET hash = 'x' WHERE firm_id = ${firm}`))).rejects.toThrow();
  });
});
