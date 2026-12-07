import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import type { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RedisEventHub } from '../statements/adapters/redis-event-hub';
import type { LiveMessage } from '../statements/ports';
import { RedisRateLimiter } from '../security/rate-limiter';
import { BullJobs, type BullJobsOptions } from './bull-jobs';
import { createRedis } from './redis';

// Real Redis through Testcontainers, like the Postgres tests. Two instances of every adapter stand in for two processes.
let container: StartedRedisContainer;
let url: string;
const open: Redis[] = [];
const conn = (blocking = false) => { const r = createRedis(url, { blocking }); open.push(r); return r; };
const until = async (cond: () => boolean | Promise<boolean>, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 25));
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  container = await new RedisContainer('redis:7-alpine').start();
  url = container.getConnectionUrl();
});
afterAll(async () => {
  await Promise.all(open.map((r) => r.quit().catch(() => undefined)));
  await container.stop();
});

describe('RedisRateLimiter', () => {
  it('counts hits across two limiters, blocks past the limit and reports the time left', async () => {
    const a = new RedisRateLimiter(conn());
    const b = new RedisRateLimiter(conn());
    const key = `k-${randomUUID()}`;
    expect((await a.hit(key, 3, 60_000)).allowed).toBe(true);
    expect((await b.hit(key, 3, 60_000)).allowed).toBe(true);
    expect((await a.hit(key, 3, 60_000)).allowed).toBe(true);
    const blocked = await b.hit(key, 3, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(50);
    expect(await a.count(key)).toBe(4);
    await a.reset(key);
    expect(await b.count(key)).toBe(0);
    expect((await b.hit(key, 3, 60_000)).allowed).toBe(true);
  });

  it('starts a new window after the old one ends, and keeps keys apart', async () => {
    const l = new RedisRateLimiter(conn());
    const key = `w-${randomUUID()}`;
    expect((await l.hit(key, 1, 300)).allowed).toBe(true);
    expect((await l.hit(key, 1, 300)).allowed).toBe(false);
    expect((await l.hit(`${key}-other`, 1, 300)).allowed).toBe(true);
    await sleep(400);
    expect((await l.hit(key, 1, 300)).allowed).toBe(true);
  });

  it('fails open when Redis is unreachable', async () => {
    const dead = createRedis('redis://127.0.0.1:1', { name: 'dead' });
    dead.on('error', () => undefined);
    const l = new RedisRateLimiter(dead);
    expect((await l.hit('x', 1, 1000)).allowed).toBe(true);
    expect(await l.count('x')).toBe(0);
    dead.disconnect();
  });
});

describe('RedisEventHub', () => {
  const hub = (prefix: string) => new RedisEventHub(conn(), conn(), prefix);
  const msg = (id: string): LiveMessage => ({ type: 'statement.updated', entity: 'statement', id, status: 'PROCESSING' });

  it('delivers a message published on one hub to subscribers of another, filtered by firm and SP', async () => {
    const prefix = `t-${randomUUID()}:`;
    const worker = hub(prefix);
    const api = hub(prefix);
    const got = { firm: [] as Array<[LiveMessage, number]>, sp1: [] as string[], sp2: [] as string[], other: [] as string[], set: [] as string[] };
    api.subscribe({ firmId: 'f1' }, (m, seq) => got.firm.push([m, seq]));
    api.subscribe({ firmId: 'f1', spId: 'sp1' }, (m) => got.sp1.push(m.id));
    api.subscribe({ firmId: 'f1', spId: 'sp2' }, (m) => got.sp2.push(m.id));
    api.subscribe({ firmId: 'f1', spIds: new Set(['sp1']) }, (m) => got.set.push(m.id));
    api.subscribe({ firmId: 'f2' }, (m) => got.other.push(m.id));
    await sleep(200); // let the SUBSCRIBE commands reach Redis

    worker.publish({ firmId: 'f1', spId: 'sp1' }, msg('a'));
    worker.publish({ firmId: 'f1', spId: 'sp2' }, msg('b'));
    await until(() => got.firm.length === 2);

    expect(got.firm.map(([m]) => m.id)).toEqual(['a', 'b']);
    expect(got.firm[1]![1]).toBeGreaterThan(got.firm[0]![1]);
    expect(got.sp1).toEqual(['a']);
    expect(got.sp2).toEqual(['b']);
    expect(got.set).toEqual(['a']);
    expect(got.other).toEqual([]);
  });

  it('stops delivering after unsubscribe and gives increasing ids across hubs', async () => {
    const prefix = `t-${randomUUID()}:`;
    const a = hub(prefix);
    const b = hub(prefix);
    const seqs: number[] = [];
    const seen: string[] = [];
    const off = b.subscribe({ firmId: 'f' }, (m, seq) => { seen.push(m.id); seqs.push(seq); });
    await sleep(200);
    a.publish({ firmId: 'f', spId: 's' }, msg('1'));
    b.publish({ firmId: 'f', spId: 's' }, msg('2'));
    await until(() => seen.length === 2);
    expect(new Set(seqs).size).toBe(2); // one global counter: no two messages share an id
    off();
    await sleep(100);
    a.publish({ firmId: 'f', spId: 's' }, msg('3'));
    await sleep(300);
    expect(seen.sort()).toEqual(['1', '2']);
  });
});

describe('BullJobs', () => {
  const make = (prefix: string, extra: Partial<BullJobsOptions> = {}) => new BullJobs({ connection: conn(true), runWorkers: true, prefix, backoffMs: 50, commitGraceMs: 0, ...extra });
  const started: BullJobs[] = [];
  const boot = async (j: BullJobs) => { started.push(j); await j.onApplicationBootstrap(); return j; };
  afterAll(async () => { await Promise.all(started.map((j) => j.onModuleDestroy())); });

  it('registers a repeatable job once however many processes boot, with the Sarajevo time zone', async () => {
    const prefix = `t-${randomUUID()}`;
    const handler = async () => {};
    const procs = [make(prefix), make(prefix), make(prefix)];
    for (const p of procs) p.repeat('obligations.monthly', { cron: '0 1 1 * *', tz: 'Europe/Sarajevo' }, handler);
    for (const p of procs) await boot(p);
    await boot(procs[0]!); // a second boot of the same process too
    const schedulers = await (procs[0] as unknown as { queue(n: string): { getJobSchedulers(): Promise<Array<{ key: string; pattern?: string; tz?: string }>> } }).queue('obligations.monthly').getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({ key: 'obligations.monthly', pattern: '0 1 1 * *', tz: 'Europe/Sarajevo' });
  });

  it('runs an interval repeatable job', async () => {
    const j = make(`t-${randomUUID()}`);
    let runs = 0;
    j.repeat('statements.tick', { everyMs: 100 }, async () => void runs++);
    await boot(j);
    await until(() => runs >= 3);
  });

  it('delivers the payload from an enqueuing process to a worker process', async () => {
    const prefix = `t-${randomUUID()}`;
    const api = make(prefix, { runWorkers: false });
    const worker = make(prefix);
    const received: unknown[] = [];
    worker.handle('email.send', async (p: never) => void received.push(p));
    api.handle('email.send', async () => { throw new Error('the api process must not consume'); });
    await boot(api);
    await boot(worker);
    await api.enqueue('email.send', { firmId: 'f', emailId: 'e1' });
    await until(() => received.length === 1);
    expect(received[0]).toEqual({ firmId: 'f', emailId: 'e1' });
  });

  it('honours a delay', async () => {
    const j = make(`t-${randomUUID()}`);
    const at: number[] = [];
    j.handle('email.late', async () => void at.push(Date.now()));
    await boot(j);
    const t0 = Date.now();
    await j.enqueue('email.late', {}, { delayMs: 400 });
    await until(() => at.length === 1);
    expect(at[0]! - t0).toBeGreaterThanOrEqual(350);
  });

  it('retries a failing handler with backoff until it succeeds', async () => {
    const j = make(`t-${randomUUID()}`, { attempts: 4 });
    let calls = 0;
    j.handle('email.flaky', async () => { if (++calls < 3) throw new Error('boom'); });
    await boot(j);
    await j.enqueue('email.flaky', {});
    await until(() => calls === 3);
    await sleep(300);
    expect(calls).toBe(3);
  });

  it('reports a job once, after its last attempt, and keeps it as a failed job', async () => {
    const failures: Array<{ name: string; message: string }> = [];
    const j = make(`t-${randomUUID()}`, { attempts: 2, onFinalFailure: ({ name, error }) => failures.push({ name, message: error.message }) });
    let calls = 0;
    j.handle('email.dead', async () => { calls++; throw new Error('always'); });
    await boot(j);
    await j.enqueue('email.dead', {});
    await until(() => failures.length === 1);
    expect(calls).toBe(2);
    expect(failures[0]).toEqual({ name: 'email.dead', message: 'always' });
    const q = (j as unknown as { queue(n: string): { getFailedCount(): Promise<number> } }).queue('email.dead');
    expect(await q.getFailedCount()).toBe(1);
  });

  it('adds a job with the same id once while it waits, and accepts the id again after it ran', async () => {
    const j = make(`t-${randomUUID()}`);
    let runs = 0;
    j.handle('statements.kick', async () => void runs++);
    await boot(j);
    await j.enqueue('statements.kick', {}, { delayMs: 300, jobId: 'kick' });
    await j.enqueue('statements.kick', {}, { delayMs: 300, jobId: 'kick' });
    await until(() => runs === 1);
    await sleep(400);
    expect(runs).toBe(1);
    await j.enqueue('statements.kick', {}, { delayMs: 0, jobId: 'kick' });
    await until(() => runs === 2);
  });

  it('applies the per-queue rate limit across the queue', async () => {
    const j = make(`t-${randomUUID()}`, { limiters: { vorxos: { max: 2, duration: 1500 } } });
    let runs = 0;
    j.handle('vorxos.create', async () => void runs++);
    await boot(j);
    for (let i = 0; i < 5; i++) await j.enqueue('vorxos.create', { i });
    await until(() => runs >= 2);
    await sleep(500);
    expect(runs).toBe(2); // the rest waits for the next window
    await until(() => runs === 4, 5000);
  });

  it('runs jobs of a queue one at a time when its concurrency is 1', async () => {
    const j = make(`t-${randomUUID()}`, { concurrency: { statements: 1 } });
    let active = 0; let maxActive = 0; let done = 0;
    j.handle('statements.run', async () => { active++; maxActive = Math.max(maxActive, active); await sleep(60); active--; done++; });
    await boot(j);
    for (let i = 0; i < 4; i++) await j.enqueue('statements.run', {});
    await until(() => done === 4);
    expect(maxActive).toBe(1);
  });
});
