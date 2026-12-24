import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { MATCHING_ENGINE, type MatchingEngine } from '../statements/ports';
import { StatementProcessor } from '../statements/processing/statement-processor';
import type { ParsedLine, ParsedStatement } from '../statements/ports';

/** Tax and contribution payments detected on bank lines (business 12.3.2, 15.3). */
let h: Harness;
let firmA: string, spA1: string;
let accountant: ReturnType<Harness['client']>;
let processor: StatementProcessor;

const ACCOUNT = '555-000-0099999-11';
const TREASURY = '5620990000000123';
type L = Partial<ParsedLine> & Pick<ParsedLine, 'posted_at' | 'amount' | 'counterparty_name'>;

function statement(lines: L[], number: string, month: string): ParsedStatement {
  const full = lines.map((l, i) => ({ description: '', bank_reference: `BR-${number}-${i}`, ...l })) as ParsedLine[];
  const out = full.reduce((s, l) => s - Math.round(Number(l.amount) * 100), 0);
  return {
    bank_name: 'Nova banka', account_number: ACCOUNT, iban: null, statement_number: number, period_from: `${month}-01`, period_to: `${month}-28`, currency: 'BAM',
    opening_balance: '10000.00', closing_balance: ((1_000_000 - out) / 100).toFixed(2), total_in: '0.00', total_out: (out / 100).toFixed(2), warnings: [], lines: full,
  };
}
const pdf = (payload: unknown, salt: string) => Buffer.from(`%PDF-1.4\n%${salt}\n%FAKE-STATEMENTS${JSON.stringify(payload)}`);
const q = <T = any>(text: ReturnType<typeof sql>) => h.t.db.runCrossFirm('test', async (tx) => (await tx.execute(text)).rows as T[]);

async function importAndBook(s: ParsedStatement, salt: string) {
  const bytes = pdf([s], salt);
  const urls = await accountant.call('POST', `/sp/${spA1}/statements/upload-urls`, { files: [{ file_name: `${salt}.pdf`, size_bytes: bytes.byteLength }] });
  await h.fastify.inject({ method: 'PUT', url: urls.body.uploads[0].url, headers: { 'content-type': 'application/pdf' }, payload: bytes });
  await accountant.call('POST', `/sp/${spA1}/statements`, { upload_ids: [urls.body.uploads[0].upload_id] });
  await q(sql`UPDATE statement_upload SET started_at = started_at - interval '2 minutes' WHERE started_at IS NOT NULL`);
  await processor.tick();
  const list = (await accountant.call('POST', `/sp/${spA1}/statements/query`, { first: 50 })).body.items as any[];
  const st = list.find((x) => x.statement_number === s.statement_number)!;
  // Nobody books it: a statement that adds up books itself (business 12.1.8).
  expect(st.status).toBe('BOOKED');
  return st;
}
const lines = async (statementNo: string) =>
  ((await accountant.call('POST', `/sp/${spA1}/transactions/query`, { first: 200 })).body.items as any[]).filter((l) => l.statement === statementNo);
const detail = async (id: string) => (await accountant.call('GET', `/sp/${spA1}/transactions/${id}`)).body;

/** A tax obligation as the taxes slice keeps it, with the monthly overview row that mirrors it. */
async function obligation(kind: 'CONTRIBUTIONS' | 'INCOME_TAX', period: string, amount: string): Promise<string> {
  const [y, m] = period.split('-').map(Number) as [number, number];
  const [row] = await q<{ id: string }>(sql`
    INSERT INTO tax_obligation (id, firm_id, sp_id, kind, period_year, period_month, amount, calculated_amount, due_date, breakdown, calculation_snapshot)
    VALUES (gen_random_uuid(), ${firmA}, ${spA1}, ${kind}, ${y}, ${m}, ${amount}, ${amount}, ${`${period}-15`}::date, '{}'::jsonb, '{}'::jsonb) RETURNING id`);
  await q(sql`INSERT INTO obligation (id, firm_id, sp_id, period, kind, amount, due_date) VALUES (gen_random_uuid(), ${firmA}, ${spA1}, ${period}, ${kind}, ${amount}, ${`${period}-15`}::date)`);
  return row!.id;
}
const taxRow = async (id: string) => (await q<any>(sql`SELECT paid_amount::text AS paid, frozen FROM tax_obligation WHERE id = ${id}`))[0];
const payments = (id: string) => q<any>(sql`SELECT source, amount::text AS amount, paid_on::text AS paid_on, statement_line_id, expense_id FROM tax_obligation_payment WHERE obligation_id = ${id} ORDER BY created_at`);
const overview = async (kind: string, period: string) =>
  (await q<any>(sql`SELECT status, paid_amount::text AS paid, paid_on::text AS paid_on, paid_via, statement_line_id FROM obligation WHERE sp_id = ${spA1} AND kind = ${kind} AND period = ${period}`))[0];
const expensesOf = (lineId: string) => q<any>(sql`SELECT class, amount::text AS amount, date::text AS date, source, obligation_ids FROM expense WHERE statement_line_id = ${lineId}`);

beforeAll(async () => {
  h = await startHarness();
  processor = h.app.get(StatementProcessor, { strict: false });
  firmA = await h.fixtures.firm('Biro A');
  spA1 = await h.fixtures.sp(firmA, 'SP A1');
  const acc = await h.fixtures.member(firmA, 'acc@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firmA, spA1, acc);
  accountant = h.client();
  await accountant.signIn('acc@a.test');
  const updated = await q(sql`UPDATE sp_settings SET treasury_account = ${TREASURY} WHERE sp_id = ${spA1} RETURNING sp_id`);
  if (updated.length === 0) await q(sql`INSERT INTO sp_settings (id, firm_id, sp_id, treasury_account) VALUES (gen_random_uuid(), ${firmA}, ${spA1}, ${TREASURY})`);
}, 120_000);
afterAll(async () => { await h?.stop(); });

describe('obligation payments from the bank statement', () => {
  let octContrib: string, novContrib: string, octTax: string, sepTax: string, decTax: string;
  beforeAll(async () => {
    octContrib = await obligation('CONTRIBUTIONS', '2026-10', '509.74');
    novContrib = await obligation('CONTRIBUTIONS', '2026-11', '509.74');
    octTax = await obligation('INCOME_TAX', '2026-10', '24.00');
    sepTax = await obligation('INCOME_TAX', '2026-09', '31.00');
    decTax = await obligation('INCOME_TAX', '2026-08', '40.00');
  });

  it('AC-12.3.1 / AC-15.2: code + period + exact amount pays the month, books the expense on the bank date and marks the overview row', async () => {
    await importAndBook(statement([
      { posted_at: '2026-11-18', amount: '-509.74', counterparty_name: 'JRT RS', counterparty_account: TREASURY, description: 'Vrsta prihoda: 712199 Period od 01.10.2026 do 31.10.2026' },
    ], 'T-01', '2026-11'), 't01');
    const [line] = await lines('T-01');
    expect(line).toMatchObject({ resolution: 'AUTO', class: 'CONTRIBUTION_PAYMENT', matched: '10/2026' });
    expect(await taxRow(octContrib)).toMatchObject({ paid: '509.74', frozen: true });
    expect(await payments(octContrib)).toMatchObject([{ source: 'STATEMENT', amount: '509.74', paid_on: '2026-11-18', statement_line_id: line.id }]);
    const [expense] = await expensesOf(line.id);
    expect(expense).toMatchObject({ class: 'CONTRIBUTION_PAYMENT', amount: '509.74', date: '2026-11-18', source: 'STATEMENT', obligation_ids: [octContrib] });
    expect(await overview('CONTRIBUTIONS', '2026-10')).toMatchObject({ status: 'PAID', paid: '509.74', paid_on: '2026-11-18', paid_via: 'STATEMENT', statement_line_id: line.id });
  });

  it('undo frees the obligation, removes the expense and restores the overview row', async () => {
    const [line] = await lines('T-01');
    const undo = await accountant.call('POST', `/sp/${spA1}/transactions/${line.id}/decide`, { expected_version: line.version, action: 'UNDO' });
    expect(undo.status).toBe(200);
    expect(await taxRow(octContrib)).toMatchObject({ paid: '0.00', frozen: false });
    expect(await payments(octContrib)).toEqual([]);
    expect(await expensesOf(line.id)).toEqual([]);
    expect(await overview('CONTRIBUTIONS', '2026-10')).toMatchObject({ status: 'OPEN', paid: '0.00', paid_via: null, statement_line_id: null });
    // An undone decision comes back as the same question, never applied again by itself.
    const back = await detail(line.id);
    expect(back).toMatchObject({ resolution: 'REVIEW', review_type: 'OUT_OBLIGATION' });
    const accepted = await accountant.call('POST', `/sp/${spA1}/transactions/${line.id}/decide`, { expected_version: back.version, action: 'ACCEPT', suggestion_index: 0 });
    expect(accepted.status).toBe(200);
    expect(await taxRow(octContrib)).toMatchObject({ paid: '509.74' });
    expect(await expensesOf(line.id)).toHaveLength(1);
  });

  it('AC-12.3.2: three contribution lines of one statement for one month together pay it', async () => {
    await importAndBook(statement([
      { posted_at: '2026-12-10', amount: '-300.00', counterparty_name: 'JRT RS', description: 'PIO 712199 Period od 01.11.2026 do 30.11.2026' },
      { posted_at: '2026-12-10', amount: '-150.00', counterparty_name: 'JRT RS', description: 'ZO 712171 Period od 01.11.2026 do 30.11.2026' },
      { posted_at: '2026-12-10', amount: '-59.72', counterparty_name: 'JRT RS', description: 'DZ 712173 Period od 01.11.2026 do 30.11.2026' },
    ], 'T-02', '2026-12'), 't02');
    const group = await lines('T-02');
    expect(group.map((l) => [l.resolution, l.class])).toEqual(Array(3).fill(['AUTO', 'CONTRIBUTION_PAYMENT']));
    // The bank rounded per line: the group closes the month within the tolerance.
    expect(await taxRow(novContrib)).toMatchObject({ paid: '509.74' });
    expect(await payments(novContrib)).toHaveLength(3);
    expect(await overview('CONTRIBUTIONS', '2026-11')).toMatchObject({ status: 'PAID' });
    expect((await Promise.all(group.map((l) => expensesOf(l.id)))).map((e) => e[0]?.amount)).toEqual(['300.00', '150.00', '59.72']);
  });

  it('AC-12.3.3: a month marked paid by hand is claimed by the bank line: bank date, no second expense; undo puts the manual payment back', async () => {
    const [exp] = await q<{ id: string }>(sql`INSERT INTO expense (id, firm_id, sp_id, date, title, amount, currency, amount_bam, system_category, class, source, obligation_ids)
      VALUES (gen_random_uuid(), ${firmA}, ${spA1}, '2026-11-02'::date, 'Porez na dohodak 10/2026', 24.00, 'BAM', 24.00, 'SYS_TAXES', 'INCOME_TAX_PAYMENT', 'MANUAL', ARRAY[${octTax}]::uuid[]) RETURNING id`);
    await q(sql`INSERT INTO tax_obligation_payment (id, firm_id, sp_id, obligation_id, amount, paid_on, source, expense_id) VALUES (gen_random_uuid(), ${firmA}, ${spA1}, ${octTax}, 24.00, '2026-11-02'::date, 'MANUAL', ${exp!.id})`);
    await q(sql`UPDATE tax_obligation SET paid_amount = 24.00, frozen = true WHERE id = ${octTax}`);
    await importAndBook(statement([
      { posted_at: '2026-12-04', amount: '-24.00', counterparty_name: 'Poreska uprava', description: 'Porez 713111 za oktobar 2026' },
    ], 'T-03', '2026-12'), 't03');
    const [line] = await lines('T-03');
    expect(line).toMatchObject({ resolution: 'AUTO', class: 'INCOME_TAX_PAYMENT' });
    expect(await payments(octTax)).toMatchObject([{ source: 'STATEMENT', amount: '24.00', paid_on: '2026-12-04', statement_line_id: line.id, expense_id: exp!.id }]);
    expect(await taxRow(octTax)).toMatchObject({ paid: '24.00' });
    expect(await expensesOf(line.id)).toMatchObject([{ date: '2026-12-04', source: 'STATEMENT', amount: '24.00' }]);
    expect((await q<any>(sql`SELECT count(*)::int AS n FROM expense WHERE ${octTax} = ANY(obligation_ids)`))[0].n).toBe(1);

    const undo = await accountant.call('POST', `/sp/${spA1}/transactions/${line.id}/decide`, { expected_version: line.version, action: 'UNDO' });
    expect(undo.status).toBe(200);
    expect(await payments(octTax)).toMatchObject([{ source: 'MANUAL', paid_on: '2026-11-02', statement_line_id: null, expense_id: exp!.id }]);
    expect((await q<any>(sql`SELECT date::text AS date, statement_line_id FROM expense WHERE id = ${exp!.id}`))[0]).toEqual({ date: '2026-11-02', statement_line_id: null });
    expect(await taxRow(octTax)).toMatchObject({ paid: '24.00' });
  });

  it('AC-12.3.4: no period stated, paid to the treasury account, one exact month in the last 3 → AUTO', async () => {
    await importAndBook(statement([
      { posted_at: '2026-12-08', amount: '-31.00', counterparty_name: 'Poreska uprava', counterparty_account: TREASURY, description: 'Uplata poreza 713111' },
    ], 'T-04', '2026-12'), 't04');
    const [line] = await lines('T-04');
    expect(line).toMatchObject({ resolution: 'AUTO', class: 'INCOME_TAX_PAYMENT', matched: '09/2026' });
    expect(await taxRow(sepTax)).toMatchObject({ paid: '31.00' });
  });

  it('a different amount waits for the accountant; accepting it as a partial payment leaves the rest open', async () => {
    await importAndBook(statement([
      { posted_at: '2026-12-09', amount: '-25.00', counterparty_name: 'Poreska uprava', description: '713111 Period od 01.08.2026 do 31.08.2026' },
    ], 'T-05', '2026-12'), 't05');
    const [line] = await lines('T-05');
    expect(line).toMatchObject({ resolution: 'REVIEW', review_type: 'OUT_OBLIGATION_DIFF' });
    const d = await detail(line.id);
    expect(d.suggestions[0]).toMatchObject({ class: 'INCOME_TAX_PAYMENT', obligations: [{ obligation_id: decTax, amount: '25.00', period: '2026-08' }] });
    expect(d.suggestions[0].evidence.map((e: any) => e.code)).toContain('AMOUNT_LESS_THAN_OBLIGATION');
    const ok = await accountant.call('POST', `/sp/${spA1}/transactions/${line.id}/decide`, { expected_version: d.version, action: 'ACCEPT', suggestion_index: 0 });
    expect(ok.status).toBe(200);
    expect(await taxRow(decTax)).toMatchObject({ paid: '25.00' });
    expect(await overview('INCOME_TAX', '2026-08')).toMatchObject({ status: 'PAID_PARTLY', paid: '25.00', paid_via: 'STATEMENT' });
    // A tax payment teaches no rule: a rule cannot say which month the next one is for.
    expect((await q<any>(sql`SELECT count(*)::int AS n FROM match_rule WHERE sp_id = ${spA1}`))[0].n).toBe(0);
  });

  it('a revenue code with nothing to pay is a question, never a silent expense', async () => {
    await importAndBook(statement([
      { posted_at: '2026-12-11', amount: '-77.00', counterparty_name: 'Poreska uprava', description: '713111 Period od 01.03.2026 do 31.03.2026' },
    ], 'T-06', '2026-12'), 't06');
    const [line] = await lines('T-06');
    expect(line).toMatchObject({ resolution: 'REVIEW_NO_SUGGESTION', review_type: 'OUT_OBLIGATION' });
    expect(await expensesOf(line.id)).toEqual([]);
  });

  it('OUT-C1a: a payment to "Racun javnih prihoda" with the month in words and no code pays it, also on a line imported earlier as a question', async () => {
    const novTax = await obligation('INCOME_TAX', '2026-11', '138.80');
    await importAndBook(statement([
      { posted_at: '2026-12-01', amount: '-138.80', counterparty_name: 'RACUN JAVNIH PRIHODA RS ,B.LUKA', counterparty_account: '562-099-00000556-87', description: 'Porez za novembar', reference: '5622633548047615' },
    ], 'T-08', '2026-12'), 't08');
    const [line] = await lines('T-08');
    expect(line).toMatchObject({ resolution: 'AUTO', class: 'INCOME_TAX_PAYMENT', matched: '11/2026' });
    expect(await overview('INCOME_TAX', '2026-11')).toMatchObject({ status: 'PAID', paid: '138.80', paid_on: '2026-12-01' });

    // The state the earlier reader left behind: an open question with no facts on the line.
    await accountant.call('POST', `/sp/${spA1}/transactions/${line.id}/decide`, { expected_version: line.version, action: 'UNDO' });
    expect(await taxRow(novTax)).toMatchObject({ paid: '0.00' });
    await q(sql`UPDATE statement_line SET resolution = 'REVIEW_NO_SUGGESTION', class = NULL, confidence_band = 'NONE', score = 0, evidence = '[]'::jsonb, suggestions = '[]'::jsonb,
      review_type = 'OUT_CATEGORY', tax_period_from = NULL, tax_period_to = NULL WHERE id = ${line.id}`);
    const engine = h.app.get<MatchingEngine>(MATCHING_ENGINE, { strict: false });
    await h.t.db.runInScope({ firmId: firmA, actor: { type: 'system', id: null } }, (tx) => engine.match({ tx, firmId: firmA, spId: spA1 }, { obligations: true }));
    expect(await taxRow(novTax)).toMatchObject({ paid: '138.80' });
  });

  it('a parser that delivers the facts is used before the text', async () => {
    const jan = await obligation('INCOME_TAX', '2026-07', '12.00');
    await importAndBook(statement([
      { posted_at: '2026-12-12', amount: '-12.00', counterparty_name: 'Poreska uprava', description: 'Uplata', revenue_code: '713111', tax_period_from: '2026-07-01', tax_period_to: '2026-07-31' },
    ], 'T-07', '2026-12'), 't07');
    const [line] = await lines('T-07');
    expect(line).toMatchObject({ resolution: 'AUTO', class: 'INCOME_TAX_PAYMENT' });
    expect(await taxRow(jan)).toMatchObject({ paid: '12.00' });
    expect((await q<any>(sql`SELECT revenue_code, tax_period_from::text AS f FROM statement_line WHERE id = ${line.id}`))[0]).toEqual({ revenue_code: '713111', f: '2026-07-01' });
  });
});
