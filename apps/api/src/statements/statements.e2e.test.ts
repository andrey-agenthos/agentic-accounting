import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { FakeDocumentParser } from './adapters/fake-parser';
import { MemoryStorage } from './adapters/storage';
import { StatementProcessor } from './processing/statement-processor';
import { StatementPurger } from './processing/statement-purger';
import type { ParsedLine, ParsedStatement } from './ports';

let h: Harness;
let firmA: string, firmB: string;
let spA1: string, spA2: string, spB1: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;
let processor: StatementProcessor, parser: FakeDocumentParser, storage: MemoryStorage;
let acme: string;
let invoiceA: string;

const ACCOUNT = '555-000-0012345-67';
const OWN = '555-000-0099999-11';

type L = Partial<ParsedLine> & Pick<ParsedLine, 'posted_at' | 'amount' | 'counterparty_name'>;

/** A consistent statement: totals and closing balance follow from the lines unless overridden. */
function statement(lines: L[], over: Partial<ParsedStatement> = {}): ParsedStatement {
  const full = lines.map((l, i) => ({ description: '', bank_reference: `BR-${over.statement_number ?? 'x'}-${i}`, ...l })) as ParsedLine[];
  const cents = (m: string) => Math.round(Number(m) * 100);
  const inn = full.filter((l) => !l.amount.startsWith('-')).reduce((s, l) => s + cents(l.amount), 0);
  const out = full.filter((l) => l.amount.startsWith('-')).reduce((s, l) => s - cents(l.amount), 0);
  const opening = 100000;
  const fmt = (c: number) => (c / 100).toFixed(2);
  return {
    bank_name: 'Nova banka', account_number: ACCOUNT, iban: null, statement_number: '10/2026', period_from: '2026-10-01', period_to: '2026-10-31', currency: 'BAM',
    opening_balance: fmt(opening), closing_balance: fmt(opening + inn - out), total_in: fmt(inn), total_out: fmt(out), warnings: [], lines: full, ...over,
  };
}

const pdf = (payload: unknown, salt = '') => Buffer.from(`%PDF-1.4\n%${salt}\n%FAKE-STATEMENTS${JSON.stringify(payload)}`);
const FAKE = (reason: string) => Buffer.from(`%PDF-1.4\n%FAKE-FAIL:${reason}`);

beforeAll(async () => {
  h = await startHarness();
  processor = h.app.get(StatementProcessor, { strict: false });
  parser = h.app.get(FakeDocumentParser, { strict: false });
  storage = h.app.get(MemoryStorage, { strict: false });
  firmA = await h.fixtures.firm('Biro A');
  firmB = await h.fixtures.firm('Biro B');
  spA1 = await h.fixtures.sp(firmA, 'SP A1');
  spA2 = await h.fixtures.sp(firmA, 'SP A2');
  spB1 = await h.fixtures.sp(firmB, 'SP B1');
  await h.fixtures.member(firmA, 'owner@a.test', 'OWNER');
  const acc = await h.fixtures.member(firmA, 'acc@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firmA, spA1, acc);
  await h.fixtures.member(firmB, 'other@b.test', 'OWNER');
  await h.fixtures.spUser(firmA, spA1, 'sp@a.test');
  [owner, accountant, spUser, other] = [h.client(), h.client(), h.client(), h.client()];
  await owner.signIn('owner@a.test');
  await accountant.signIn('acc@a.test');
  await spUser.signIn('sp@a.test');
  await other.signIn('other@b.test');
  const c = await owner.call('POST', `/sp/${spA1}/customers`, { name: 'ACME d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000001', address: 'Ulica 1', city: 'Banja Luka' });
  acme = c.body.id;
  // The SP's own second account, so a transfer between accounts is recognised.
  await h.t.db.runCrossFirm('test fixture', (tx) => tx.execute(sql`INSERT INTO bank_account (id, firm_id, sp_id, account_number, currency, origin) VALUES (gen_random_uuid(), ${firmA}, ${spA1}, ${OWN.replace(/\D/g, '')}, 'BAM', 'MANUAL')`));
});
afterAll(async () => { await h?.stop(); });

/** An issued invoice with a free-text number, as an imported legacy invoice would have (the numbering of the invoices slice is not under test here). */
async function seedInvoice(spId: string, firmId: string, customerId: string, number: string, total: string, currency = 'BAM', issueDate = '2026-09-20'): Promise<string> {
  const r = await h.t.db.runCrossFirm('test fixture', (tx) => tx.execute(sql`
    INSERT INTO invoice (id, firm_id, sp_id, type, number, customer_id, issue_date, due_date, currency, total, status)
    VALUES (gen_random_uuid(), ${firmId}, ${spId}, 'INVOICE', ${number}, ${customerId}, ${issueDate}::date, ${issueDate}::date + 15, ${currency}, ${total}, 'ISSUED') RETURNING id`));
  return (r.rows[0] as { id: string }).id;
}

const q = (c: typeof owner, spId: string, path: string, body: Record<string, unknown> = {}) => c.call('POST', `/sp/${spId}/${path}`, { first: 100, ...body });

/** The whole browser upload path: presigned URL → PUT → confirm. Returns the upload rows. */
async function upload(c: typeof owner, spId: string, files: { name: string; bytes: Buffer }[]) {
  const urls = await c.call('POST', `/sp/${spId}/statements/upload-urls`, { files: files.map((f) => ({ file_name: f.name, size_bytes: f.bytes.byteLength })) });
  expect(urls.status).toBe(200);
  for (const [i, f] of files.entries()) {
    const put = await h.fastify.inject({ method: 'PUT', url: urls.body.uploads[i].url, headers: { 'content-type': 'application/pdf' }, payload: f.bytes });
    expect(put.statusCode).toBe(204);
  }
  return c.call('POST', `/sp/${spId}/statements`, { upload_ids: urls.body.uploads.map((u: { upload_id: string }) => u.upload_id) });
}
/** The provider budget is per minute and platform-wide; tests move time instead of waiting (the rate test does it by hand). */
const drain = async () => {
  await h.t.db.runCrossFirm('test: move time', (tx) => tx.execute(sql`UPDATE statement_upload SET started_at = started_at - interval '2 minutes' WHERE started_at IS NOT NULL`));
  return processor.tick();
};
const statementsOf = async (spId: string) => (await q(owner, spId, 'statements/query')).body.items as any[];
const linesOf = async (spId: string) => (await q(owner, spId, 'transactions/query', { sort: [{ field: 'posted_at', direction: 'asc' }] })).body.items as any[];
const byText = (rows: any[], text: string) => rows.find((r) => r.counterparty.includes(text) || r.description.includes(text));

describe('upload path', () => {
  it('presigned PUT → confirm → queue → worker imports statement and lines', async () => {
    const stmt = statement([
      { posted_at: '2026-10-05', amount: '1200.00', counterparty_name: 'ACME d.o.o.', description: 'Uplata po fakturi 2026-014', reference: '2026-014' },
      { posted_at: '2026-10-06', amount: '-45.90', counterparty_name: 'M:TEL', description: 'Račun za telefon' },
    ], { statement_number: '10/2026' });
    invoiceA = await seedInvoice(spA1, firmA, acme, '2026-014', '1200.00');
    const res = await upload(owner, spA1, [{ name: 'izvod-10.pdf', bytes: pdf([stmt]) }]);
    expect(res.status).toBe(201);
    expect(res.body.items[0]).toMatchObject({ status: 'QUEUED', queue_position: 0, file_name: 'izvod-10.pdf' });

    // Reload-proof (AC-11.3): the queue is server-side.
    expect((await owner.call('GET', `/sp/${spA1}/statement-uploads`)).body.items[0].status).toBe('QUEUED');
    expect(await drain()).toMatchObject({ started: 1 });
    const done = (await owner.call('GET', `/sp/${spA1}/statement-uploads`)).body.items[0];
    expect(done).toMatchObject({ status: 'COMPLETED', statement_count: 1, queue_position: null });

    const [s] = await statementsOf(spA1);
    expect(s).toMatchObject({ statement_number: '10/2026', line_count: 2, status: 'BOOKED', balance_diff: '0.00', currency: 'BAM' });
    const lines = await linesOf(spA1);
    expect(lines.map((l) => l.amount)).toEqual(['1200.00', '-45.90']);
    expect(typeof lines[0].amount).toBe('string');
    // The account was learned from the statement (business 11.7).
    const accounts = await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT origin FROM bank_account WHERE sp_id = ${spA1} AND account_number = '555000001234567'`));
    expect(accounts.rows[0]).toMatchObject({ origin: 'STATEMENT' });
  });

  it('refuses a missing file, sorts out non-PDF, duplicate content and provider failures per file', async () => {
    const urls = await owner.call('POST', `/sp/${spA2}/statements/upload-urls`, { files: [{ file_name: 'x.pdf', size_bytes: 10 }] });
    const missing = await owner.call('POST', `/sp/${spA2}/statements`, { upload_ids: [urls.body.uploads[0].upload_id] });
    expect(missing.status).toBe(422);
    expect(missing.body.error.code).toBe('UPLOAD_INVALID');

    const good = pdf([statement([{ posted_at: '2026-10-02', amount: '10.00', counterparty_name: 'X' }])], 'a');
    const res = await upload(owner, spA2, [
      { name: 'image.pdf', bytes: Buffer.from('GIF89a not a pdf') },
      { name: 'good.pdf', bytes: good },
      { name: 'same.pdf', bytes: good },
      { name: 'locked.pdf', bytes: FAKE('PASSWORD_PROTECTED') },
    ]);
    expect(res.body.items.map((i: any) => [i.file_name, i.status, i.failure_reason])).toEqual([
      ['image.pdf', 'FAILED', 'UNSUPPORTED_FORMAT'],
      ['good.pdf', 'QUEUED', null],
      ['same.pdf', 'DUPLICATE', null],
      ['locked.pdf', 'QUEUED', null],
    ]);
    await drain();
    const rows = (await owner.call('GET', `/sp/${spA2}/statement-uploads`)).body.items as any[];
    expect(rows.find((r) => r.file_name === 'locked.pdf')).toMatchObject({ status: 'FAILED', failure_reason: 'PASSWORD_PROTECTED' });
    expect(rows.find((r) => r.file_name === 'good.pdf')).toMatchObject({ status: 'COMPLETED' });
    // Duplicate and rejected files are removed from storage; the good one stays (copy of record).
    expect([...storage.files.keys()].filter((k) => k.includes(`/${spA2}/`)).length).toBeGreaterThanOrEqual(2);
  });

  it('a signed URL is bound to its key and expires', async () => {
    const urls = await owner.call('POST', `/sp/${spA2}/statements/upload-urls`, { files: [{ file_name: 'y.pdf', size_bytes: 10 }] });
    const url = new URL(urls.body.uploads[0].url, 'http://x');
    const forged = `${url.pathname}?key=${encodeURIComponent('other/key.pdf')}&e=${url.searchParams.get('e')}&s=${url.searchParams.get('s')}`;
    expect((await h.fastify.inject({ method: 'PUT', url: forged, headers: { 'content-type': 'application/pdf' }, payload: Buffer.from('%PDF-1') })).statusCode).toBe(403);
    const expired = `${url.pathname}?key=${encodeURIComponent(url.searchParams.get('key')!)}&e=1&s=${url.searchParams.get('s')}`;
    expect((await h.fastify.inject({ method: 'PUT', url: expired, headers: { 'content-type': 'application/pdf' }, payload: Buffer.from('%PDF-1') })).statusCode).toBe(403);
  });

  it('drains at the platform rate: 12 files never produce an error, the queue position shows and everything finishes (AC-11.1)', async () => {
    const sp = await h.fixtures.sp(firmA, 'SP Rate');
    const mk = (n: number) => ({ name: `f${n}.pdf`, bytes: pdf([statement([{ posted_at: '2026-09-02', amount: `${n + 1}.00`, counterparty_name: `Payer ${n}` }], { statement_number: `${n}/2026`, period_from: '2026-09-01', period_to: '2026-09-30' })], `r${n}`) });
    const first = await upload(owner, sp, Array.from({ length: 10 }, (_, i) => mk(i)));
    const second = await upload(owner, sp, [mk(10), mk(11)]);
    expect(first.body.items.every((i: any) => i.status === 'QUEUED')).toBe(true);
    expect(second.body.items.map((i: any) => i.queue_position)).toEqual([10, 11]);
    // The budget is 10 per minute for the whole platform: the first tick starts 10, the rest wait their turn.
    await h.t.db.runCrossFirm('test: reset budget', (tx) => tx.execute(sql`UPDATE statement_upload SET started_at = started_at - interval '2 minutes' WHERE started_at IS NOT NULL`));
    expect(await processor.tick()).toMatchObject({ started: 10 });
    const mid = (await owner.call('GET', `/sp/${sp}/statement-uploads`)).body.items as any[];
    expect(mid.filter((r) => r.status === 'QUEUED').map((r) => r.queue_position).sort()).toEqual([0, 1]);
    expect(mid.filter((r) => r.status === 'COMPLETED')).toHaveLength(10);
    // A minute later the budget is back.
    await h.t.db.runCrossFirm('test: move time', (tx) => tx.execute(sql`UPDATE statement_upload SET started_at = started_at - interval '2 minutes' WHERE started_at IS NOT NULL`));
    expect(await processor.tick()).toMatchObject({ started: 2 });
    const end = (await owner.call('GET', `/sp/${sp}/statement-uploads`)).body.items as any[];
    expect(end.every((r) => r.status === 'COMPLETED')).toBe(true);
    expect(end).toHaveLength(12);
  });

  it('a job still processing at the provider is polled again on the next tick', async () => {
    const sp = await h.fixtures.sp(firmA, 'SP Slow');
    parser.pollsBeforeDone = 1;
    try {
      await upload(owner, sp, [{ name: 'slow.pdf', bytes: pdf([statement([{ posted_at: '2026-08-02', amount: '5.00', counterparty_name: 'Slow' }])], 'slow') }]);
      await drain();
      expect((await owner.call('GET', `/sp/${sp}/statement-uploads`)).body.items[0].status).toBe('PROCESSING');
      await drain();
      expect((await owner.call('GET', `/sp/${sp}/statement-uploads`)).body.items[0].status).toBe('COMPLETED');
    } finally {
      parser.pollsBeforeDone = 0;
    }
  });
});

describe('the synthetic statement of the dev adapter', () => {
  it('is internally consistent and matches customers by name', async () => {
    const sp = await h.fixtures.sp(firmA, 'SP Synthetic');
    await owner.call('POST', `/sp/${sp}/customers`, { name: 'Drina Trade d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000002', address: 'A 1', city: 'Zvornik' });
    await upload(owner, sp, [{ name: 'real.pdf', bytes: Buffer.from('%PDF-1.4 whatever bytes') }]);
    await drain();
    const [s] = await statementsOf(sp);
    expect(s.balance_diff).toBe('0.00');
    expect(s.line_count).toBeGreaterThan(8);
  });
});

describe('matching and the review queue', () => {
  const sp = () => spA1;
  let lines: any[];

  it('applies only CERTAIN conditions and asks about everything else', async () => {
    const stmt = statement([
      { posted_at: '2026-11-02', amount: '300.00', counterparty_name: 'M. NOVAKOVIC', counterparty_account: OWN, description: 'Prenos sa računa' },
      { posted_at: '2026-11-03', amount: '350.00', counterparty_name: 'UPWORK GLOBAL INC', description: 'Payout' },
      { posted_at: '2026-11-04', amount: '500.00', counterparty_name: 'ACME DOO BANJA LUKA', description: 'Uplata' },
      { posted_at: '2026-11-05', amount: '-5.00', counterparty_name: 'Nova banka', description: 'Naknada za vođenje računa' },
      { posted_at: '2026-11-06', amount: '-45.90', counterparty_name: 'M:TEL', description: 'Račun' },
    ], { statement_number: '11/2026', period_from: '2026-11-01', period_to: '2026-11-30' });
    await upload(accountant, sp(), [{ name: 'izvod-11.pdf', bytes: pdf([stmt], 'n11') }]);
    await drain();
    lines = await linesOf(sp());
    const get = (t: string) => byText(lines.filter((l) => l.statement === '11/2026'), t);
    expect(get('M. NOVAKOVIC')).toMatchObject({ resolution: 'AUTO', class: 'OWN_TRANSFER_IN', band: 'CERTAIN' });
    expect(get('UPWORK')).toMatchObject({ resolution: 'REVIEW_NO_SUGGESTION', class: null });
    expect(get('ACME')).toMatchObject({ resolution: 'REVIEW', class: 'INCOME_NO_INVOICE', matched_customer_id: null });
    // AC-12.3.7: the SP's own bank charging a described fee is CERTAIN (OUT-C7).
    expect(get('Nova banka')).toMatchObject({ resolution: 'AUTO', class: 'BANK_FEE', band: 'CERTAIN' });
    expect(get('M:TEL')).toMatchObject({ resolution: 'REVIEW_NO_SUGGESTION' });
    // The invoice line of the first test was CERTAIN (number + exact amount + one candidate).
    expect((await linesOf(sp())).find((l) => l.statement === '10/2026' && l.direction === 'IN')).toMatchObject({ resolution: 'AUTO', class: 'CUSTOMER_PAYMENT', matched: 'ACME d.o.o.', matched_invoice_id: invoiceA });
  });

  it('the review queue is for accountants: an SP user gets 403, and sees no advice on a line', async () => {
    expect((await q(spUser, sp(), 'review/query')).status).toBe(403);
    const queue = await q(owner, sp(), 'review/query');
    expect(queue.status).toBe(200);
    expect(queue.body.items.every((r: any) => r.resolution.startsWith('REVIEW'))).toBe(true);
    expect(queue.body.items.filter((r: any) => r.statement === '11/2026')).toHaveLength(3);
    const acmeLine = byText(lines, 'ACME DOO');
    const asAccountant = await accountant.call('GET', `/sp/${sp()}/transactions/${acmeLine.id}`);
    expect(asAccountant.body.suggestions[0]).toMatchObject({ class: 'INCOME_NO_INVOICE', customer_id: acme, band: 'MEDIUM' });
    expect(asAccountant.body.evidence.length).toBeGreaterThan(0);
    const asSp = await spUser.call('GET', `/sp/${sp()}/transactions/${acmeLine.id}`);
    expect(asSp.status).toBe(200);
    expect(asSp.body.suggestions).toEqual([]);
    const decide = await spUser.call('POST', `/sp/${sp()}/transactions/${acmeLine.id}/decide`, { action: 'IGNORE', expected_version: acmeLine.version });
    expect(decide.status).toBe(403);
  });

  it('an answer teaches an SP rule, and the same payer is then applied automatically; undo withdraws the trust', async () => {
    const acmeLine = byText(lines, 'ACME DOO');
    const accepted = await accountant.call('POST', `/sp/${sp()}/transactions/${acmeLine.id}/decide`, { action: 'ACCEPT', expected_version: acmeLine.version });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({ resolution: 'CONFIRMED', class: 'INCOME_NO_INVOICE', matched_customer_id: acme });
    // A stale version is a conflict, not an overwrite.
    expect((await accountant.call('POST', `/sp/${sp()}/transactions/${acmeLine.id}/decide`, { action: 'IGNORE', expected_version: acmeLine.version })).status).toBe(409);

    const rules = await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT scope, key_type, key, status, created_by_actor_type FROM match_rule WHERE sp_id = ${sp()}`));
    expect(rules.rows).toEqual([{ scope: 'SP', key_type: 'NAME_KEY', key: 'acme', status: 'TRUSTED', created_by_actor_type: 'member' }]);

    const next = statement([{ posted_at: '2026-12-02', amount: '800.00', counterparty_name: 'ACME D.O.O.', description: 'Uplata' }], { statement_number: '12/2026', period_from: '2026-12-01', period_to: '2026-12-31' });
    await upload(accountant, sp(), [{ name: 'izvod-12.pdf', bytes: pdf([next], 'n12') }]);
    await drain();
    const auto = (await linesOf(sp())).find((l) => l.statement === '12/2026');
    expect(auto).toMatchObject({ resolution: 'AUTO', class: 'INCOME_NO_INVOICE', matched_customer_id: acme });

    const undone = await accountant.call('POST', `/sp/${sp()}/transactions/${auto.id}/decide`, { action: 'UNDO', expected_version: auto.version });
    expect(undone.body.resolution).toBe('REVIEW');
    const after = await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT status, reversals FROM match_rule WHERE sp_id = ${sp()}`));
    expect(after.rows[0]).toMatchObject({ status: 'SUGGEST', reversals: 1 });
  });

  it('CHOOSE validates what it links to; IGNORE closes the item; the matching run is idempotent', async () => {
    const upwork = byText(await linesOf(sp()), 'UPWORK');
    const bad = await accountant.call('POST', `/sp/${sp()}/transactions/${upwork.id}/decide`, { action: 'CHOOSE', expected_version: upwork.version, class: 'EXPENSE' });
    expect(bad.status).toBe(400);
    const noCustomer = await accountant.call('POST', `/sp/${sp()}/transactions/${upwork.id}/decide`, { action: 'CHOOSE', expected_version: upwork.version, class: 'CUSTOMER_PAYMENT' });
    expect(noCustomer.status).toBe(400);
    const foreign = await accountant.call('POST', `/sp/${sp()}/transactions/${upwork.id}/decide`, { action: 'CHOOSE', expected_version: upwork.version, class: 'INCOME_NO_INVOICE', customer_id: '00000000-0000-7000-8000-0000000000ff' });
    expect(foreign.status).toBe(400);
    const ok = await accountant.call('POST', `/sp/${sp()}/transactions/${upwork.id}/decide`, { action: 'CHOOSE', expected_version: upwork.version, class: 'INCOME_NO_INVOICE', remember: false });
    expect(ok.body).toMatchObject({ resolution: 'MANUAL', class: 'INCOME_NO_INVOICE' });
    const mtel = byText(await linesOf(sp()), 'M:TEL');
    expect((await accountant.call('POST', `/sp/${sp()}/transactions/${mtel.id}/decide`, { action: 'IGNORE', expected_version: mtel.version, remember: false })).body.resolution).toBe('IGNORED');

    const a = await owner.call('POST', `/sp/${sp()}/matching/run`);
    const b = await owner.call('POST', `/sp/${sp()}/matching/run`);
    expect(a.status).toBe(200);
    expect(b.body.processed).toBe(a.body.processed);
    expect(await linesOf(sp())).toEqual(await linesOf(sp()));
  });
});

describe('deleting a statement is permanent (business 11.10)', () => {
  const rows = async (spId: string) => (await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT
    (SELECT count(*)::int FROM statement_upload WHERE sp_id = ${spId}) AS uploads, (SELECT count(*)::int FROM statement WHERE sp_id = ${spId}) AS statements,
    (SELECT count(*)::int FROM statement_line WHERE sp_id = ${spId}) AS lines`))).rows[0];
  const filesOf = (spId: string) => [...storage.files.keys()].filter((k) => k.includes(`/${spId}/`));
  const jobOf = async (spId: string) => (await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT provider_job_id AS job FROM statement_upload WHERE sp_id = ${spId}`))).rows[0]!['job'];
  const mar = (n: number) => statement([{ posted_at: '2026-03-02', amount: `${n}.00`, counterparty_name: `Payer ${n}` }], { statement_number: `3-${n}/2026`, period_from: '2026-03-01', period_to: '2026-03-31' });

  it('the same file can be uploaded again at once, and the file, the VorxOS job and the rows are removed', async () => {
    const purger = h.app.get(StatementPurger);
    const sp = await h.fixtures.sp(firmA, 'SP Delete');
    const file = { name: 'mart.pdf', bytes: pdf([mar(41)], 'del') };
    await upload(owner, sp, [file]);
    await drain();
    expect((await upload(owner, sp, [file])).body.items[0].status).toBe('DUPLICATE');
    const job = await jobOf(sp);
    const [s] = await statementsOf(sp);
    expect((await owner.call('DELETE', `/sp/${sp}/statements/${s.id}`)).status).toBe(200);

    // Before the purge ran: nothing of it shows and the file is accepted.
    const again = await upload(owner, sp, [file]);
    expect(again.body.items[0].status).toBe('QUEUED');
    await drain();
    expect(await statementsOf(sp)).toHaveLength(1);
    expect((await linesOf(sp)).map((l) => l.resolution)).not.toContain('SKIPPED_OVERLAP');
    expect((await owner.call('GET', `/sp/${sp}/statement-uploads`)).body.items.map((u: any) => u.status).sort()).toEqual(['COMPLETED', 'DUPLICATE']);

    expect(filesOf(sp)).toHaveLength(2);
    expect(await purger.run()).toBeGreaterThanOrEqual(1);
    expect(parser.deleted).toContainEqual({ jobId: job, which: 'ALL' });
    expect(filesOf(sp)).toHaveLength(1);
    // The new upload and the refused one; only the new statement.
    expect(await rows(sp)).toEqual({ uploads: 2, statements: 1, lines: 1 });
    expect(await purger.run()).toBe(0);
  });

  it('a file with two statements goes with the last of them', async () => {
    const purger = h.app.get(StatementPurger);
    const sp = await h.fixtures.sp(firmA, 'SP Delete two');
    const file = { name: 'dva.pdf', bytes: pdf([mar(51), mar(52)], 'two') };
    await upload(owner, sp, [file]);
    await drain();
    const [a, b] = await statementsOf(sp);
    await owner.call('DELETE', `/sp/${sp}/statements/${a.id}`);
    expect(await purger.run()).toBe(0);
    expect(filesOf(sp)).toHaveLength(1);
    expect((await upload(owner, sp, [file])).body.items[0].status).toBe('DUPLICATE');
    await owner.call('DELETE', `/sp/${sp}/statements/${b.id}`);
    expect(await purger.run()).toBe(1);
    expect(filesOf(sp)).toHaveLength(0);
    expect((await rows(sp))!['statements']).toBe(0);
  });

  it('VorxOS out of reach: nothing is forgotten, the next pass finishes it', async () => {
    const purger = h.app.get(StatementPurger);
    const sp = await h.fixtures.sp(firmA, 'SP Delete retry');
    await upload(owner, sp, [{ name: 'r.pdf', bytes: pdf([mar(61)], 'retry') }]);
    await drain();
    const [s] = await statementsOf(sp);
    await owner.call('DELETE', `/sp/${sp}/statements/${s.id}`);
    parser.failDeletes = true;
    try { expect(await purger.run()).toBe(0); } finally { parser.failDeletes = false; }
    expect(filesOf(sp)).toHaveLength(1);
    expect(await rows(sp)).toMatchObject({ uploads: 1, statements: 1 });
    expect(await purger.run()).toBe(1);
    expect(filesOf(sp)).toHaveLength(0);
    expect(await rows(sp)).toEqual({ uploads: 0, statements: 0, lines: 0 });
  });
});

describe('overlap, balance and booking', () => {
  it('a line already booked from another statement is skipped as OVERLAP, even when the bank text differs', async () => {
    const sp = await h.fixtures.sp(firmA, 'SP Overlap');
    const l1: L = { posted_at: '2026-07-10', amount: '-20.00', counterparty_name: 'Shop', description: 'Kupovina kartica', bank_reference: 'REF-1' };
    const l2: L = { posted_at: '2026-07-12', amount: '-30.00', counterparty_name: 'Shop', description: 'Kupovina kartica' };
    const s1 = statement([l1, l2], { statement_number: '7/2026', period_from: '2026-07-01', period_to: '2026-07-15' });
    // The second statement repeats line 1 with reformatted text (same date, amount and bank reference) and line 2 verbatim.
    const s2 = statement([{ ...l1, description: 'KUPOVINA  KARTICA 20,00' }, l2, { posted_at: '2026-07-20', amount: '-5.00', counterparty_name: 'Other' }], { statement_number: '7a/2026', period_from: '2026-07-10', period_to: '2026-07-31' });
    await upload(owner, sp, [{ name: 'a.pdf', bytes: pdf([s1], 'o1') }]);
    await drain();
    await upload(owner, sp, [{ name: 'b.pdf', bytes: pdf([s2], 'o2') }]);
    await drain();
    const rows = (await q(owner, sp, 'transactions/query', { sort: [{ field: 'posted_at', direction: 'asc' }] })).body.items as any[];
    const second = rows.filter((r) => r.statement === '7a/2026');
    expect(second.map((r) => r.resolution)).toEqual(['SKIPPED_OVERLAP', 'SKIPPED_OVERLAP', 'REVIEW_NO_SUGGESTION']);
    const detail = (await statementsOf(sp)).find((s) => s.statement_number === '7a/2026');
    expect((await owner.call('GET', `/sp/${sp}/statements/${detail.id}`)).body.summary).toMatchObject({ SKIPPED_OVERLAP: 2, REVIEW_NO_SUGGESTION: 1 });
    // Deleting the first statement frees its fingerprints.
    const first = (await statementsOf(sp)).find((s) => s.statement_number === '7/2026');
    expect((await owner.call('DELETE', `/sp/${sp}/statements/${first.id}`)).status).toBe(200);
    expect((await owner.call('GET', `/sp/${sp}/statements/${first.id}`)).status).toBe(404);
  });

  it('booking is blocked by a balance mismatch (with the difference) and by open warnings (AC-11.2)', async () => {
    const sp = await h.fixtures.sp(firmA, 'SP Booking');
    const bad = statement([{ posted_at: '2026-06-03', amount: '100.00', counterparty_name: 'Pay' }], { statement_number: '6/2026', period_from: '2026-06-01', period_to: '2026-06-30', closing_balance: '1087.60' });
    const warned = statement([{ posted_at: '2026-05-03', amount: '10.00', counterparty_name: 'Pay' }], { statement_number: '5/2026', period_from: '2026-05-01', period_to: '2026-05-31', warnings: [{ code: 'LOW_CONFIDENCE', row: 1, detail: 'amount' }] });
    await upload(owner, sp, [{ name: 'bad.pdf', bytes: pdf([bad], 'b1') }, { name: 'warn.pdf', bytes: pdf([warned], 'b2') }]);
    await drain();
    const all = await statementsOf(sp);
    const b = all.find((s) => s.statement_number === '6/2026');
    const w = all.find((s) => s.statement_number === '5/2026');
    expect(b).toMatchObject({ balance_diff: '12.40', status: 'PARSED' });
    expect(w.status).toBe('PARSED');
    expect((await owner.call('GET', `/sp/${sp}/statements/${b.id}`)).body.blocked_by).toBe('BALANCE_MISMATCH');
    expect((await owner.call('GET', `/sp/${sp}/statements/${w.id}`)).body.blocked_by).toBe('OPEN_WARNINGS');
    const blocked = await accountant.call('POST', `/sp/${sp}/statements/${b.id}/book`, { expected_version: b.version });
    expect(blocked.status).toBe(403); // not assigned to this SP
    const res = await owner.call('POST', `/sp/${sp}/statements/${b.id}/book`, { expected_version: b.version });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'STATEMENT_NOT_BOOKABLE', params: { reason: 'BALANCE_MISMATCH', difference: '12.40' } });

    const open = await owner.call('POST', `/sp/${sp}/statements/${w.id}/book`, { expected_version: w.version });
    expect(open.body.error).toMatchObject({ code: 'STATEMENT_NOT_BOOKABLE', params: { reason: 'OPEN_WARNINGS', count: 1 } });
    const resolved = await owner.call('POST', `/sp/${sp}/statements/${w.id}/warnings/0/resolve`);
    // The last open warning: the statement books itself, and the audit says the system did it.
    expect(resolved.body).toMatchObject({ open_warnings: 0, status: 'BOOKED', bookable: false, blocked_by: null });
    const audit = (await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT actor_type, actor_id, after->>'automatic' AS automatic FROM audit_event WHERE action = 'statement.booked' AND entity_id = ${w.id}`))).rows;
    expect(audit).toEqual([{ actor_type: 'system', actor_id: null, automatic: 'true' }]);
    expect((await owner.call('POST', `/sp/${sp}/statements/${w.id}/book`, { expected_version: resolved.body.version })).status).toBe(409);
  });
});

describe('access and tenancy', () => {
  it('SP users upload and read their own SP only; accountants only assigned SPs; other firms get 404', async () => {
    expect((await q(spUser, spA1, 'statements/query')).status).toBe(200);
    expect((await q(spUser, spA2, 'statements/query')).status).toBe(404);
    expect((await q(accountant, spA1, 'transactions/query')).status).toBe(200);
    expect((await q(accountant, spA2, 'transactions/query')).status).toBe(403);
    expect((await q(other, spA1, 'transactions/query')).status).toBe(404);
    expect((await q(owner, spB1, 'statements/query')).status).toBe(404);
    const viaSp = await upload(spUser, spA1, [{ name: 'sp.pdf', bytes: pdf([statement([{ posted_at: '2026-03-02', amount: '1.00', counterparty_name: 'Z' }])], 'sp') }]);
    expect(viaSp.status).toBe(201);
    // An SP user may not book: that is the accountant's decision.
    const [s] = await statementsOf(spA1);
    expect((await spUser.call('POST', `/sp/${spA1}/statements/${s.id}/book`, { expected_version: s.version })).status).toBe(403);
    expect((await spUser.call('POST', `/sp/${spA1}/matching/run`)).status).toBe(403);
  });

  it('another SP cannot read a statement through a guessed id', async () => {
    const [s] = await statementsOf(spA1);
    expect((await owner.call('GET', `/sp/${spA2}/statements/${s.id}`)).status).toBe(404);
    expect((await owner.call('GET', `/sp/${spA2}/transactions/${s.id}`)).status).toBe(404);
  });

  it('lists filter, search and sort through the shared compiler, and reject fields outside the allowlist', async () => {
    const res = await q(owner, spA1, 'transactions/query', { filter: { and: [{ resolution: { in: ['REVIEW', 'REVIEW_NO_SUGGESTION'] } }] }, include_total: true });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(res.body.items.length);
    expect((await q(owner, spA1, 'transactions/query', { search: 'novakovic' })).body.items).toHaveLength(1);
    expect((await q(owner, spA1, 'transactions/query', { filter: { and: [{ matched: { eq: 'x' } }] } })).status).toBe(400);
  });
});

describe('live progress (SSE)', () => {
  it('streams ids and statuses to the firm, not to other firms', async () => {
    const signIn = async (email: string) => {
      const r = await h.fastify.inject({ method: 'POST', url: '/api/auth/sign-in', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ email, password: 'correct horse battery staple' }) });
      return (Array.isArray(r.headers['set-cookie']) ? r.headers['set-cookie'] : [String(r.headers['set-cookie'])]).map((c) => c.split(';')[0]).join('; ');
    };
    await h.app.listen(0, '127.0.0.1');
    const port = (h.app.getHttpServer().address() as { port: number }).port;
    const open = async (cookie: string) => {
      const ctl = new AbortController();
      const res = await fetch(`http://127.0.0.1:${port}/api/events`, { headers: { cookie }, signal: ctl.signal });
      return { res, ctl, reader: res.body!.getReader() };
    };
    const read = async (s: Awaited<ReturnType<typeof open>>, until: RegExp) => {
      let text = '';
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline && !until.test(text)) {
        const r = await Promise.race([s.reader.read(), new Promise<{ done: true; value: undefined }>((r2) => setTimeout(() => r2({ done: true, value: undefined }), 1000))]);
        if (r.value) text += new TextDecoder().decode(r.value);
        if (r.done) break;
      }
      return text;
    };
    const mine = await open(await signIn('owner@a.test'));
    const theirs = await open(await signIn('other@b.test'));
    expect(mine.res.status).toBe(200);
    expect(mine.res.headers.get('content-type')).toContain('text/event-stream');
    expect((await fetch(`http://127.0.0.1:${port}/api/events`)).status).toBe(401);

    const sp = await h.fixtures.sp(firmA, 'SP Live');
    await upload(owner, sp, [{ name: 'live.pdf', bytes: pdf([statement([{ posted_at: '2026-02-02', amount: '2.00', counterparty_name: 'L' }])], 'live') }]);
    await drain();
    const text = await read(mine, /statement\.imported/);
    expect(text).toContain('"type":"statement.upload"');
    expect(text).toContain('"type":"statement.imported"');
    expect(text).not.toMatch(/Payer|ACME|amount/);
    expect(await read(theirs, /statement\./)).not.toContain('statement.upload');
    mine.ctl.abort();
    theirs.ctl.abort();
  });
});
