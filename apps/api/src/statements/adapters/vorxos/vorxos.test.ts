import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { VorxosOcrProvider } from '../../../documents/adapters/vorxos-ocr';
import { ProviderRejectedError } from '../../ports';
import { VorxosClient } from './client';
import { toEmailJob, toMoney, toOcrOutcome, toParserJob, type RawDocument, type RawJob } from './contract';
import { VorxosDuplicates } from './duplicates';
import { VorxosParser, mimeOf } from './parser';
import { registerVorxosWebhook } from './webhook';

/**
 * Local fake VorxOS: an HTTP server on 127.0.0.1 that answers in the shapes of the `vorxos-services` code (job without
 * documents, results in their own paged call). Nothing here touches the network.
 */
type Hit = { method: string; url: string; headers: IncomingMessage['headers']; body: string };
type Item = { document: Record<string, unknown> & { id: string; status: string }; result: Record<string, unknown> | null };
type FakeJob = { id: string; status: string; document_type: string | null; items: Item[] };
let server: Server, base: string, pageSize: number;
let hits: Hit[], jobs: Map<string, FakeJob>, script: ((hit: Hit, res: ServerResponse) => boolean)[];

/** `data` of a real ProCredit statement as VorxOS returns it (parser `procredit-v1`), with made-up names and numbers. */
const STATEMENT_DATA = {
  currency: 'BAM', bank_name: 'ProCredit Bank d.d. Sarajevo', period_start: '2026-12-01', period_end: '2026-12-01', account_iban: 'BA391940000000000106', account_number: '1940000000000106',
  account_holder: 'PRIMJER SP', opening_balance: 67.39, closing_balance: 305.97, total_debits: 61.42, total_credits: 300, statement_number: '196/2026', transaction_count: 3,
  transactions: [
    { fee: 0, date: '2026-12-01', amount: -52.39, currency: null, reference: null, value_date: null, description: 'Kupovina putem POS terminala', balance_after: null, counterparty_iban: null, counterparty_name: 'PRIMJER SP' },
    { fee: 1.5, date: '2026-12-01', amount: -9.03, currency: null, reference: null, value_date: null, description: 'Kupovina', balance_after: null, counterparty_iban: null, counterparty_name: null },
    { fee: null, date: '2026-12-01', amount: 300, currency: null, reference: '123', value_date: '2026-12-02', description: 'Uplata', balance_after: 305.97, counterparty_iban: 'BA391290000000000001', counterparty_name: 'Drina Trade d.o.o.' },
  ],
};
const INVOICE_DATA = {
  invoice_type: 'INVOICE', invoice_number: '77/26', issue_date: '2026-11-03', due_date: '2026-12-03', currency: 'BAM', subtotal: 100, tax_total: 17, total: 117, amount_due: 117, payment_reference: '77-26',
  seller_name: 'Primjer Net d.o.o.', seller_address: 'Ulica 1, Banja Luka', seller_tax_id: '4400000000001', seller_vat_id: '400000000001', buyer_name: 'SP Kupac', buyer_address: null, buyer_tax_id: null, buyer_vat_id: '400000000002',
  tax_lines: [{ rate: 17, base: 100, amount: 17 }], payment_accounts: [{ bank_name: 'Banka', account_number: '1940000000000999', iban: null }],
  line_items: [{ description: 'Usluge', quantity: 3, unit_price: 33.3333, net_amount: 100, gross_amount: 117 }, { description: 'Popust', quantity: 1, unit_price: -5, net_amount: -5, gross_amount: null }],
};
const item = (status: string, data: unknown, over: { type?: string | null; schema?: string; warnings?: unknown[]; confidence?: number | null; failure?: string; id?: string } = {}): Item => ({
  document: { id: over.id ?? 'doc-1', object: 'document', status, document_type: over.type ?? null, failure: over.failure ? { code: over.failure, message: 'x', retryable: false, attempt_count: 1 } : null },
  result: data === undefined ? null : { object: 'extraction_result', schema: { id: over.schema ?? 'sys_bank_statement_v1', version: 1 }, confidence: over.confidence ?? null, warnings: over.warnings ?? [], data },
});
const put = (id: string, status: string, items: Item[] = [], type: string | null = 'BANK_STATEMENT') => jobs.set(id, { id, status, document_type: type, items });

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const hit = { method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(chunks).toString('latin1') };
      hits.push(hit);
      const scripted = script.shift();
      if (scripted?.(hit, res)) return;
      res.setHeader('content-type', 'application/json');
      if (req.method === 'POST' && req.url === '/v1/jobs') {
        const id = `job-${hits.length}`;
        put(id, 'QUEUED', [], /name="document_type"\r\n\r\n(\w+)/.exec(hit.body)![1]!);
        return void res.writeHead(202).end(JSON.stringify({ id, object: 'job', status: 'QUEUED' }));
      }
      const url = new URL(req.url!, 'http://x');
      const doc = /^\/v1\/documents\/([^/]+)$/.exec(url.pathname);
      if (doc && req.method === 'DELETE') {
        const holder = [...jobs.values()].find((j) => j.items.some((i) => i.document.id === doc[1]));
        if (holder) { holder.items = holder.items.filter((i) => i.document.id !== doc[1]); return void res.writeHead(204).end(); }
      }
      const m = /^\/v1\/jobs\/([^/]+)(\/results|\/documents)?$/.exec(url.pathname);
      const job = m && jobs.get(m[1]!);
      if (!job) return void res.writeHead(404).end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Job not found.' } }));
      if (req.method === 'DELETE') { jobs.delete(job.id); return void res.writeHead(204).end(); }
      const skipped = job.items.filter((i) => i.document.status === 'SKIPPED');
      if (!m[2]) return void res.writeHead(200).end(JSON.stringify({ id: job.id, object: 'job', status: job.status, document_type: job.document_type, document_count: job.items.length, skipped_count: skipped.length }));
      if (m[2] === '/documents') return void res.writeHead(200).end(JSON.stringify({ data: skipped.map((i) => i.document), next_cursor: null, has_more: false }));
      const all = job.items.filter((i) => i.document.status !== 'SKIPPED' && (i.document.status !== 'FAILED' || url.searchParams.get('include_failed') === 'true'));
      const from = Number(url.searchParams.get('cursor') ?? 0);
      const next = from + pageSize < all.length ? String(from + pageSize) : null;
      res.writeHead(200).end(JSON.stringify({ data: all.slice(from, from + pageSize), next_cursor: next, has_more: next !== null }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { hits = []; jobs = new Map(); script = []; pageSize = 200; });

const SECRET = 'webhook-secret-0123456789';
const sleeps: number[] = [];
const client = (over: Partial<ConstructorParameters<typeof VorxosClient>[0]> = {}) =>
  new VorxosClient({ baseUrl: base, apiKey: 'key-1', webhookSecret: SECRET, sleep: async (ms) => void sleeps.push(ms), baseDelayMs: 10, ...over });
const sign = (body: string, t = Math.floor(Date.now() / 1000), secret = SECRET) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

const doc = (status: string, data?: unknown, over: Partial<RawDocument> = {}): RawDocument => ({ id: 'd', status, type: 'BANK_STATEMENT', failure: null, confidence: null, warnings: [], ...(data === undefined ? {} : { data }), ...over });
const jobOf = (status: string, ...documents: RawDocument[]): RawJob => ({ id: 'j', status, documents });

describe('contract mapping (the real VorxOS shape)', () => {
  it('normalizes money without floats and refuses lossy values', () => {
    expect(toMoney('6')).toBe('6.00');
    expect(toMoney(-100)).toBe('-100.00');
    expect(toMoney('12.5')).toBe('12.50');
    expect(() => toMoney('1.005')).toThrow();
    expect(() => toMoney('abc')).toThrow();
  });

  it('maps a statement to ParsedStatement', () => {
    const r = toParserJob(jobOf('COMPLETED', doc('COMPLETED', STATEMENT_DATA, { warnings: [{ path: '/transactions/1/amount', code: 'LOW_CONFIDENCE' }, { path: '/closing_balance', code: 'MISREAD_FIXED' }] })));
    if (r.status !== 'COMPLETED') throw new Error(r.status);
    const [s] = r.statements;
    expect(s).toMatchObject({ account_number: '1940000000000106', iban: 'BA391940000000000106', statement_number: '196/2026', period_from: '2026-12-01', period_to: '2026-12-01', opening_balance: '67.39', closing_balance: '305.97', total_in: '300.00', total_out: '61.42', currency: 'BAM' });
    expect(s!.lines.map((l) => [l.amount, l.fee, l.balance_after, l.counterparty_account, l.value_date])).toEqual([['-52.39', null, null, null, null], ['-9.03', '1.50', null, null, null], ['300.00', null, '305.97', 'BA391290000000000001', '2026-12-02']]);
    expect(s!.warnings).toEqual([{ code: 'LOW_CONFIDENCE', row: 2, detail: '2026-12-01 · -9.03' }, { code: 'MISREAD_FIXED', row: null, detail: null, resolved: true }]);
  });

  it('takes the account number out of a BiH IBAN and works out a balance that is not printed', () => {
    const r = toParserJob(jobOf('COMPLETED', doc('COMPLETED', { ...STATEMENT_DATA, account_number: null, account_iban: 'BA39 1940 0000 0000 0106', opening_balance: null, total_debits: null, total_credits: null })));
    expect(r).toMatchObject({ status: 'COMPLETED', statements: [{ account_number: '1940000000000106', opening_balance: '67.39', closing_balance: '305.97', total_in: '300.00', total_out: '61.42', warnings: [{ code: 'LOW_CONFIDENCE' }] }] });
  });

  it('maps running, failed, cancelled and partly failed jobs, and reports a payload it cannot use', () => {
    const problems: string[] = [];
    const seen = (_id: string, p: string) => void problems.push(p);
    expect(toParserJob(jobOf('QUEUED'))).toEqual({ status: 'QUEUED' });
    expect(toParserJob(jobOf('PROCESSING'))).toEqual({ status: 'PROCESSING' });
    expect(toParserJob(jobOf('FAILED', doc('FAILED', undefined, { failure: 'PASSWORD_PROTECTED' })))).toEqual({ status: 'FAILED', reason: 'PASSWORD_PROTECTED' });
    expect(toParserJob(jobOf('FAILED', doc('SKIPPED', undefined, { failure: 'INSUFFICIENT_CREDITS' })))).toEqual({ status: 'FAILED', reason: 'INSUFFICIENT_CREDITS' });
    expect(toParserJob(jobOf('FAILED', doc('FAILED', undefined, { failure: 'LLM_ERROR' })))).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
    expect(toParserJob(jobOf('CANCELLED')).status).toBe('CANCELLED');
    expect(toParserJob(jobOf('PARTIALLY_FAILED', doc('FAILED', undefined, { failure: 'NO_CONTENT' }), doc('NEEDS_REVIEW', STATEMENT_DATA)))).toMatchObject({ status: 'COMPLETED', statements: [{}] });
    expect(toParserJob(jobOf('COMPLETED'))).toEqual({ status: 'COMPLETED', statements: [] });
    expect(problems).toEqual([]);
    expect(toParserJob(jobOf('COMPLETED', doc('COMPLETED', { nope: true })), seen)).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
    expect(problems[0]).toContain('period_start');
  });

  it('email jobs: other documents are counted, a bank statement we cannot use is a failure and never "no statement"', () => {
    const invoice = doc('COMPLETED', INVOICE_DATA, { type: 'INCOMING_INVOICE' });
    expect(toEmailJob(jobOf('PROCESSING'))).toEqual({ status: 'RUNNING' });
    expect(toEmailJob(jobOf('COMPLETED', doc('COMPLETED', STATEMENT_DATA), invoice))).toMatchObject({ status: 'DONE', statements: [{ statement_number: '196/2026' }], otherDocuments: 1, failedDocuments: 0 });
    expect(toEmailJob(jobOf('COMPLETED', invoice))).toMatchObject({ status: 'DONE', statements: [], otherDocuments: 1 });
    expect(toEmailJob(jobOf('COMPLETED', doc('COMPLETED', { nope: true }), invoice))).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
    expect(toEmailJob(jobOf('PARTIALLY_FAILED', doc('COMPLETED', STATEMENT_DATA), doc('FAILED', undefined, { failure: 'FILE_CORRUPTED' })))).toMatchObject({ status: 'DONE', failedDocuments: 1 });
    expect(toEmailJob(jobOf('FAILED', doc('FAILED', undefined, { failure: 'PASSWORD_PROTECTED' })))).toEqual({ status: 'FAILED', reason: 'PASSWORD_PROTECTED' });
    expect(toEmailJob(jobOf('COMPLETED'))).toEqual({ status: 'FAILED', reason: 'NO_CONTENT' });
  });

  it('maps an invoice to extracted fields: the seller of a bill, the buyer of an issued invoice', () => {
    const job = jobOf('COMPLETED', doc('COMPLETED', INVOICE_DATA, { type: 'INCOMING_INVOICE', confidence: 0.7 }));
    const o = toOcrOutcome(job, 'SUPPLIER_BILL');
    if (o.status !== 'COMPLETED') throw new Error(o.status);
    expect(o.fields).toMatchObject({ number: '77/26', issued_at: '2026-11-03', due_at: '2026-12-03', total: '117.00', vat_amount: '17.00', counterparty_name: 'Primjer Net d.o.o.', counterparty_tax_id: '4400000000001', counterparty_account: '1940000000000999' });
    expect(o.confidence).toEqual({ total: 0.7 });
    expect(o.lines).toEqual([{ description: 'Usluge', quantity: '3', unit_price: '33.33', amount: '117.00' }]);
    expect(toOcrOutcome(job, 'ISSUED_INVOICE')).toMatchObject({ fields: { counterparty_name: 'SP Kupac', counterparty_tax_id: '400000000002', counterparty_account: null } });
    expect(toOcrOutcome(jobOf('FAILED', doc('FAILED', undefined, { failure: 'PASSWORD_PROTECTED' })), 'SUPPLIER_BILL')).toEqual({ status: 'FAILED', reason: 'FILE_CORRUPTED' });
    expect(toOcrOutcome(jobOf('COMPLETED', doc('NEEDS_REVIEW', INVOICE_DATA, { warnings: [{ path: '', code: 'WRONG_DOCUMENT_TYPE' }] })), 'SUPPLIER_BILL')).toEqual({ status: 'FAILED', reason: 'WRONG_DOCUMENT_TYPE' });
    expect(toOcrOutcome(jobOf('PROCESSING'), 'SUPPLIER_BILL')).toEqual({ status: 'PENDING' });
  });
});

describe('VorxosParser over HTTP', () => {
  const bytes = new Uint8Array(Buffer.from('%PDF-1.7 test'));

  it('creates a job with the file, auth and idempotency key; then polls to the result', async () => {
    const parser = new VorxosParser(client());
    const { jobId } = await parser.createJob({ fileName: 'decembar.pdf', bytes, idempotencyKey: 'sp1:up1' });
    const create = hits[0]!;
    expect(create.headers.authorization).toBe('Bearer key-1');
    expect(create.headers['idempotency-key']).toBe('sp1:up1');
    expect(create.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(create.body).toMatch(/name="document_type"\r\n\r\nBANK_STATEMENT/);
    expect(create.body).toMatch(/filename="decembar.pdf"\r\nContent-Type: application\/pdf\r\n\r\n%PDF-1.7 test/);

    expect(await parser.getJob(jobId)).toEqual({ status: 'QUEUED' });
    put(jobId, 'COMPLETED', [item('COMPLETED', STATEMENT_DATA)]);
    expect(await parser.getJob(jobId)).toMatchObject({ status: 'COMPLETED', statements: [{ statement_number: '196/2026' }] });
  });

  it('reads an email job: classified documents over several pages, failed and skipped ones included', async () => {
    pageSize = 1;
    put('mail', 'PARTIALLY_FAILED', [
      item('COMPLETED', STATEMENT_DATA, { type: 'BANK_STATEMENT' }), item('COMPLETED', INVOICE_DATA, { type: 'INCOMING_INVOICE', schema: 'sys_incoming_invoice_v1' }),
      item('FAILED', undefined, { failure: 'FILE_CORRUPTED' }), item('SKIPPED', undefined, { failure: 'INSUFFICIENT_CREDITS' }),
    ], null);
    expect(await new VorxosParser(client()).getEmailJob('mail')).toMatchObject({ status: 'DONE', statements: [{ account_number: '1940000000000106' }], otherDocuments: 1, failedDocuments: 2 });
    expect(hits.filter((h) => h.url.includes('/results'))).toHaveLength(3);
  });

  it('deletes a whole job, and takes one that is gone as deleted', async () => {
    put('job-del', 'COMPLETED', [item('COMPLETED', STATEMENT_DATA)]);
    const p = new VorxosParser(client());
    await p.deleteStatements('job-del', 'ALL');
    expect(hits.at(-1)).toMatchObject({ method: 'DELETE', url: '/v1/jobs/job-del?purge=true' });
    expect(jobs.has('job-del')).toBe(false);
    await p.deleteStatements('job-del', 'ALL');
    await p.deleteStatements('job-del', []);
  });

  it('deletes only the given statements of an email job, and the job with the last thing in it', async () => {
    const other = { ...STATEMENT_DATA, account_number: '1940000000000999', account_iban: null };
    put('job-mail', 'COMPLETED', [
      item('COMPLETED', STATEMENT_DATA, { id: 'd-1', type: 'BANK_STATEMENT' }), item('COMPLETED', other, { id: 'd-2', type: 'BANK_STATEMENT' }),
    ], null);
    const p = new VorxosParser(client());
    const key = { account_number: '1940000000000106', statement_number: '196/2026', period_from: '2026-12-01', period_to: '2026-12-01', currency: 'BAM' as const };
    await p.deleteStatements('job-mail', [key]);
    expect(jobs.get('job-mail')!.items.map((i) => i.document.id)).toEqual(['d-2']);
    await p.deleteStatements('job-mail', [key]); // again after a crash: nothing else is touched
    expect(jobs.get('job-mail')!.items).toHaveLength(1);
    await p.deleteStatements('job-mail', [{ ...key, account_number: '1940000000000999' }]);
    expect(jobs.has('job-mail')).toBe(false);
  });

  it('a refused deletion is an error, so it is tried again', async () => {
    put('job-403', 'COMPLETED', []);
    script.push((_h, res) => { res.writeHead(403).end('{}'); return true; });
    await expect(new VorxosParser(client()).deleteStatements('job-403', 'ALL')).rejects.toThrow('403');
  });

  it('knows a file by its bytes', () => {
    expect(mimeOf(bytes)).toBe('application/pdf');
    expect(mimeOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('image/png');
    expect(mimeOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(mimeOf(new Uint8Array([1, 2]))).toBe('application/octet-stream');
  });

  it('retries 5xx, 429 (honouring Retry-After) and dropped connections with backoff, then succeeds', async () => {
    sleeps.length = 0;
    script.push((_h, res) => (res.writeHead(503).end(), true));
    script.push((_h, res) => (res.writeHead(429, { 'retry-after': '2' }).end(), true));
    script.push((_h, res) => (res.socket?.destroy(), true)); // dropped connection
    const parser = new VorxosParser(client());
    const { jobId } = await parser.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'same-key' });
    expect(jobId).toBeTruthy();
    expect(hits.map((h) => h.headers['idempotency-key'])).toEqual(['same-key', 'same-key', 'same-key', 'same-key']);
    expect(sleeps[1]).toBe(2000);
    expect(sleeps[0]).toBeLessThan(100);
  });

  it('gives up after max attempts on persistent 5xx', async () => {
    for (let i = 0; i < 4; i++) script.push((_h, res) => (res.writeHead(500).end(), true));
    await expect(new VorxosParser(client({ maxAttempts: 3 })).createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toThrow(/HTTP 500/);
    expect(hits).toHaveLength(3);
  });

  it('maps 402 and 413 to provider rejections without retrying, and a 401 to a plain error', async () => {
    script.push((_h, res) => (res.writeHead(402).end('{}'), true));
    const p = new VorxosParser(client());
    await expect(p.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toMatchObject({ reason: 'INSUFFICIENT_CREDITS' });
    script.push((_h, res) => (res.writeHead(413).end('{}'), true));
    await expect(p.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toBeInstanceOf(ProviderRejectedError);
    script.push((_h, res) => (res.writeHead(422).end(JSON.stringify({ error: { code: 'PAGE_LIMIT_EXCEEDED' } })), true));
    await expect(p.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toMatchObject({ reason: 'PAGE_LIMIT_EXCEEDED' });
    script.push((_h, res) => (res.writeHead(415).end(JSON.stringify({ error: { code: 'UNSUPPORTED_MEDIA_TYPE' } })), true));
    await expect(p.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toMatchObject({ reason: 'UNSUPPORTED_FORMAT' });
    script.push((_h, res) => (res.writeHead(401).end('nope'), true));
    await expect(p.createJob({ fileName: 'a.pdf', bytes, idempotencyKey: 'k' })).rejects.toThrow(/HTTP 401/);
    expect(hits).toHaveLength(5);
  });

  it('fails an unknown job (404) instead of polling forever', async () => {
    expect(await new VorxosParser(client()).getJob('missing')).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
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
    put('j1', 'COMPLETED', [item('COMPLETED', STATEMENT_DATA)]);
    const body = event('JOB_COMPLETED', 'j1');
    expect((await post(f, body, sign(body))).statusCode).toBe(200);
    expect((await post(f, body, sign(body))).statusCode).toBe(200); // duplicate delivery
    await new Promise((r) => setTimeout(r, 100));
    expect(seen).toEqual(['j1', 'j1']);
    const before = hits.length;
    expect((await c.getJob('j1')).status).toBe('COMPLETED'); // from memory
    expect(hits).toHaveLength(before);
    expect((await c.getJob('j1')).status).toBe('COMPLETED'); // cache spent: back to polling (the job, then its results)
    expect(hits).toHaveLength(before + 2);
  });

  it('still accepts the legacy X-Vorxos-Signature header and a top-level job_id', async () => {
    const seen: string[] = [];
    const { f } = await app((id) => seen.push(id));
    put('j2', 'COMPLETED', [item('COMPLETED', STATEMENT_DATA)]);
    const body = JSON.stringify({ event: 'job.completed', job_id: 'j2' });
    expect((await post(f, body, sign(body), 'x-vorxos-signature')).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 100));
    expect(seen).toEqual(['j2']);
  });

  it('reads the job of a document event (data.job_id)', async () => {
    const seen: string[] = [];
    const { f } = await app((id) => seen.push(id));
    put('j3', 'COMPLETED', [item('COMPLETED', STATEMENT_DATA)]);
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
  const input = { kind: 'SUPPLIER_BILL' as const, fileName: 'r.pdf', mime: 'application/pdf' as const, bytes: new Uint8Array([1]), idempotencyKey: 'sp:doc', storageKey: 'k/r.pdf' };

  it('creates an INCOMING_INVOICE job and waits through QUEUED/PROCESSING to the fields', async () => {
    const ocr = new VorxosOcrProvider(client(), { pollMs: 1, sleep: async () => {
      const job = [...jobs.values()][0]!;
      if (job.status === 'QUEUED') job.status = 'PROCESSING';
      else put(job.id, 'COMPLETED', [item('COMPLETED', INVOICE_DATA, { schema: 'sys_incoming_invoice_v1', confidence: 0.9 })], 'INCOMING_INVOICE');
    } });
    const job = await ocr.extract(input);
    expect(hits[0]!.body).toMatch(/INCOMING_INVOICE/);
    expect(job).toMatchObject({ status: 'COMPLETED', result: { detected_kind: 'SUPPLIER_BILL', fields: { total: '117.00', number: '77/26' }, confidence: { total: 0.9 } } });
  });

  it('reports a provider failure and out-of-credits as failed scans, and throws on transport errors', async () => {
    const ocr = new VorxosOcrProvider(client({ maxAttempts: 1 }), { pollMs: 1, sleep: async () => { put([...jobs.keys()][0]!, 'FAILED', [item('FAILED', undefined, { failure: 'NO_CONTENT' })], 'INCOMING_INVOICE'); } });
    script.push((_h, res) => (res.writeHead(402).end('{}'), true));
    expect(await ocr.extract(input)).toEqual({ status: 'FAILED', reason: 'INTERNAL' });
    expect(await ocr.extract(input)).toEqual({ status: 'FAILED', reason: 'NO_CONTENT' });
    script.push((_h, res) => (res.writeHead(500).end(), true));
    await expect(ocr.extract(input)).rejects.toThrow(/HTTP 500/);
  });
});

describe('duplicate statements', () => {
  const side = (id: string) => ({ document_id: id, job_id: `j-${id}`, file_name: 'x.pdf', status: 'COMPLETED', account_holder: 'Somebody', period_start: '2026-05-01', period_end: '2026-05-31', statement_number: '202605', currency: 'BAM', extracted_rows: 11 });
  const answer = (body: unknown, status = 200) => script.push((_h, res) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)); return true; });

  it('reads the open pairs and dismisses one; a pair that is gone is settled', async () => {
    const source = new VorxosDuplicates(client());
    answer({ data: [{ object: 'statement_duplicate', id: 'p1', kind: 'CONTAINED', matched_rows: 11, keep_document_id: 'b', dismissed_at: null, statements: [side('a'), side('b')] }], suggested_removals: ['a'], total_count: 1 });
    const pairs = await source.openPairs();
    expect(hits[0]).toMatchObject({ method: 'GET', url: '/v1/statement-duplicates?status=open' });
    expect(pairs).toMatchObject([{ id: 'p1', kind: 'CONTAINED', statements: [{ documentId: 'a', jobId: 'j-a', periodFrom: '2026-05-01', statementNumber: '202605' }, { documentId: 'b' }] }]);
    answer({ id: 'p1' });
    await source.dismiss('p1');
    expect(hits[1]).toMatchObject({ method: 'POST', url: '/v1/statement-duplicates/p1/dismiss' });
    answer({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
    await source.dismiss('p2');
  });

  it('an answer that does not fit, a refusal and an outage are never "no duplicates"', async () => {
    const source = new VorxosDuplicates(client({ maxAttempts: 1 }));
    for (const [body, status] of [[{ nope: 1 }, 200], [{ data: [{ id: 'p', kind: 'NEW_KIND', statements: [side('a'), side('b')] }] }, 200], [{ error: { code: 'FORBIDDEN' } }, 403], [{}, 503]] as const) {
      answer(body, status);
      await expect(source.openPairs()).rejects.toThrow();
    }
  });
});
