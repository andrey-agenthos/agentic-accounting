import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { FakeDocumentParser } from '../statements/adapters/fake-parser';
import { StatementProcessor } from '../statements/processing/statement-processor';
import type { ParsedLine, ParsedStatement } from '../statements/ports';
import { FakeAiAssist } from './adapters/ai-assist';

let h: Harness;
let firmA: string, firmB: string, spA1: string, spA2: string, spB1: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;
let processor: StatementProcessor, parser: FakeDocumentParser, ai: FakeAiAssist;
const cust: Record<string, string> = {};
const inv: Record<string, string> = {};

const ACCOUNT = '555-000-0012345-67';
type L = Partial<ParsedLine> & Pick<ParsedLine, 'posted_at' | 'amount' | 'counterparty_name'>;

function statement(lines: L[], number: string, month: string): ParsedStatement {
  const full = lines.map((l, i) => ({ description: '', bank_reference: `BR-${number}-${i}`, ...l })) as ParsedLine[];
  const cents = (m: string) => Math.round(Number(m) * 100);
  const inn = full.filter((l) => !l.amount.startsWith('-')).reduce((s, l) => s + cents(l.amount), 0);
  const out = full.filter((l) => l.amount.startsWith('-')).reduce((s, l) => s - cents(l.amount), 0);
  const fmt = (c: number) => (c / 100).toFixed(2);
  return {
    bank_name: 'Nova banka', account_number: ACCOUNT, iban: null, statement_number: number, period_from: `${month}-01`, period_to: `${month}-28`, currency: 'BAM',
    opening_balance: '1000.00', closing_balance: fmt(100000 + inn - out), total_in: fmt(inn), total_out: fmt(out), warnings: [], lines: full,
  };
}
const pdf = (payload: unknown, salt: string) => Buffer.from(`%PDF-1.4\n%${salt}\n%FAKE-STATEMENTS${JSON.stringify(payload)}`);

async function seedInvoice(spId: string, customerId: string, number: string, total: string, currency = 'BAM'): Promise<string> {
  const r = await h.t.db.runCrossFirm('test fixture', (tx) => tx.execute(sql`
    INSERT INTO invoice (id, firm_id, sp_id, type, number, customer_id, issue_date, due_date, currency, total, status)
    VALUES (gen_random_uuid(), ${firmA}, ${spId}, 'INVOICE', ${number}, ${customerId}, '2026-09-20'::date, '2026-10-05'::date, ${currency}, ${total}, 'ISSUED') RETURNING id`));
  return (r.rows[0] as { id: string }).id;
}
const customer = async (name: string) => (await owner.call('POST', `/sp/${spA1}/customers`, { name, type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: String(4400000000000 + Math.floor(Math.random() * 1e6)), address: 'Ulica 1', city: 'Banja Luka' })).body.id as string;

/** Upload → worker → statement and lines (the same path as the statements slice). */
async function importStatement(s: ParsedStatement, salt: string) {
  const bytes = pdf([s], salt);
  const urls = await accountant.call('POST', `/sp/${spA1}/statements/upload-urls`, { files: [{ file_name: `${salt}.pdf`, size_bytes: bytes.byteLength }] });
  const put = await h.fastify.inject({ method: 'PUT', url: urls.body.uploads[0].url, headers: { 'content-type': 'application/pdf' }, payload: bytes });
  expect(put.statusCode).toBe(204);
  await accountant.call('POST', `/sp/${spA1}/statements`, { upload_ids: [urls.body.uploads[0].upload_id] });
  await h.t.db.runCrossFirm('test: move time', (tx) => tx.execute(sql`UPDATE statement_upload SET started_at = started_at - interval '2 minutes' WHERE started_at IS NOT NULL`));
  await processor.tick();
  const list = (await accountant.call('POST', `/sp/${spA1}/statements/query`, { first: 50 })).body.items as any[];
  return list.find((x) => x.statement_number === s.statement_number)!;
}
const lines = async (statementNo?: string) => {
  const all = (await accountant.call('POST', `/sp/${spA1}/transactions/query`, { first: 200, sort: [{ field: 'posted_at', direction: 'asc' }] })).body.items as any[];
  return statementNo ? all.filter((l) => l.statement === statementNo) : all;
};
const lineOf = async (statementNo: string, text: string) => (await lines(statementNo)).find((l) => l.counterparty.includes(text) || l.description.includes(text));
const invoice = async (key: string) => (await owner.call('GET', `/sp/${spA1}/invoices/${inv[key]}`)).body;
const decide = (c: typeof owner, l: { id: string; version: number }, body: Record<string, unknown>) =>
  c.call('POST', `/sp/${spA1}/transactions/${l.id}/decide`, { expected_version: l.version, ...body });
/** A statement with one open warning stays unbooked, so what is decided before booking can be seen; resolving the warning books it. */
const held = (s: ParsedStatement): ParsedStatement => ({ ...s, warnings: [{ code: 'LOW_CONFIDENCE', row: 1, detail: 'amount' }] });
const release = async (s: { id: string }) => accountant.call('POST', `/sp/${spA1}/statements/${s.id}/warnings/0/resolve`);
/** Live income-book entries of SP A1 (business 13.3.1: every booked inflow is one entry per payment). */
const entries = async () => (await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT total::text AS total, source, description, posted_at::text AS posted_at, invoice_payment_id FROM income_entry WHERE sp_id = ${spA1} AND status = 'ACTIVE' ORDER BY entry_number`))).rows as any[];
const payments = async () => (await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT source, amount, line_id FROM invoice_payment WHERE sp_id = ${spA1} ORDER BY created_at`))).rows as any[];

beforeAll(async () => {
  h = await startHarness();
  processor = h.app.get(StatementProcessor, { strict: false });
  parser = h.app.get(FakeDocumentParser, { strict: false });
  ai = h.app.get(FakeAiAssist, { strict: false });
  void parser;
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
  for (const n of ['Acme d.o.o.', 'Beta d.o.o.', 'Gamma GmbH', 'Delta d.o.o.', 'Epsilon d.o.o.', 'Zeta d.o.o.', 'Amazon Europe']) cust[n.split(' ')[0]!] = await customer(n);
  inv['14'] = await seedInvoice(spA1, cust['Acme']!, '2026-014', '1200.00');
  inv['20'] = await seedInvoice(spA1, cust['Beta']!, '2026-020', '300.00');
  inv['21'] = await seedInvoice(spA1, cust['Beta']!, '2026-021', '300.00');
  inv['30'] = await seedInvoice(spA1, cust['Gamma']!, '2026-030', '500.00', 'EUR');
  inv['40'] = await seedInvoice(spA1, cust['Delta']!, '2026-040', '1000.00');
  inv['50'] = await seedInvoice(spA1, cust['Epsilon']!, '2026-050', '1200.00');
  inv['60'] = await seedInvoice(spA1, cust['Zeta']!, '2026-060', '300.00');
  inv['61'] = await seedInvoice(spA1, cust['Zeta']!, '2026-061', '400.00');
});
afterAll(async () => { await h?.stop(); });

describe('inflows: decide, book, undo (AC-12.2.1 to 12.2.7)', () => {
  let s1: any;
  it('applies CERTAIN lines and asks about the rest; nothing is written until the statement is booked', async () => {
    s1 = await importStatement(held(statement([
      { posted_at: '2026-10-05', amount: '1200.00', counterparty_name: 'ACME DOO', description: 'Uplata po fakturi 2026-014' },
      { posted_at: '2026-10-06', amount: '600.00', counterparty_name: 'BETA DOO', description: 'placanje 2026-020 i 2026-021' },
      { posted_at: '2026-10-07', amount: '977.92', counterparty_name: 'GAMMA GMBH', description: 'invoice 2026-030' },
      { posted_at: '2026-10-08', amount: '1165.00', counterparty_name: 'EPSILON DOO', description: 'faktura 2026-050' },
      { posted_at: '2026-10-09', amount: '250.00', counterparty_name: 'DELTA DOO', description: 'rata po fakturi 2026-040' },
    ], '10/2026', '2026-10')), 's1');
    expect(s1.status).toBe('PARSED');
    expect(await lineOf('10/2026', 'ACME')).toMatchObject({ resolution: 'AUTO', class: 'CUSTOMER_PAYMENT', band: 'CERTAIN', matched_invoice_id: inv['14'] });
    expect(await lineOf('10/2026', 'BETA')).toMatchObject({ resolution: 'AUTO', class: 'CUSTOMER_PAYMENT' });
    expect(await lineOf('10/2026', 'GAMMA')).toMatchObject({ resolution: 'AUTO' });
    expect(await lineOf('10/2026', 'EPSILON')).toMatchObject({ resolution: 'REVIEW', review_type: 'IN_DIFF' });
    expect(await lineOf('10/2026', 'DELTA')).toMatchObject({ resolution: 'REVIEW', review_type: 'IN_DIFF' });
    expect((await invoice('14')).status).toBe('ISSUED');
    expect(await payments()).toHaveLength(0);
  });

  it('booking writes the payments and recomputes the invoices (EUR peg exact, split in two)', async () => {
    const res = await release(s1);
    expect(res.body).toMatchObject({ status: 'BOOKED', bookable: false, blocked_by: null });
    expect(await invoice('14')).toMatchObject({ status: 'PAID', paid_amount: '1200.00', open_amount: '0.00' });
    expect(await invoice('20')).toMatchObject({ status: 'PAID' });
    expect(await invoice('21')).toMatchObject({ status: 'PAID' });
    expect(await invoice('30')).toMatchObject({ status: 'PAID', paid_amount: '500.00' });
    const rows = await payments();
    expect(rows).toHaveLength(4);
    expect(rows.every((p) => p.source === 'STATEMENT' && p.line_id)).toBe(true);
    // Each payment is an income-book entry in BAM on the bank date, with no click (AC-13.1); the EUR invoice is booked at the BAM line amount.
    const book1 = await entries();
    expect(book1.map((e) => e.total).sort()).toEqual(['1200.00', '300.00', '300.00', '977.92']);
    expect(book1.every((e) => e.source === 'STATEMENT' && e.invoice_payment_id)).toBe(true);
    expect(book1.find((e) => e.total === '1200.00')).toMatchObject({ posted_at: '2026-10-05', description: '2026-014 · Acme d.o.o. · Izvod 10/2026' });
    // Idempotent: re-running the engine creates nothing new.
    await accountant.call('POST', `/sp/${spA1}/matching/run`);
    expect(await payments()).toHaveLength(4);
    expect(await entries()).toHaveLength(4);
  });

  it('a small shortfall is closed with a difference (AC-12.2.3); a partial amount leaves the invoice open', async () => {
    const eps = await lineOf('10/2026', 'EPSILON');
    expect(eps.review_type).toBe('IN_DIFF');
    const detail = (await accountant.call('GET', `/sp/${spA1}/transactions/${eps.id}`)).body;
    expect(detail.suggestions[0]).toMatchObject({ write_off: true, allocations: [{ invoice_id: inv['50'], amount: '1165.00' }] });
    const done = await decide(accountant, eps, { action: 'ACCEPT' });
    expect(done.body).toMatchObject({ resolution: 'CONFIRMED', matched_invoice_id: inv['50'] });
    expect(await invoice('50')).toMatchObject({ status: 'PAID', paid_amount: '1165.00' });

    const delta = await lineOf('10/2026', 'DELTA');
    const partial = await decide(accountant, delta, { action: 'CHOOSE', class: 'CUSTOMER_PAYMENT', allocations: [{ invoice_id: inv['40'], amount: '250.00' }] });
    expect(partial.status).toBe(200);
    expect(await invoice('40')).toMatchObject({ status: 'PARTIALLY_PAID', paid_amount: '250.00', open_amount: '750.00' });
    expect((await entries()).map((e) => e.total)).toEqual(expect.arrayContaining(['1165.00', '250.00']));
    expect(await entries()).toHaveLength(6);
  });

  it('validates allocations: an invoice that is not open, or more than the line, is refused', async () => {
    const delta = await lineOf('10/2026', 'DELTA');
    const undo = await decide(accountant, delta, { action: 'UNDO' });
    expect(undo.body.resolution).toBe('REVIEW');
    expect(await entries()).toHaveLength(5);
    const tooMuch = await decide(accountant, undo.body, { action: 'CHOOSE', class: 'CUSTOMER_PAYMENT', allocations: [{ invoice_id: inv['40'], amount: '300.00' }] });
    expect(tooMuch.status).toBe(400);
    const paid = await decide(accountant, undo.body, { action: 'CHOOSE', class: 'CUSTOMER_PAYMENT', allocations: [{ invoice_id: inv['14'], amount: '10.00' }] });
    expect(paid.status).toBe(400);
  });

  it('undo reverses every effect and returns the line to review with the same suggestion (AC-12.2.7); undoing a split reopens both invoices', async () => {
    const acme = await lineOf('10/2026', 'ACME');
    const undone = await decide(accountant, acme, { action: 'UNDO' });
    expect(undone.body).toMatchObject({ resolution: 'REVIEW', review_type: 'IN_MATCH' });
    expect(undone.body.suggestions[0]).toMatchObject({ class: 'CUSTOMER_PAYMENT', invoice_number: '2026-014', allocations: [{ invoice_id: inv['14'], amount: '1200.00' }] });
    expect(await invoice('14')).toMatchObject({ status: 'ISSUED', paid_amount: '0.00' });

    const beta = await lineOf('10/2026', 'BETA');
    await decide(accountant, beta, { action: 'UNDO' });
    expect(await invoice('20')).toMatchObject({ status: 'ISSUED' });
    expect(await invoice('21')).toMatchObject({ status: 'ISSUED' });
    // Undo storno-es the line's entries (business 13.4), both halves of a split.
    expect((await entries()).map((e) => e.total).sort()).toEqual(['1165.00', '977.92']);

    // A human accepting the returned suggestion in the booked statement acts at once.
    const again = await decide(accountant, undone.body, { action: 'ACCEPT' });
    expect(again.body.resolution).toBe('CONFIRMED');
    expect(await invoice('14')).toMatchObject({ status: 'PAID' });
    expect(await entries()).toHaveLength(3);
  });

  it('income without an invoice is one entry in the SP default column; undo storno-es it', async () => {
    const delta = await lineOf('10/2026', 'DELTA');
    const chosen = await decide(accountant, delta, { action: 'CHOOSE', class: 'INCOME_NO_INVOICE' });
    expect(chosen.status).toBe(200);
    expect((await entries()).find((e) => e.total === '250.00')).toMatchObject({ source: 'STATEMENT', description: 'DELTA DOO · Izvod 10/2026', invoice_payment_id: null });
    await decide(accountant, chosen.body, { action: 'UNDO' });
    expect((await entries()).some((e) => e.total === '250.00')).toBe(false);
  });

  it('deleting the statement reverses what its lines did', async () => {
    const del = await accountant.call('DELETE', `/sp/${spA1}/statements/${s1.id}`);
    expect(del.status).toBe(200);
    expect(await payments()).toHaveLength(0);
    expect(await entries()).toHaveLength(0);
    for (const k of ['14', '30', '40', '50']) expect((await invoice(k)).status).toBe('ISSUED');
    expect((await invoice('50')).paid_amount).toBe('0.00');
  });

  it('income without an invoice decided before booking is written when the statement is booked', async () => {
    const s = await importStatement(held(statement([{ posted_at: '2026-11-03', amount: '75.50', counterparty_name: 'NEPOZNAT UPLATILAC', description: 'Uplata' }], '11/2026', '2026-11')), 's-income');
    const line = await lineOf('11/2026', 'NEPOZNAT');
    expect((await decide(accountant, line, { action: 'CHOOSE', class: 'INCOME_NO_INVOICE' })).status).toBe(200);
    expect(await entries()).toHaveLength(0);
    expect((await release(s)).body.status).toBe('BOOKED');
    expect(await entries()).toEqual([expect.objectContaining({ total: '75.50', posted_at: '2026-11-03', description: 'NEPOZNAT UPLATILAC · Izvod 11/2026' })]);
    const after = (await accountant.call('POST', `/sp/${spA1}/statements/query`, { first: 50 })).body.items.find((x: any) => x.id === s.id);
    expect((await accountant.call('DELETE', `/sp/${spA1}/statements/${after.id}`)).status).toBe(200);
    expect(await entries()).toHaveLength(0);
  });
});

describe('suggestions, bulk accept and learning', () => {
  it('a unique split by customer is a HIGH suggestion; "Prihvati sve" accepts it and skips the rest', async () => {
    const s2 = await importStatement(statement([
      { posted_at: '2026-10-10', amount: '700.00', counterparty_name: 'ZETA DOO', description: 'placanje' },
      { posted_at: '2026-10-11', amount: '-10.00', counterparty_name: 'NEPOZNATO', description: 'nesto' },
    ], '10/2026-b', '2026-10'), 's2');
    expect(s2.status).toBe('BOOKED');
    const zeta = await lineOf('10/2026-b', 'ZETA');
    expect(zeta).toMatchObject({ resolution: 'REVIEW', band: 'HIGH' });
    const unknown = await lineOf('10/2026-b', 'NEPOZNATO');
    const summary = await accountant.call('GET', `/sp/${spA1}/review/summary`);
    expect(summary.body).toMatchObject({ total: 2, acceptable: 1 });
    expect((await spUser.call('POST', `/sp/${spA1}/review/accept-all`, { ids: [zeta.id] })).status).toBe(403);
    const res = await accountant.call('POST', `/sp/${spA1}/review/accept-all`, { ids: [zeta.id, unknown.id] });
    expect(res.body).toEqual({ done: 1, skipped: 1 });
    expect(await invoice('60')).toMatchObject({ status: 'PAID' });
    expect(await invoice('61')).toMatchObject({ status: 'PAID' });
  });

  it('a learned account alias makes the next exact payment AUTO (AC-12.2.5); a payer linked to two customers becomes shared', async () => {
    const s3 = await importStatement(statement([
      { posted_at: '2026-11-02', amount: '300.00', counterparty_name: 'DE PAYER', counterparty_account: 'DE89370400440532013000', description: 'x' },
    ], '11/2026', '2026-11'), 's3');
    const line = await lineOf('11/2026', 'DE PAYER');
    expect(line.resolution).toBe('REVIEW_NO_SUGGESTION');
    const extra = await seedInvoice(spA1, cust['Delta']!, '2026-070', '300.00');
    const linked = await decide(accountant, line, { action: 'CHOOSE', class: 'CUSTOMER_PAYMENT', invoice_id: extra });
    expect(linked.status).toBe(200);
    const rules = (await accountant.call('POST', `/sp/${spA1}/rules/query`, { first: 50 })).body.items as any[];
    expect(rules.filter((r) => r.customer_id === cust['Delta'] && r.key !== 'delta').map((r) => r.key_type).sort()).toEqual(['ACCOUNT', 'NAME_KEY']);

    const next = await seedInvoice(spA1, cust['Delta']!, '2026-071', '450.00');
    await importStatement(statement([
      { posted_at: '2026-11-20', amount: '450.00', counterparty_name: 'SOMETHING ELSE', counterparty_account: 'DE89370400440532013000', description: 'no number here' },
    ], '11/2026-b', '2026-11'), 's3b');
    // Delta now has the 750.00 balance of 2026-040 open as well, so IN-C3 (exactly one open invoice) must NOT fire: ask.
    expect(await lineOf('11/2026-b', 'SOMETHING')).toMatchObject({ resolution: 'REVIEW' });
    void s3; void next;

    // Link the same account to a second customer: the alias is shared and stops being evidence.
    const other2 = await lineOf('11/2026-b', 'SOMETHING');
    const betaInvoice = await seedInvoice(spA1, cust['Beta']!, '2026-072', '450.00');
    await decide(accountant, other2, { action: 'CHOOSE', class: 'CUSTOMER_PAYMENT', invoice_id: betaInvoice }).then((r) => expect(r.status).toBe(200));
    const after = (await accountant.call('POST', `/sp/${spA1}/rules/query`, { first: 50 })).body.items as any[];
    expect(after.find((r) => r.key_type === 'ACCOUNT')).toMatchObject({ shared: true, status: 'SUGGEST' });
  });
});

describe('the SP user, rules and Q-T-01 / Q-T-02', () => {
  let ruleId: string;
  it('an SP user sees and answers only what was forwarded; what they teach is a suggestion until an accountant confirms it', async () => {
    await importStatement(statement([
      { posted_at: '2026-12-02', amount: '90.00', counterparty_name: 'PLATFORMA XYZ', description: 'payout' },
      { posted_at: '2026-12-03', amount: '-33.00', counterparty_name: 'DOBAVLJAC QWE', description: 'racun' },
    ], '12/2026', '2026-12'), 's4');
    const xyz = await lineOf('12/2026', 'PLATFORMA');
    const qwe = await lineOf('12/2026', 'DOBAVLJAC');
    // Not forwarded yet: the SP user has no questions and cannot answer.
    expect((await spUser.call('POST', `/sp/${spA1}/review/mine/query`, { first: 10 })).body.items).toHaveLength(0);
    expect((await decide(spUser, xyz, { action: 'IGNORE' })).status).toBe(403);
    expect((await spUser.call('POST', `/sp/${spA1}/review/query`, { first: 10 })).status).toBe(403);
    expect((await spUser.call('POST', `/sp/${spA1}/review/ask-sp`, { ids: [xyz.id] })).status).toBe(403);

    expect((await accountant.call('POST', `/sp/${spA1}/review/ask-sp`, { ids: [xyz.id] })).body).toEqual({ done: 1, skipped: 0 });
    const mine = (await spUser.call('POST', `/sp/${spA1}/review/mine/query`, { first: 10 })).body.items as any[];
    expect(mine.map((m) => m.id)).toEqual([xyz.id]);
    expect((await spUser.call('GET', `/sp/${spA1}/review/summary`)).body.total).toBe(1);
    // A line that was not forwarded stays out of reach.
    expect((await decide(spUser, qwe, { action: 'IGNORE' })).status).toBe(403);

    const answered = await decide(spUser, (await spUser.call('GET', `/sp/${spA1}/transactions/${xyz.id}`)).body, { action: 'CHOOSE', class: 'INCOME_NO_INVOICE', customer_id: cust['Amazon'] });
    expect(answered.body).toMatchObject({ resolution: 'MANUAL', ask_sp: false });
    const rule = (await accountant.call('POST', `/sp/${spA1}/rules/query`, { first: 50 })).body.items.find((r: any) => r.key === 'platforma xyz');
    expect(rule).toMatchObject({ status: 'SUGGEST', created_by_actor_type: 'sp_user', taught_by_sp_user: true });
    ruleId = rule.id;
  });

  it('an accountant confirms, edits and deletes rules; the SP user cannot touch them; rules are tenant-isolated', async () => {
    expect((await spUser.call('POST', `/sp/${spA1}/rules/${ruleId}/confirm`)).status).toBe(403);
    expect((await spUser.call('POST', `/sp/${spA1}/rules/query`, { first: 5 })).status).toBe(403);
    expect((await other.call('POST', `/sp/${spA1}/rules/query`, { first: 5 })).status).toBe(404);
    const confirmed = await accountant.call('POST', `/sp/${spA1}/rules/${ruleId}/confirm`);
    expect(confirmed.body).toMatchObject({ status: 'TRUSTED', taught_by_sp_user: false });
    const disabled = await accountant.call('PATCH', `/sp/${spA1}/rules/${ruleId}`, { expected_version: confirmed.body.version, status: 'DISABLED' });
    expect(disabled.body.status).toBe('DISABLED');
    expect((await accountant.call('PATCH', `/sp/${spA1}/rules/${ruleId}`, { expected_version: 1, status: 'TRUSTED' })).status).toBe(409);
    expect((await accountant.call('DELETE', `/sp/${spA1}/rules/${ruleId}`)).status).toBe(200);
    expect((await accountant.call('GET', `/sp/${spA2}/review/summary`)).status).toBe(403);
    void spB1;
  });
});

describe('an uploaded invoice meets the payment that waited for it (business 12.1.7, 12.5.5)', () => {
  /** Upload and manual entry, then the confirmation: no OCR needed. */
  async function uploadInvoice(c: typeof owner, number: string, total: string, extra: Record<string, unknown> = {}) {
    const bytes = Buffer.from(`%PDF-1.4\n%${number}-${Math.random()}\n<< /Type /Page >>`);
    const urls = await c.call('POST', `/sp/${spA1}/documents/upload-urls`, { kind: 'ISSUED_INVOICE', files: [{ file_name: `${number}.pdf`, size_bytes: bytes.byteLength }] });
    const id = urls.body.uploads[0].document_id;
    await h.fastify.inject({ method: 'PUT', url: urls.body.uploads[0].url, headers: { 'content-type': 'application/octet-stream' }, payload: bytes });
    await c.call('POST', `/sp/${spA1}/documents`, { document_ids: [id] });
    const m = await c.call('POST', `/sp/${spA1}/documents/manual`, { document_ids: [id] });
    return c.call('POST', `/sp/${spA1}/documents/${id}/confirm`, {
      expected_version: m.body.items[0].version, number, issued_at: day(-5), due_at: day(10), currency: 'BAM', total, counterparty_name: 'Omega d.o.o.', customer_id: cust['Omega'], ...extra,
    });
  }
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const recent = (lines: L[], number: string) => ({ ...statement(lines, number, '2026-01'), period_from: day(-3), period_to: day(-1) });
  let s: any;

  beforeAll(async () => {
    cust['Omega'] = await customer('Omega d.o.o.');
    s = await importStatement(recent([
      { posted_at: day(-2), amount: '777.00', counterparty_name: 'Nepoznat platilac' },
      { posted_at: day(-2), amount: '888.00', counterparty_name: 'Omega d.o.o.', description: 'Uplata po fakturi UP-888/26' },
      { posted_at: day(-2), amount: '999.00', counterparty_name: 'Treci platilac' },
    ], '90'), 'uploaded-invoice');
  });

  it('started from a line: confirming links the line to the invoice, whoever the payer is, and pays it at once in the booked statement', async () => {
    const line = await lineOf('90', 'Nepoznat');
    expect(line.resolution).toBe('REVIEW_NO_SUGGESTION');
    const done = await uploadInvoice(accountant, 'UP-777/26', '777.00', { line_id: line.id });
    expect(done.status).toBe(200);
    expect(await lineOf('90', 'Nepoznat')).toMatchObject({ resolution: 'MANUAL', class: 'CUSTOMER_PAYMENT' });
    expect((await accountant.call('GET', `/sp/${spA1}/statements/${s.id}`)).body.status).toBe('BOOKED');
    expect((await owner.call('GET', `/sp/${spA1}/invoices/${done.body.result.id}`)).body).toMatchObject({ status: 'PAID', source: 'UPLOADED' });
  });

  it('uploaded by the SP user with no line: the engine finds the payment; other open lines are untouched', async () => {
    const before = await lineOf('90', 'Treci');
    const done = await uploadInvoice(spUser, 'UP-888/26', '888.00');
    expect(done.status).toBe(200);
    const line = (await accountant.call('GET', `/sp/${spA1}/transactions/${(await lineOf('90', 'Omega')).id}`)).body;
    const named = [line.matched_invoice_id, ...line.suggestions.map((x: any) => x.invoice_id)];
    expect(named).toContain(done.body.result.id);
    expect((await lineOf('90', 'Treci')).version).toBe(before.version);
  });

  it('a line that cannot take the invoice leaves both: the invoice is saved, the line stays as it was', async () => {
    const settled = await lineOf('90', 'Nepoznat');
    const done = await uploadInvoice(accountant, 'UP-111/26', '111.00', { line_id: settled.id });
    expect(done.status).toBe(200);
    expect((await lineOf('90', 'Nepoznat')).version).toBe(settled.version);
  });

  it('an SP user cannot settle a line that was not forwarded to them; nothing is saved', async () => {
    const line = await lineOf('90', 'Treci');
    expect((await uploadInvoice(spUser, 'UP-999/26', '999.00', { line_id: line.id })).status).toBe(403);
    expect((await lineOf('90', 'Treci')).version).toBe(line.version);
    const found = await owner.call('POST', `/sp/${spA1}/invoices/query`, { first: 200 });
    expect(found.body.items.some((x: any) => x.number === 'UP-999/26')).toBe(false);
  });

  describe('the payment was already booked as income without an invoice', () => {
    const incomeOf = async (lineId: string) => ((await owner.call('POST', `/sp/${spA1}/income-book/query`, { first: 200 })).body.items as any[])
      .filter((e) => e.statement_line_id === lineId && e.status === 'ACTIVE' && Number(e.total) > 0);

    beforeAll(async () => {
      cust['Sigma'] = await customer('Sigma d.o.o.');
      await importStatement({ ...statement([
        { posted_at: day(-5), amount: '432.10', counterparty_name: 'SIGMA DOO BANJA LUKA', description: 'Uplata' },
        { posted_at: day(-5), amount: '543.21', counterparty_name: 'Cetvrti platilac', description: 'Uplata' },
      ], '91', '2026-01'), period_from: day(-6), period_to: day(-5) }, 'income-first');
      for (const text of ['SIGMA', 'Cetvrti']) {
        const l = await lineOf('91', text);
        expect((await decide(accountant, l!, { action: 'CHOOSE', class: 'INCOME_NO_INVOICE' })).status).toBe(200);
      }
    });

    it('the invoice of the same customer for the same amount takes the payment: paid, and the income is counted once', async () => {
      const before = await lineOf('91', 'SIGMA');
      expect(before).toMatchObject({ resolution: 'MANUAL', class: 'INCOME_NO_INVOICE' });
      expect(await incomeOf(before!.id)).toMatchObject([{ total: '432.10', invoice_id: null }]);
      const done = await uploadInvoice(accountant, 'UP-432/26', '432.10', { counterparty_name: 'Sigma d.o.o.', customer_id: cust['Sigma'] });
      expect(done.status).toBe(200);
      expect(await lineOf('91', 'SIGMA')).toMatchObject({ resolution: 'AUTO', class: 'CUSTOMER_PAYMENT', matched_invoice_id: done.body.result.id });
      expect((await owner.call('GET', `/sp/${spA1}/invoices/${done.body.result.id}`)).body).toMatchObject({ status: 'PAID', paid_amount: '432.10' });
      expect(await incomeOf(before!.id)).toMatchObject([{ total: '432.10', invoice_id: done.body.result.id }]);
    });

    it('another payer, or another amount, keeps its decision and the invoice stays open', async () => {
      const other = await lineOf('91', 'Cetvrti');
      const samePayerOtherAmount = await uploadInvoice(accountant, 'UP-500/26', '500.00', { counterparty_name: 'Sigma d.o.o.', customer_id: cust['Sigma'] });
      const otherPayerSameAmount = await uploadInvoice(accountant, 'UP-543/26', '543.21', { counterparty_name: 'Sigma d.o.o.', customer_id: cust['Sigma'] });
      for (const r of [samePayerOtherAmount, otherPayerSameAmount]) {
        expect((await owner.call('GET', `/sp/${spA1}/invoices/${r.body.result.id}`)).body.status).not.toBe('PAID');
      }
      expect(await lineOf('91', 'Cetvrti')).toMatchObject({ version: other!.version, class: 'INCOME_NO_INVOICE' });
    });
  });
});

describe('the AI layer (AC-12.4.4, AC-12.4.5)', () => {
  const stmtLines: L[] = [
    { posted_at: '2027-01-05', amount: '90.00', counterparty_name: 'AMAZON EU S.A R.L.', counterparty_account: 'LU280019400644750000', description: 'payout JMBG 0101990123456 ref 5620071234' },
    { posted_at: '2027-01-06', amount: '95.00', counterparty_name: 'NEPOZNAT PLATILAC', description: 'payout' },
  ];
  it('adds a capped suggestion from a validated answer; the payload carries no account numbers or JMBG', async () => {
    ai.reset();
    ai.answers((req) => req.lines.map((l) => ({ line_id: l.id, class: 'INCOME_NO_INVOICE', class_confidence: 1, customer_id: cust['Amazon'], invoice_ids: [], explanation: 'Isplata platforme' })));
    await importStatement(statement(stmtLines, '01/2027', '2027-01'), 's5');
    const line = await lineOf('01/2027', 'AMAZON');
    // The name resembles the customer (60) and the AI agrees: +10, never more.
    expect(line).toMatchObject({ resolution: 'REVIEW', class: 'INCOME_NO_INVOICE', confidence: 70, band: 'MEDIUM' });
    const unknown = await lineOf('01/2027', 'NEPOZNAT');
    // Nothing deterministic: the AI alone is capped below HIGH (max 84).
    expect(unknown).toMatchObject({ resolution: 'REVIEW', class: 'INCOME_NO_INVOICE', confidence: 84, band: 'MEDIUM' });
    const detail = (await accountant.call('GET', `/sp/${spA1}/transactions/${unknown.id}`)).body;
    expect(detail.suggestions[0]).toMatchObject({ source: 'AI', customer_id: cust['Amazon'] });
    const payload = JSON.stringify(ai.requests);
    expect(payload).not.toContain('LU280019400644750000');
    expect(payload).not.toContain('0101990123456');
    expect(payload).not.toContain('5620071234');
    expect(payload).not.toContain('counterparty_account');
    const calls = await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT outcome, line_count, tokens_in FROM match_ai_call WHERE sp_id = ${spA1}`));
    expect(calls.rows[0]).toMatchObject({ outcome: 'OK', line_count: 2 });
  });

  it('with the provider down the statement still imports; the line is marked and has no AI suggestion', async () => {
    ai.reset();
    ai.fail();
    await importStatement(statement([{ posted_at: '2027-02-05', amount: '91.00', counterparty_name: 'AMAZON EU S.A R.L.', description: 'payout' }], '02/2027', '2027-02'), 's6');
    const line = await lineOf('02/2027', 'AMAZON');
    expect(line.resolution).toMatch(/^REVIEW/);
    const raw = await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT ai_unavailable FROM statement_line WHERE id = ${line.id}`));
    expect(raw.rows[0]).toMatchObject({ ai_unavailable: true });
    expect((await accountant.call('GET', `/sp/${spA1}/transactions/${line.id}`)).body.suggestions.some((s: any) => s.source === 'AI')).toBe(false);
  });

  it('over the firm daily AI allowance no call is made and the line reads as AI unavailable', async () => {
    ai.reset();
    ai.limits = { maxCallsPerFirmDay: 1, maxCostMicrosPerFirmDay: 1_000_000_000 };
    await importStatement(statement([{ posted_at: '2027-02-06', amount: '92.00', counterparty_name: 'AMAZON EU S.A R.L.', description: 'payout' }], '02/2027b', '2027-02'), 's6b');
    expect(ai.requests).toHaveLength(0);
    const line = await lineOf('02/2027b', 'AMAZON');
    const raw = await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT ai_unavailable FROM statement_line WHERE id = ${line.id}`));
    expect(raw.rows[0]).toMatchObject({ ai_unavailable: true });
    ai.reset();
  });

  it('invalid or invented answers are ignored, never applied', async () => {
    ai.reset();
    ai.answers((req) => req.lines.map((l) => ({ line_id: l.id, class: 'INCOME_NO_INVOICE', class_confidence: 1, customer_id: '00000000-0000-7000-8000-0000000000ff', invoice_ids: [] })));
    await importStatement(statement([{ posted_at: '2027-03-05', amount: '92.00', counterparty_name: 'AMAZON EU S.A R.L.', description: 'payout' }], '03/2027', '2027-03'), 's7');
    const line = await lineOf('03/2027', 'AMAZON');
    expect(line.resolution).toMatch(/^REVIEW/);
    expect(line.matched_customer_id).toBeNull();
    ai.reset();
  });
});

describe('firm-wide bank transactions (business 12.5.5)', () => {
  const firmLines = async (c: typeof owner, filter?: unknown) =>
    (await c.call('POST', '/firm/transactions/query', { first: 200, include_total: true, ...(filter ? { filter } : {}) })).body;

  it('lists every line of the firm with its SP and work-queue state; the open queues match the SP review queue', async () => {
    const all = await firmLines(owner);
    expect(all.items.length).toBeGreaterThan(0);
    expect(all.items.every((l: any) => l.sp_id === spA1 && l.sp_name === 'SP A1')).toBe(true);
    const review = (await accountant.call('POST', `/sp/${spA1}/review/query`, { first: 200 })).body.items as any[];
    const open = await firmLines(owner, { and: [{ queue: { in: ['NEEDS_REVIEW', 'WAITING_SP'] } }] });
    expect((await firmLines(owner, { and: [{ blocks_send: { eq: true } }] })).items.map((l: any) => l.id).sort()).toEqual(open.items.map((l: any) => l.id).sort());
    expect(open.items.map((l: any) => l.id).sort()).toEqual(review.map((l) => l.id).sort());
    for (const l of open.items) expect(l.queue).toBe(l.ask_sp ? 'WAITING_SP' : 'NEEDS_REVIEW');
    // Every open line says what it needs, even when the engine found no candidate at all.
    for (const l of open.items) expect(l.review_type ?? (l.direction === 'IN' ? 'IN_UNKNOWN' : 'OUT_CATEGORY')).toBe(l.review_type);
    const noInvoice = await firmLines(owner, { and: [{ review_type: { in: ['IN_UNKNOWN'] } }] });
    expect(noInvoice.items.every((l: any) => l.direction === 'IN')).toBe(true);
    const matched = all.items.filter((l: any) => ['AUTO', 'CONFIRMED', 'MANUAL'].includes(l.resolution));
    expect(matched.every((l: any) => l.queue === 'MATCHED')).toBe(true);
    // Filter by SP and search by its name.
    expect((await firmLines(owner, { and: [{ sp_id: { in: [spA2] } }] })).items).toHaveLength(0);
    expect((await owner.call('POST', '/firm/transactions/query', { first: 5, q: 'sp a1' })).body.items.length).toBeGreaterThan(0);
  });

  it('the summary counts what blocks the send, by type, and agrees with the overview', async () => {
    const s = (await owner.call('GET', '/firm/transactions/summary')).body;
    const review = (await accountant.call('POST', `/sp/${spA1}/review/query`, { first: 200 })).body.items as any[];
    expect(s.needs_review + s.waiting_sp).toBe(review.length);
    expect(s.waiting_sp).toBe(review.filter((l) => l.ask_sp).length);
    expect(s.by_type.reduce((a: number, x: any) => a + x.count, 0)).toBe(review.length);
    expect(s.blocked_sps).toBe(review.length > 0 ? 1 : 0);
    const ov = (await owner.call('POST', '/firm/overview/query', { first: 10, month: '2026-09' })).body.items as any[];
    expect(ov.find((r) => r.id === spA1)?.review_count).toBe(review.length);
  });

  it('an accountant sees assigned SPs only; another firm sees nothing; an SP user is refused', async () => {
    expect((await firmLines(accountant)).items.length).toBe((await firmLines(owner)).items.length);
    await h.t.db.runCrossFirm('test: unassign', (tx) => tx.execute(sql`DELETE FROM sp_assignment WHERE sp_id = ${spA1}`));
    expect((await firmLines(accountant)).items).toHaveLength(0);
    expect((await accountant.call('GET', '/firm/transactions/summary')).body).toMatchObject({ needs_review: 0, waiting_sp: 0, blocked_sps: 0 });
    expect((await firmLines(other)).items).toHaveLength(0);
    expect((await spUser.call('POST', '/firm/transactions/query', { first: 10 })).status).toBe(403);
  });
});
