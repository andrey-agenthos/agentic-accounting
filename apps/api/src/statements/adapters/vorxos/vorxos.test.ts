import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { VorxosOcrProvider } from '../../../documents/adapters/vorxos-ocr';
import { MemoryStorage } from '../storage';
import { ProviderRejectedError } from '../../ports';
import { VorxosClient } from './client';
import { toMoney, toOcrOutcome, toParserJob, type RawJob } from './contract';
import { VorxosParser } from './parser';
import { registerVorxosWebhook } from './webhook';

/** Local fake VorxOS: an HTTP server on 127.0.0.1. Nothing here touches the network. */
type Hit = { method: string; url: string; headers: IncomingMessage['headers']; body: string };
let server: Server, base: string;
let hits: Hit[], jobs: Map<string, RawJob>, script: ((hit: Hit, res: ServerResponse) => boolean)[];

const STATEMENT_DATA = {
  header: { bank_name: 'Nova banka', account_number: '555-000-0012345-67', iban: null, statement_number: '3/2026', period_from: '2026-03-01', period_to: '2026-03-31', currency: 'BAM', opening_balance: '1000.00', closing_balance: 1200.5, total_in: '300.50', total_out: null },
  warnings: [{ code: 'LOW_CONFIDENCE', row: 2, detail: 'amount' }],
  rows: [
    { date: '2026-03-02', amount: '300.50', description: 'Uplata po fakturi 001/2026', counterparty_name: 'Drina Trade d.o.o.', reference: '123456', bank_reference: 'B1', balance: '1300.50' },
    { date: '2026-03-30', amount: -100, description: 'Naknada', counterparty_name: 'Banka', fee: '6', balance: 1200.5 },
  ],
};

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const hit = { method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(chunks).toString() };
      hits.push(hit);
      const scripted = script.shift();
      if (scripted?.(hit, res)) return;
      res.setHeader('content-type', 'application/json');
      if (req.method === 'POST' && req.url === '/v1/jobs') {
        const id = `job-${hits.length}`;
        const kind = (JSON.parse(hit.body) as { document_type: string }).document_type;
        jobs.set(id, { id, status: 'QUEUED', document_type: kind, documents: [] });
        return void res.writeHead(202).end(JSON.stringify({ id, status: 'QUEUED' }));
      }
      const m = /^\/v1\/jobs\/(.+)$/.exec(req.url!);
      const job = m && jobs.get(m[1]!);
      if (!job) return void res.writeHead(404).end('{}');
      res.writeHead(200).end(JSON.stringify(job));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { hits = []; jobs = new Map(); script = []; });

const SECRET = 'webhook-secret-0123456789';
const sleeps: number[] = [];
const client = (over: Partial<ConstructorParameters<typeof VorxosClient>[0]> = {}) =>
  new VorxosClient({ baseUrl: base, apiKey: 'key-1', webhookSecret: SECRET, webhookUrl: 'https://api.example.test/api/webhooks/vorxos', sleep: async (ms) => void sleeps.push(ms), baseDelayMs: 10, ...over });
const sign = (body: string, t = Math.floor(Date.now() / 1000), secret = SECRET) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

describe('contract mapping (the assumed VorxOS shape)', () => {
  it('normalizes money without floats and refuses lossy values', () => {
    expect(toMoney('6')).toBe('6.00');
    expect(toMoney(-100)).toBe('-100.00');
    expect(toMoney('12.5')).toBe('12.50');
    expect(() => toMoney('1.005')).toThrow();
    expect(() => toMoney('abc')).toThrow();
  });

  it('maps a statement job to ParsedStatement, skipping SPLIT containers', () => {
    const job: RawJob = { id: 'j', status: 'COMPLETED', documents: [{ id: 'c', status: 'SPLIT' }, { id: 'd', status: 'COMPLETED', data: STATEMENT_DATA }] };
    const r = toParserJob(job);
    expect(r.status).toBe('COMPLETED');
    if (r.status !== 'COMPLETED') return;
    const [s] = r.statements;
    expect(r.statements).toHaveLength(1);
    expect(s).toMatchObject({ account_number: '555-000-0012345-67', closing_balance: '1200.50', total_in: '300.50', total_out: '100.00', currency: 'BAM' });
    expect(s!.lines.map((l) => [l.amount, l.fee, l.balance_after])).toEqual([['300.50', null, '1300.50'], ['-100.00', '6.00', '1200.50']]);
    expect(s!.warnings).toEqual([{ code: 'LOW_CONFIDENCE', row: 2, detail: 'amount' }]);
  });

  it('maps queue, failures, partial failure and a payload outside the contract', () => {
    expect(toParserJob({ id: 'j', status: 'QUEUED', queue_position: 3, eta_seconds: 40, documents: [] })).toEqual({ status: 'QUEUED', queuePosition: 3, etaSeconds: 40 });
    expect(toParserJob({ id: 'j', status: 'TRIAGING', documents: [] })).toEqual({ status: 'PROCESSING' });
    expect(toParserJob({ id: 'j', status: 'FAILED', failure_reason: 'PASSWORD_PROTECTED', documents: [] })).toEqual({ status: 'FAILED', reason: 'PASSWORD_PROTECTED' });
    expect(toParserJob({ id: 'j', status: 'FAILED', documents: [{ status: 'FAILED', failure_reason: 'INSUFFICIENT_CREDITS' }] })).toEqual({ status: 'FAILED', reason: 'INSUFFICIENT_CREDITS' });
    expect(toParserJob({ id: 'j', status: 'FAILED', failure_reason: 'WEIRD', documents: [] })).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
    expect(toParserJob({ id: 'j', status: 'CANCELLED', documents: [] }).status).toBe('CANCELLED');
    const partial = toParserJob({ id: 'j', status: 'PARTIALLY_FAILED', documents: [{ status: 'FAILED', failure_reason: 'NO_CONTENT' }, { status: 'NEEDS_REVIEW', data: STATEMENT_DATA }] });
    expect(partial.status === 'COMPLETED' && partial.statements.length).toBe(1);
    expect(toParserJob({ id: 'j', status: 'COMPLETED', documents: [{ status: 'COMPLETED', data: { nope: true } }] })).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
    expect(toParserJob({ id: 'j', status: 'COMPLETED', documents: [] })).toEqual({ status: 'COMPLETED', statements: [] });
  });

  it('maps an invoice job to extracted fields with translated confidence keys', () => {
    const o = toOcrOutcome({ id: 'j', status: 'COMPLETED', documents: [{ status: 'COMPLETED', data: {
      document_kind: 'INVOICE_RECEIVED', number: '77/26', issue_date: '2026-11-03', due_date: '2026-12-03', currency: 'BAM', total: '117.00', vat_amount: 17,
      counterparty: { name: 'Primjer Net d.o.o.', tax_id: '4400000000001' }, items: [{ description: 'Usluge', quantity: 1, unit_price: '100.00', amount: '100.00' }],
      confidence: { total: 0.97, issue_date: 0.5, 'counterparty.name': 0.9, unknown_field: 1 },
    } }] });
    expect(o.status).toBe('COMPLETED');
    if (o.status !== 'COMPLETED') return;
    expect(o.detected).toBe('SUPPLIER_BILL');
    expect(o.fields).toMatchObject({ number: '77/26', issued_at: '2026-11-03', total: '117.00', vat_amount: '17.00', counterparty_name: 'Primjer Net d.o.o.', counterparty_address: null });
    expect(o.confidence).toEqual({ total: 0.97, issued_at: 0.5, counterparty_name: 0.9 });
    expect(o.lines).toEqual([{ description: 'Usluge', quantity: '1', unit_price: '100.00', amount: '100.00' }]);
    expect(toOcrOutcome({ id: 'j', status: 'FAILED', failure_reason: 'PASSWORD_PROTECTED', documents: [] })).toEqual({ status: 'FAILED', reason: 'FILE_CORRUPTED' });
    expect(toOcrOutcome({ id: 'j', status: 'PROCESSING', documents: [] })).toEqual({ status: 'PENDING' });
  });
});

describe('VorxosParser over HTTP', () => {
  const storage = new MemoryStorage('s'.repeat(32), 'https://files.example.test');
  const bytes = new Uint8Array([1, 2, 3]);

  it('creates a job from a signed URL with auth, idempotency key and webhook URL; then polls to the result', async () => {
    const parser = new VorxosParser(client(), storage, 'https://api.example.test');
    const { jobId } = await parser.createJob({ fileName: 'mart.pdf', bytes, idempotencyKey: 'sp1:up1', storageKey: 'f/s/statements/2026-03/a.pdf' });
    const create = hits[0]!;
    expect(create.headers.authorization).toBe('Bearer key-1');
    expect(create.headers['idempotency-key']).toBe('sp1:up1');
    const body = JSON.parse(create.body) as Record<string, string>;
    expect(body).toMatchObject({ document_type: 'BANK_STATEMENT', file_name: 'mart.pdf', webhook_url: 'https://api.example.test/api/webhooks/vorxos' });
    expect(body['source_url']).toMatch(/^https:\/\/files\.example\.test\/api\/storage\?key=/);
    expect(body['file_base64']).toBeUndefined();

    expect(await parser.getJob(jobId)).toEqual({ status: 'QUEUED' });
    jobs.set(jobId, { id: jobId, status: 'COMPLETED', documents: [{ status: 'COMPLETED', data: STATEMENT_DATA }] });
    expect((await parser.getJob(jobId)).status).toBe('COMPLETED');
  });

  it('on a localhost API sends no webhook URL and inlines the file (VorxOS cannot reach a dev machine); results are polled', async () => {
    const local = 'http://localhost:3000';
    const parser = new VorxosParser(client({ webhookUrl: `${local}/api/webhooks/vorxos` }), new MemoryStorage('s'.repeat(32), ''), local);
    await parser.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k', storageKey: 'f/s/statements/2026-03/a.pdf' });
    const body = JSON.parse(hits[0]!.body) as Record<string, string>;
    expect(body['webhook_url']).toBeUndefined();
    expect(body['source_url']).toBeUndefined();
    expect(body['file_base64']).toBe(Buffer.from(bytes).toString('base64'));
  });

  it('on a localhost API still sends a public signed URL (R2) as a URL', async () => {
    const local = 'http://localhost:3000';
    const parser = new VorxosParser(client({ webhookUrl: `${local}/api/webhooks/vorxos` }), new MemoryStorage('s'.repeat(32), 'https://files.example.test'), local);
    await parser.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k', storageKey: 'f/s/statements/2026-03/a.pdf' });
    const body = JSON.parse(hits[0]!.body) as Record<string, string>;
    expect(body['source_url']).toMatch(/^https:\/\/files\.example\.test\//);
    expect(body['file_base64']).toBeUndefined();
  });

  it('inlines bytes when there is no storage key, and resolves relative signed URLs against the public API URL', async () => {
    const parser = new VorxosParser(client(), new MemoryStorage('s'.repeat(32), ''), 'https://api.example.test/');
    await parser.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' });
    expect((JSON.parse(hits[0]!.body) as { file_base64: string }).file_base64).toBe('AQID');
    await parser.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k2', storageKey: 'x/y.pdf' });
    expect((JSON.parse(hits[1]!.body) as { source_url: string }).source_url).toMatch(/^https:\/\/api\.example\.test\/api\/storage\?/);
  });

  it('retries 5xx, 429 (honouring Retry-After) and dropped connections with backoff, then succeeds', async () => {
    sleeps.length = 0;
    script.push((_h, res) => (res.writeHead(503).end(), true));
    script.push((_h, res) => (res.writeHead(429, { 'retry-after': '2' }).end(), true));
    script.push((_h, res) => (res.socket?.destroy(), true)); // dropped connection
    const parser = new VorxosParser(client(), storage, 'https://api.example.test');
    const { jobId } = await parser.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'same-key' });
    expect(jobId).toBeTruthy();
    expect(hits.map((h) => h.headers['idempotency-key'])).toEqual(['same-key', 'same-key', 'same-key', 'same-key']);
    expect(sleeps[1]).toBe(2000);
    expect(sleeps[0]).toBeLessThan(100);
  });

  it('gives up after max attempts on persistent 5xx', async () => {
    for (let i = 0; i < 4; i++) script.push((_h, res) => (res.writeHead(500).end(), true));
    await expect(new VorxosParser(client({ maxAttempts: 3 }), storage, 'https://x').createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toThrow(/HTTP 500/);
    expect(hits).toHaveLength(3);
  });

  it('maps 402 and 413 to provider rejections without retrying, and a 401 to a plain error', async () => {
    script.push((_h, res) => (res.writeHead(402).end('{}'), true));
    const p = new VorxosParser(client(), storage, 'https://x');
    await expect(p.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toMatchObject({ reason: 'INSUFFICIENT_CREDITS' });
    script.push((_h, res) => (res.writeHead(413).end('{}'), true));
    await expect(p.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toBeInstanceOf(ProviderRejectedError);
    script.push((_h, res) => (res.writeHead(422).end(JSON.stringify({ error: { code: 'PAGE_LIMIT_EXCEEDED' } })), true));
    await expect(p.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toMatchObject({ reason: 'PAGE_LIMIT_EXCEEDED' });
    script.push((_h, res) => (res.writeHead(401).end('nope'), true));
    await expect(p.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toThrow(/HTTP 401/);
    expect(hits).toHaveLength(4);
  });

  it('fails an unknown job (404) instead of polling forever', async () => {
    expect(await new VorxosParser(client(), storage, 'https://x').getJob('missing')).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
  });
});

describe('webhook', () => {
  async function app(onJob: (id: string) => void = () => {}) {
    const c = client();
    const f = Fastify();
    registerVorxosWebhook(f, c, onJob);
    await f.ready();
    return { f, c };
  }
  // VorxOS's real headers and body: `X-Extract-Signature`, and the job resource under `data.job`.
  const post = (f: ReturnType<typeof Fastify>, body: string, signature?: string, header = 'x-extract-signature') =>
    f.inject({ method: 'POST', url: '/api/webhooks/vorxos', headers: { 'content-type': 'application/json', ...(signature ? { [header]: signature } : {}) }, payload: body });
  const event = (type: string, jobId: string) => JSON.stringify({ id: 'evt_1', type, created_at: '2026-12-21T12:00:00Z', environment: 'LIVE', data: { job: { id: jobId, status: 'COMPLETED' } } });

  it('rejects missing, wrong, tampered and stale signatures', async () => {
    const { f } = await app();
    const body = event('JOB_COMPLETED', 'j1');
    expect((await post(f, body)).statusCode).toBe(401);
    expect((await post(f, body, sign(body, undefined, 'another-secret-0123456789'))).statusCode).toBe(401);
    expect((await post(f, body + ' ', sign(body))).statusCode).toBe(401);
    expect((await post(f, body, sign(body, Math.floor(Date.now() / 1000) - 3600))).statusCode).toBe(401);
    expect(hits).toHaveLength(0);
  });

  it('accepts a signed event, re-reads the job, serves it once to the poller and is idempotent', async () => {
    const seen: string[] = [];
    const { f, c } = await app((id) => seen.push(id));
    jobs.set('j1', { id: 'j1', status: 'COMPLETED', documents: [{ status: 'COMPLETED', data: STATEMENT_DATA }] });
    const body = event('JOB_COMPLETED', 'j1');
    expect((await post(f, body, sign(body))).statusCode).toBe(200);
    expect((await post(f, body, sign(body))).statusCode).toBe(200); // duplicate delivery
    await new Promise((r) => setTimeout(r, 100));
    expect(seen).toEqual(['j1', 'j1']);
    const before = hits.length;
    expect((await c.getJob('j1')).status).toBe('COMPLETED'); // from memory
    expect(hits).toHaveLength(before);
    expect((await c.getJob('j1')).status).toBe('COMPLETED'); // cache spent: back to polling
    expect(hits).toHaveLength(before + 1);
  });

  it('still accepts the legacy X-Vorxos-Signature header and a top-level job_id', async () => {
    const seen: string[] = [];
    const { f } = await app((id) => seen.push(id));
    jobs.set('j2', { id: 'j2', status: 'COMPLETED', documents: [{ status: 'COMPLETED', data: STATEMENT_DATA }] });
    const body = JSON.stringify({ event: 'job.completed', job_id: 'j2' });
    expect((await post(f, body, sign(body), 'x-vorxos-signature')).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 100));
    expect(seen).toEqual(['j2']);
  });

  it('reads the job of a document event (data.job_id)', async () => {
    const seen: string[] = [];
    const { f } = await app((id) => seen.push(id));
    jobs.set('j3', { id: 'j3', status: 'COMPLETED', documents: [{ status: 'COMPLETED', data: STATEMENT_DATA }] });
    const body = JSON.stringify({ id: 'evt_2', type: 'DOCUMENT_NEEDS_REVIEW', data: { document: { id: 'd1' }, job_id: 'j3' } });
    expect((await post(f, body, sign(body))).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 100));
    expect(seen).toEqual(['j3']);
  });

  it('acknowledges a signed event without a job (PING) and does nothing; bad JSON is a 400', async () => {
    const seen: string[] = [];
    const { f } = await app((id) => seen.push(id));
    const ping = JSON.stringify({ id: 'evt_3', type: 'PING', data: {} });
    const res = await post(f, ping, sign(ping));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, ignored: true });
    const bad = '{not json';
    expect((await post(f, bad, sign(bad))).statusCode).toBe(400);
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual([]);
  });
});

describe('VorxosOcrProvider', () => {
  const storage = new MemoryStorage('s'.repeat(32), 'https://files.example.test');
  const invoice = { document_kind: 'INVOICE_RECEIVED', number: '1/26', issue_date: '2026-11-03', currency: 'BAM', total: '50.00', counterparty: { name: 'Primjer Net d.o.o.' }, items: [], confidence: { total: 0.9 } };
  const input = { kind: 'SUPPLIER_BILL' as const, fileName: 'r.pdf', mime: 'application/pdf' as const, bytes: new Uint8Array([1]), idempotencyKey: 'sp:doc', storageKey: 'k/r.pdf' };

  it('creates an INVOICE_RECEIVED job and waits through QUEUED/PROCESSING to the fields', async () => {
    const polls: string[] = ['QUEUED', 'PROCESSING'];
    script.push(() => false); // create
    const ocr = new VorxosOcrProvider(client(), storage, 'https://api.example.test', { pollMs: 1, sleep: async () => { const id = [...jobs.keys()][0]!; const s = polls.shift(); jobs.set(id, s ? { id, status: s, documents: [] } : { id, status: 'COMPLETED', documents: [{ status: 'COMPLETED', data: invoice }] }); } });
    const job = await ocr.extract(input);
    expect(JSON.parse(hits[0]!.body)).toMatchObject({ document_type: 'INVOICE_RECEIVED' });
    expect(job.status).toBe('COMPLETED');
    if (job.status === 'COMPLETED') expect(job.result).toMatchObject({ detected_kind: 'SUPPLIER_BILL', fields: { total: '50.00', number: '1/26' }, confidence: { total: 0.9 } });
  });

  it('reports a provider failure and out-of-credits as failed scans, and throws on transport errors', async () => {
    const ocr = new VorxosOcrProvider(client({ maxAttempts: 1 }), storage, 'https://x', { pollMs: 1, sleep: async () => {} });
    script.push((_h, res) => (res.writeHead(402).end('{}'), true));
    expect(await ocr.extract(input)).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
    script.push(() => false, (_h, res) => (res.writeHead(200).end(JSON.stringify({ id: 'job-2', status: 'FAILED', failure_reason: 'NO_CONTENT', documents: [] })), true));
    expect(await ocr.extract(input)).toEqual({ status: 'FAILED', reason: 'NO_CONTENT' });
    script.push((_h, res) => (res.writeHead(500).end(), true));
    await expect(ocr.extract(input)).rejects.toThrow(/HTTP 500/);
  });
});
