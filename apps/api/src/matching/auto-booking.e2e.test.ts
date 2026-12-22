import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { StatementProcessor } from '../statements/processing/statement-processor';
import { StatementBackfill } from '../statements/statement-backfill';
import type { ParsedLine, ParsedStatement } from '../statements/ports';
import { TaxClock } from '../taxes/config/clock';

/** A statement books itself and everything that follows from it is there with no click (business 12.1.8, 14.1, 15.2). */
let h: Harness;
let firm: string;
let owner: ReturnType<Harness['client']>;
let processor: StatementProcessor;

type L = Partial<ParsedLine> & Pick<ParsedLine, 'posted_at' | 'amount' | 'counterparty_name'>;
let account = 0;
function statement(lines: L[], number: string, month: string, over: Partial<ParsedStatement> = {}): ParsedStatement {
  const full = lines.map((l, i) => ({ description: '', bank_reference: `BR-${number}-${i}`, ...l })) as ParsedLine[];
  const cents = (m: string) => Math.round(Number(m) * 100);
  const inn = full.filter((l) => !l.amount.startsWith('-')).reduce((s, l) => s + cents(l.amount), 0);
  const out = full.filter((l) => l.amount.startsWith('-')).reduce((s, l) => s - cents(l.amount), 0);
  const fmt = (c: number) => (c / 100).toFixed(2);
  return {
    bank_name: 'Nova banka', account_number: `555-000-${String(++account).padStart(7, '0')}-11`, iban: null, statement_number: number, period_from: `${month}-01`, period_to: `${month}-28`, currency: 'BAM',
    opening_balance: '10000.00', closing_balance: fmt(1_000_000 + inn - out), total_in: fmt(inn), total_out: fmt(out), warnings: [], lines: full, ...over,
  };
}
const q = <T = any>(text: ReturnType<typeof sql>) => h.t.db.runCrossFirm('test', async (tx) => (await tx.execute(text)).rows as T[]);

/** An entrepreneur with everything the calculation needs. */
async function newSp(name: string, complete = true): Promise<string> {
  const id = await h.fixtures.sp(firm, name);
  if (complete) await h.t.db.runCrossFirm('test fixture', (tx) => tx.update(schema.sp).set({ registrationDate: '2020-01-01', activityType: 'PRIMARY' }).where(eq(schema.sp.id, id)));
  return id;
}
async function newCustomer(sp: string, name: string): Promise<string> {
  const r = await owner.call('POST', `/sp/${sp}/customers`, { name, type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: String(4400000000000 + Math.floor(Math.random() * 1e6)), address: 'Ulica 1', city: 'Banja Luka' });
  return r.body.id as string;
}
const seedInvoice = async (sp: string, customer: string, number: string, total: string) => (await q<{ id: string }>(sql`
  INSERT INTO invoice (id, firm_id, sp_id, type, number, customer_id, issue_date, due_date, currency, total, status)
  VALUES (gen_random_uuid(), ${firm}, ${sp}, 'INVOICE', ${number}, ${customer}, '2026-09-20'::date, '2026-10-05'::date, 'BAM', ${total}, 'ISSUED') RETURNING id`))[0]!.id;

async function importStatement(sp: string, s: ParsedStatement) {
  const salt = `${sp}-${s.statement_number}`;
  const bytes = Buffer.from(`%PDF-1.4\n%${salt}\n%FAKE-STATEMENTS${JSON.stringify([s])}`);
  const urls = await owner.call('POST', `/sp/${sp}/statements/upload-urls`, { files: [{ file_name: 'izvod.pdf', size_bytes: bytes.byteLength }] });
  await h.fastify.inject({ method: 'PUT', url: urls.body.uploads[0].url, headers: { 'content-type': 'application/pdf' }, payload: bytes });
  await owner.call('POST', `/sp/${sp}/statements`, { upload_ids: [urls.body.uploads[0].upload_id] });
  await q(sql`UPDATE statement_upload SET started_at = started_at - interval '2 minutes' WHERE started_at IS NOT NULL`);
  await processor.tick();
  const list = (await owner.call('POST', `/sp/${sp}/statements/query`, { first: 50 })).body.items as any[];
  return list.find((x) => x.statement_number === s.statement_number)!;
}
const lineOf = async (sp: string, text: string) =>
  ((await owner.call('POST', `/sp/${sp}/transactions/query`, { first: 200 })).body.items as any[]).find((l) => `${l.counterparty} ${l.description}`.includes(text));
const decide = async (sp: string, text: string, body: Record<string, unknown>) => {
  const l = await lineOf(sp, text);
  return owner.call('POST', `/sp/${sp}/transactions/${l.id}/decide`, { expected_version: l.version, ...body });
};
const expenses = (sp: string) => q<any>(sql`SELECT id, class, title, supplier, amount::text AS amount, trim(currency) AS currency, amount_bam::text AS bam, date::text AS date, source, statement_line_id FROM expense WHERE sp_id = ${sp} AND status = 'ACTIVE' ORDER BY expense.amount DESC`);
const income = (sp: string) => q<any>(sql`SELECT total::text AS total FROM income_entry WHERE sp_id = ${sp} AND status = 'ACTIVE' ORDER BY total`);
const tax = async (sp: string, kind: string, month: number) => (await q<any>(sql`SELECT amount::text AS amount, paid_amount::text AS paid, frozen FROM tax_obligation WHERE sp_id = ${sp} AND kind = ${kind} AND period_year = 2026 AND period_month = ${month}`))[0];
const invoiceStatus = async (sp: string, id: string) => (await owner.call('GET', `/sp/${sp}/invoices/${id}`)).body.status;
/** Everything the bank wrote, to compare before and after. Versions included: "nothing changed" means no write either. */
const state = (sp: string) => q<any>(sql`SELECT
  (SELECT json_agg(x ORDER BY x.id) FROM (SELECT id, amount, line_id FROM invoice_payment WHERE sp_id = ${sp}) x) AS payments,
  (SELECT json_agg(x ORDER BY x.id) FROM (SELECT id, total, status FROM income_entry WHERE sp_id = ${sp}) x) AS income,
  (SELECT json_agg(x ORDER BY x.id) FROM (SELECT id, amount, status, version, statement_line_id FROM expense WHERE sp_id = ${sp}) x) AS expenses,
  (SELECT json_agg(x ORDER BY x.id) FROM (SELECT id, amount, paid_amount, version FROM tax_obligation WHERE sp_id = ${sp}) x) AS taxes,
  (SELECT json_agg(x ORDER BY x.id) FROM (SELECT id, status, version FROM statement WHERE sp_id = ${sp}) x) AS statements,
  (SELECT json_agg(x ORDER BY x.id) FROM (SELECT id, resolution, class, version FROM statement_line WHERE sp_id = ${sp}) x) AS lines`).then((r) => r[0]);

const CONTRIBUTIONS = '509.74';
const october = (sp: string) => [
  { posted_at: '2026-10-05', amount: '1200.00', counterparty_name: 'ACME DOO', description: `Uplata po fakturi ${sp.slice(-6)}-1` },
  { posted_at: '2026-10-06', amount: '-7.50', counterparty_name: '', description: 'Naknada za vođenje računa', },
  { posted_at: '2026-10-07', amount: '-89.90', counterparty_name: 'TELEKOM SRPSKE', description: 'Mjesecni racun' },
  { posted_at: '2026-10-19', amount: `-${CONTRIBUTIONS}`, counterparty_name: 'JRT RS', description: 'Vrsta prihoda: 712199 Period od 01.09.2026 do 30.09.2026' },
] as unknown as L[];

/** A rule the accountant taught and trusts: this payee is an expense. */
const trustExpense = async (sp: string) => {
  await importStatement(sp, statement([{ posted_at: '2026-09-07', amount: '-88.00', counterparty_name: 'TELEKOM SRPSKE', description: 'Mjesecni racun' }], 'teach', '2026-09'));
  expect((await decide(sp, 'TELEKOM', { action: 'CHOOSE', class: 'EXPENSE', remember: true })).status).toBe(200);
};

beforeAll(async () => {
  h = await startHarness();
  processor = h.app.get(StatementProcessor, { strict: false });
  h.app.get(TaxClock, { strict: false }).today = () => '2026-11-18';
  firm = await h.fixtures.firm('Biro A');
  await h.fixtures.member(firm, 'owner@a.test', 'OWNER');
  owner = h.client();
  await owner.signIn('owner@a.test');
}, 120_000);
afterAll(async () => { await h?.stop(); });

describe('one import, no click', () => {
  let sp: string, inv: string, st: any;
  it('pays the invoice, fills the income book, makes the expenses, pays the contributions and calculates income tax', async () => {
    sp = await newSp('SP Flow');
    await trustExpense(sp);
    inv = await seedInvoice(sp, await newCustomer(sp, 'Acme d.o.o.'), `${sp.slice(-6)}-1`, '1200.00');
    st = await importStatement(sp, statement(october(sp), '10/2026', '2026-10'));
    expect(st.status).toBe('BOOKED');
    expect(await invoiceStatus(sp, inv)).toBe('PAID');
    expect(await income(sp)).toEqual([{ total: '1200.00' }]);

    const fee = await lineOf(sp, 'Naknada');
    if (fee.resolution === 'REVIEW') expect((await decide(sp, 'Naknada', { action: 'ACCEPT', suggestion_index: 0 })).status).toBe(200);
    expect(await expenses(sp)).toMatchObject([
      { class: 'CONTRIBUTION_PAYMENT', amount: CONTRIBUTIONS, date: '2026-10-19' },
      { class: 'EXPENSE', amount: '89.90', supplier: 'TELEKOM SRPSKE', title: 'TELEKOM SRPSKE', source: 'STATEMENT', date: '2026-10-07' },
      { class: 'EXPENSE', amount: '88.00' },
      { class: 'BANK_FEE', amount: '7.50', title: 'Naknada za vođenje računa' },
    ]);
    // Nobody pressed "calculate": the month existed before the payment was matched, and the tax follows the income.
    expect(await tax(sp, 'CONTRIBUTIONS', 9)).toMatchObject({ paid: CONTRIBUTIONS, frozen: true });
    expect(Number((await tax(sp, 'INCOME_TAX', 10)).amount)).toBeGreaterThan(0);
  });

  it('running the matching and the existing-data pass again changes nothing', async () => {
    const before = await state(sp);
    await owner.call('POST', `/sp/${sp}/matching/run`);
    expect(await state(sp)).toEqual(before);
    const r = (await h.app.get(StatementBackfill, { strict: false }).run({ apply: true, firmId: firm })).find((x) => x.sp_id === sp)!;
    expect(r).toMatchObject({ changes: { statements_booked: 0, invoice_payments: 0, income_entries: 0, expenses: 0, tax_payments: 0, open_questions: 0 } });
    expect(await state(sp)).toEqual(before);
  });

  it('undoing a decision takes its expense back; deleting the statement reverses everything', async () => {
    const l = ((await owner.call('POST', `/sp/${sp}/transactions/query`, { first: 200 })).body.items as any[]).find((x) => x.amount === '-89.90');
    expect(l.resolution).toBe('AUTO');
    expect((await owner.call('POST', `/sp/${sp}/transactions/${l.id}/decide`, { expected_version: l.version, action: 'UNDO' })).status).toBe(200);
    expect((await expenses(sp)).map((e) => e.amount)).not.toContain('89.90');

    expect((await owner.call('DELETE', `/sp/${sp}/statements/${st.id}`)).status).toBe(200);
    expect(await invoiceStatus(sp, inv)).toBe('ISSUED');
    expect(await income(sp)).toEqual([]);
    expect((await expenses(sp)).map((e) => e.amount)).toEqual(['88.00']); // the September statement stays
    expect(await tax(sp, 'CONTRIBUTIONS', 9)).toMatchObject({ paid: '0.00', frozen: false });
    expect((await tax(sp, 'INCOME_TAX', 10)).amount).toBe('0.00'); // no income left
  });
});

describe('what stays with the user', () => {
  it('a balance that does not add up keeps the statement unbooked, with the reason', async () => {
    const sp = await newSp('SP Mismatch');
    const inv = await seedInvoice(sp, await newCustomer(sp, 'Acme d.o.o.'), `${sp.slice(-6)}-1`, '1200.00');
    const st = await importStatement(sp, statement(october(sp), '10/2026', '2026-10', { closing_balance: '1.00' }));
    expect(st.status).toBe('PARSED');
    expect((await owner.call('GET', `/sp/${sp}/statements/${st.id}`)).body).toMatchObject({ bookable: false, blocked_by: 'BALANCE_MISMATCH' });
    expect(await invoiceStatus(sp, inv)).toBe('ISSUED');
    expect(await expenses(sp)).toEqual([]);
  });

  it('an SP without a registration date is named as missing data and gets its obligations once it is filled in', async () => {
    const sp = await newSp('SP Missing', false);
    await q(sql`UPDATE sp SET status = 'ACTIVE' WHERE id = ${sp}`);
    const st = await importStatement(sp, statement(october(sp).slice(3), '10/2026', '2026-10'));
    expect(st.status).toBe('BOOKED');
    expect((await owner.call('POST', `/sp/${sp}/taxes/summary`, { year: 2026, kind: 'CONTRIBUTIONS' })).body.missing).toEqual(['registration_date', 'activity_type']);
    const row = (await owner.call('GET', `/sp/${sp}`)).body;
    const saved = await owner.call('PATCH', `/sp/${sp}`, { expected_version: row.version, registration_date: '2020-01-01', activity_type: 'PRIMARY' });
    expect(saved.body.error ?? saved.status).toBe(200);
    // The payment that came in before the obligation existed is matched now (business 12.1.7).
    expect(await tax(sp, 'CONTRIBUTIONS', 9)).toMatchObject({ paid: CONTRIBUTIONS });
  });

  it('a later answer in a booked statement recalculates the tax, and so does its undo', async () => {
    const sp = await newSp('SP Later');
    await importStatement(sp, statement([{ posted_at: '2026-10-05', amount: '5000.00', counterparty_name: 'NEPOZNAT' }], '10/2026', '2026-10'));
    const zero = (await tax(sp, 'INCOME_TAX', 10))?.amount ?? '0.00';
    expect((await decide(sp, 'NEPOZNAT', { action: 'CHOOSE', class: 'INCOME_NO_INVOICE' })).status).toBe(200);
    expect(Number((await tax(sp, 'INCOME_TAX', 10)).amount)).toBeGreaterThan(Number(zero));
    expect((await decide(sp, 'NEPOZNAT', { action: 'UNDO' })).status).toBe(200);
    expect((await tax(sp, 'INCOME_TAX', 10))?.amount ?? '0.00').toBe(zero);
  });
});

describe('the SP user', () => {
  it('answering a forwarded line in a booked statement writes the income and the tax too', async () => {
    const sp = await newSp('SP User');
    await h.fixtures.spUser(firm, sp, 'sp@a.test');
    const user = h.client();
    await user.signIn('sp@a.test');
    await importStatement(sp, statement([{ posted_at: '2026-10-05', amount: '5000.00', counterparty_name: 'NEPOZNAT' }, { posted_at: '2026-10-06', amount: '-20.00', counterparty_name: 'PRODAVNICA' }], '10/2026', '2026-10'));
    for (const [text, cls] of [['NEPOZNAT', 'INCOME_NO_INVOICE'], ['PRODAVNICA', 'EXPENSE']] as const) {
      const l = await lineOf(sp, text);
      await owner.call('POST', `/sp/${sp}/review/ask-sp`, { ids: [l.id] });
      const now = (await user.call('GET', `/sp/${sp}/transactions/${l.id}`)).body;
      const r = await user.call('POST', `/sp/${sp}/transactions/${l.id}/decide`, { expected_version: now.version, action: 'CHOOSE', class: cls });
      expect(r.body.error ?? r.status).toBe(200);
    }
    expect(await income(sp)).toEqual([{ total: '5000.00' }]);
    expect(await expenses(sp)).toMatchObject([{ class: 'EXPENSE', amount: '20.00', supplier: 'PRODAVNICA' }]);
    expect(Number((await tax(sp, 'INCOME_TAX', 10)).amount)).toBeGreaterThan(0);
  });
});

describe('an outflow the user already typed as an expense', () => {
  const manual = (sp: string) => owner.call('POST', `/sp/${sp}/expenses`, { date: '2026-10-01', title: 'Telekom racun', amount: '89.90', currency: 'BAM' });
  it('is a question even for a trusted rule; accepting links the two, undo gives the manual one back', async () => {
    const sp = await newSp('SP Twin');
    await trustExpense(sp);
    const made = await manual(sp);
    expect(made.body.error ?? made.status).toBeLessThan(300);
    await importStatement(sp, statement(october(sp).slice(2, 3), '10/2026', '2026-10'));
    const l = ((await owner.call('POST', `/sp/${sp}/transactions/query`, { first: 50 })).body.items as any[]).find((x) => x.amount === '-89.90');
    expect(l).toMatchObject({ resolution: 'REVIEW', review_type: 'OUT_DUPLICATE' });
    const act = async (body: Record<string, unknown>) => {
      const now = (await owner.call('GET', `/sp/${sp}/transactions/${l.id}`)).body;
      return owner.call('POST', `/sp/${sp}/transactions/${l.id}/decide`, { expected_version: now.version, ...body });
    };
    expect((await act({ action: 'ACCEPT', suggestion_index: 0 })).status).toBe(200);
    expect((await expenses(sp)).filter((e) => e.amount === '89.90')).toMatchObject([{ id: made.body.id, source: 'STATEMENT', date: '2026-10-07', statement_line_id: l.id }]);
    expect((await act({ action: 'UNDO' })).status).toBe(200);
    expect((await expenses(sp)).filter((e) => e.amount === '89.90')).toMatchObject([{ id: made.body.id, source: 'MANUAL', date: '2026-10-01', statement_line_id: null }]);
    // "They are two expenses": the line makes its own.
    expect((await act({ action: 'CHOOSE', class: 'EXPENSE' })).status).toBe(200);
    expect((await expenses(sp)).filter((e) => e.amount === '89.90')).toHaveLength(2);
  });
});

describe('statements imported before this (the existing-data pass)', () => {
  let sp: string, inv: string;
  const pass = async (apply: boolean) => (await h.app.get(StatementBackfill, { strict: false }).run({ apply, firmId: firm })).find((x) => x.sp_id === sp)!;
  beforeAll(async () => {
    sp = await newSp('SP Old', false); // no obligations at import, as it was then
    await trustExpense(sp);
    inv = await seedInvoice(sp, await newCustomer(sp, 'Acme d.o.o.'), `${sp.slice(-6)}-1`, '1200.00');
    // One left PARSED (held by a warning that is then cleared behind the app's back), one BOOKED without its expense.
    await importStatement(sp, statement(october(sp), '10/2026', '2026-10', { warnings: [{ code: 'LOW_CONFIDENCE', row: 1, detail: 'x' }] as never }));
    await q(sql`UPDATE statement SET warnings = '[]'::jsonb WHERE sp_id = ${sp} AND statement_number = '10/2026'`);
    await q(sql`DELETE FROM match_effect WHERE sp_id = ${sp} AND kind = 'EXPENSE'`);
    await q(sql`DELETE FROM expense WHERE sp_id = ${sp}`);
    await q(sql`UPDATE sp SET registration_date = '2020-01-01', activity_type = 'PRIMARY' WHERE id = ${sp}`);
  });

  it('a dry run reports what would change and writes nothing, not even a notification', async () => {
    const before = await state(sp);
    const mails = (await q(sql`SELECT count(*)::int AS n FROM notification`))[0].n;
    const r = await pass(false);
    expect(r.error).toBeUndefined();
    expect(r.changes).toMatchObject({ statements_booked: 1, statements_blocked: 0, invoice_payments: 1, invoice_payments_sum: '1200.00', income_entries: 1, tax_payments: 1 });
    expect(r.changes!.expenses).toBeGreaterThanOrEqual(3);
    expect(await state(sp)).toEqual(before);
    expect((await q(sql`SELECT count(*)::int AS n FROM notification`))[0].n).toBe(mails);
  });

  it('applied, it books and fills in; a second time it changes nothing', async () => {
    const planned = await pass(false);
    expect((await pass(true)).changes).toEqual(planned.changes);
    expect(await invoiceStatus(sp, inv)).toBe('PAID');
    expect((await expenses(sp)).map((e) => e.amount)).toEqual(expect.arrayContaining([CONTRIBUTIONS, '89.90', '88.00']));
    expect(await tax(sp, 'CONTRIBUTIONS', 9)).toMatchObject({ paid: CONTRIBUTIONS });
    const after = await state(sp);
    expect((await pass(true)).changes).toMatchObject({ statements_booked: 0, invoice_payments: 0, income_entries: 0, expenses: 0, tax_obligations: 0, tax_payments: 0, open_questions: 0 });
    expect(await state(sp)).toEqual(after);
  });
});
