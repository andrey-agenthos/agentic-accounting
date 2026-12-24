import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { StatementProcessor } from '../statements/processing/statement-processor';
import type { ParsedLine, ParsedStatement } from '../statements/ports';

/** The categories of the bank statement and of the Expenses screen are one thing (business 12.3.4, 12.4, 14). */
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
const expenses = async (sp: string) => (await owner.call('POST', `/sp/${sp}/expenses/query`, { first: 100, sort: [{ field: 'date', direction: 'asc' }] })).body.items as any[];
const rules = async (sp: string) => (await owner.call('POST', `/sp/${sp}/rules/query`, { first: 100 })).body.items as any[];
const category = async (sp: string, name: string) => ((await owner.call('GET', `/sp/${sp}/expense-categories`)).body.items as any[]).find((c) => c.name_ba === name);
const newCategory = async (name: string) => (await owner.call('POST', '/firm/expense-categories', { name_ba: name, name_en: name, color: 'red' })).body;
const bill = (month: string, amount = '-89.90', who = 'TELEKOM SRPSKE'): L => ({ posted_at: `${month}-07`, amount, counterparty_name: who, description: 'Mjesecni racun' });
const pos = (day: string, amount: string, shop: string): L => ({
  posted_at: day, amount, counterparty_name: 'PERO PERIC', description: `Kupovina putem POS terminala; 160783420 ; ******6650; APROVAL:366764; TERM:JB393037; ${shop},BULEVAR 8,BANJA LUKA,BA; 12/10/2026 13:53:32`,
});

beforeAll(async () => {
  h = await startHarness();
  processor = h.app.get(StatementProcessor, { strict: false });
  firm = await h.fixtures.firm('Biro A');
  await h.fixtures.member(firm, 'owner@a.test', 'OWNER');
  owner = h.client();
  await owner.signIn('owner@a.test');
}, 120_000);
afterAll(async () => { await h?.stop(); });

describe('picking a category on a bank line', () => {
  it('makes the expense in that category and remembers it for the next statement (AC-12.3.5, AC-12.4.1)', async () => {
    const sp = await newSp('SP Pick');
    const utilities = await category(sp, 'Režijski troškovi');
    await importStatement(sp, statement([bill('2026-09')], '9/2026', '2026-09'));
    expect(await expenses(sp)).toEqual([]); // nobody said what it is yet
    const r = await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: utilities.id });
    expect(r.body).toMatchObject({ resolution: 'MANUAL', class: 'EXPENSE', category_id: utilities.id });
    expect(await expenses(sp)).toMatchObject([{ title: 'TELEKOM SRPSKE', category_id: utilities.id, source: 'STATEMENT' }]);
    expect(await rules(sp)).toMatchObject([{ outcome_class: 'EXPENSE', category_id: utilities.id, status: 'TRUSTED' }]);

    await importStatement(sp, statement([bill('2026-10', '-91.20')], '10/2026', '2026-10'));
    expect((await expenses(sp)).map((e) => e.category_id)).toEqual([utilities.id, utilities.id]);
    const lines = (await owner.call('POST', `/sp/${sp}/transactions/query`, { first: 50 })).body.items as any[];
    expect(lines.map((l) => [l.resolution, l.category_id])).toEqual([['AUTO', utilities.id], ['MANUAL', utilities.id]]);
  });

  it('accepts a system category, refuses one that is unknown, missing or belongs to nobody, and an inflow', async () => {
    const sp = await newSp('SP Checks');
    await importStatement(sp, statement([bill('2026-10'), { posted_at: '2026-10-09', amount: '50.00', counterparty_name: 'NEPOZNAT' }], '10/2026', '2026-10'));
    expect((await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: null })).status).toBe(400);
    expect((await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: '00000000-0000-7000-8000-00000000dead' })).status).toBe(400);
    expect((await decide(sp, 'NEPOZNAT', { action: 'CATEGORIZE', category_id: 'SYS_BANK' })).status).toBe(409);
    expect((await lineOf(sp, 'TELEKOM')).resolution).toMatch(/^REVIEW/);
    expect((await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: 'SYS_FEES_PUBLIC' })).body.category_id).toBe('SYS_FEES_PUBLIC');
    expect(await expenses(sp)).toMatchObject([{ category_id: 'SYS_FEES_PUBLIC' }]);
  });

  it('works on an ignored line, and undo takes the expense and the category back', async () => {
    const sp = await newSp('SP Ignored');
    const marketing = await category(sp, 'Režijski troškovi');
    await importStatement(sp, statement([bill('2026-10')], '10/2026', '2026-10'));
    await decide(sp, 'TELEKOM', { action: 'IGNORE' });
    expect(await rules(sp)).toMatchObject([{ outcome_class: 'IGNORE' }]);
    expect((await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: marketing.id })).body).toMatchObject({ resolution: 'MANUAL', category_id: marketing.id });
    expect(await expenses(sp)).toHaveLength(1);
    expect(await rules(sp)).toMatchObject([{ outcome_class: 'EXPENSE', category_id: marketing.id, status: 'TRUSTED' }]);
    expect((await decide(sp, 'TELEKOM', { action: 'UNDO' })).body).toMatchObject({ category_id: null, suggestions: [{ class: 'EXPENSE', category_id: marketing.id }] });
    expect(await expenses(sp)).toEqual([]);
    // The suggestion carries the category, so accepting it files the expense.
    expect((await decide(sp, 'TELEKOM', { action: 'ACCEPT', suggestion_index: 0 })).body.category_id).toBe(marketing.id);
  });

  it('an ignored line that is an expense typed by hand asks instead of booking it twice', async () => {
    const sp = await newSp('SP Twice');
    await importStatement(sp, statement([bill('2026-10')], '10/2026', '2026-10'));
    await decide(sp, 'TELEKOM', { action: 'IGNORE', remember: false });
    await owner.call('POST', `/sp/${sp}/expenses`, { date: '2026-10-01', title: 'Telekom racun', amount: '89.90', currency: 'BAM' });
    expect((await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: 'SYS_BANK' })).body).toMatchObject({ resolution: 'REVIEW', review_type: 'OUT_DUPLICATE' });
    expect(await expenses(sp)).toHaveLength(1);
  });

  it('decided before the statement is booked, the category waits on the line', async () => {
    const sp = await newSp('SP Unbooked');
    const utilities = await category(sp, 'Režijski troškovi');
    const st = await importStatement(sp, statement([bill('2026-10')], '10/2026', '2026-10', { warnings: [{ code: 'LOW_CONFIDENCE', row: 0, detail: 'x' }] as any }));
    expect(st.status).toBe('PARSED');
    expect((await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: 'SYS_BANK' })).body.category_id).toBe('SYS_BANK');
    expect((await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: utilities.id })).body.category_id).toBe(utilities.id);
    expect(await expenses(sp)).toEqual([]);
    await owner.call('POST', `/sp/${sp}/statements/${st.id}/warnings/0/resolve`);
    const now = (await owner.call('GET', `/sp/${sp}/statements/${st.id}`)).body;
    if (now.status !== 'BOOKED') expect((await owner.call('POST', `/sp/${sp}/statements/${st.id}/book`, { expected_version: now.version })).status).toBe(200);
    expect(await expenses(sp)).toMatchObject([{ category_id: utilities.id }]);
  });
});

describe('card purchases', () => {
  it('are remembered by the shop, never by the card holder the bank names', async () => {
    const sp = await newSp('SP Card');
    const food = await category(sp, 'Režijski troškovi');
    await importStatement(sp, statement([pos('2026-10-10', '-150.00', 'DON SERGIO BANJA LUKA')], '10/2026', '2026-10'));
    await decide(sp, 'DON SERGIO', { action: 'CATEGORIZE', category_id: food.id });
    expect(await expenses(sp)).toMatchObject([{ title: 'DON SERGIO BANJA LUKA', supplier: 'DON SERGIO BANJA LUKA' }]);
    expect(await rules(sp)).toMatchObject([{ key: 'don sergio' }]);
    await importStatement(sp, statement([pos('2026-11-10', '-40.00', 'DON SERGIO BANJA LUKA'), pos('2026-11-11', '-60.00', 'OLIMP SPORT DOO')], '11/2026', '2026-11'));
    const lines = (await owner.call('POST', `/sp/${sp}/transactions/query`, { first: 50 })).body.items as any[];
    expect(lines.find((l) => l.amount === '-40.00')).toMatchObject({ resolution: 'AUTO', category_id: food.id });
    expect(lines.find((l) => l.amount === '-60.00')).toMatchObject({ resolution: 'REVIEW_NO_SUGGESTION', category_id: null });
  });
});

describe('changing the category later', () => {
  it('on the bank line changes the expense; on the expense changes the line and the rule (AC-14.4)', async () => {
    const sp = await newSp('SP Change');
    const [a, b] = [await newCategory('Prva'), await newCategory('Druga')];
    await importStatement(sp, statement([bill('2026-10')], '10/2026', '2026-10'));
    await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: a.id });
    await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: b.id });
    const [e] = await expenses(sp);
    expect(e.category_id).toBe(b.id);
    expect((await rules(sp))[0].category_id).toBe(b.id);

    expect((await owner.call('POST', `/sp/${sp}/expenses/categorize`, { ids: [e.id], category_id: a.id, apply_to_similar: false })).status).toBe(200);
    expect((await lineOf(sp, 'TELEKOM')).category_id).toBe(a.id);
    expect((await rules(sp))[0].category_id).toBe(a.id);
    // Uncategorised is a valid correction of an expense.
    expect((await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: null })).body.category_id).toBeNull();
    expect((await expenses(sp))[0].category_id).toBeNull();
  });

  it('merging moves the rule and the line (AC-14.1); a rule whose category was archived asks', async () => {
    const sp = await newSp('SP Merge');
    const [a, b] = [await newCategory('Spajam'), await newCategory('U ovu')];
    await importStatement(sp, statement([bill('2026-09')], '9/2026', '2026-09'));
    await decide(sp, 'TELEKOM', { action: 'CATEGORIZE', category_id: a.id });
    expect((await owner.call('POST', `/firm/expense-categories/${a.id}/merge`, { expected_version: a.version, into_id: b.id })).status).toBe(200);
    expect((await rules(sp))[0].category_id).toBe(b.id);
    expect((await lineOf(sp, 'TELEKOM')).category_id).toBe(b.id);
    await owner.call('POST', `/firm/expense-categories/${b.id}/archive`, { expected_version: b.version });
    await importStatement(sp, statement([bill('2026-10', '-91.20')], '10/2026', '2026-10'));
    const l = ((await owner.call('POST', `/sp/${sp}/transactions/query`, { first: 50 })).body.items as any[]).find((x) => x.amount === '-91.20');
    const detail = (await owner.call('GET', `/sp/${sp}/transactions/${l.id}`)).body;
    expect(detail).toMatchObject({ resolution: 'REVIEW', category_id: null, suggestions: [{ class: 'EXPENSE', category_id: null }] });
    expect(detail.evidence.map((x: any) => x.code)).toContain('RULE_TARGET_MISSING');
  });

  it('a bank fee shows its system category and cannot be moved from the line', async () => {
    const sp = await newSp('SP Fee');
    await importStatement(sp, statement([{ posted_at: '2026-10-06', amount: '-7.50', counterparty_name: 'Nova banka', description: 'Naknada za vođenje računa' }], '10/2026', '2026-10'));
    expect(await lineOf(sp, 'Naknada')).toMatchObject({ resolution: 'AUTO', class: 'BANK_FEE', category_id: 'SYS_BANK' });
    expect((await decide(sp, 'Naknada', { action: 'CATEGORIZE', category_id: 'SYS_TAXES' })).status).toBe(409);
  });
});
