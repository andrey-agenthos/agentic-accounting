import { sql } from '@sp/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from '../test/harness';
import { bankLine } from '../test/ledger-fixtures';
import { ExpensesService } from './service/expenses.service';

let h: Harness;
let firmA: string, firmB: string, spA1: string, spA2: string, spB1: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;

const body = (extra: Record<string, unknown> = {}) => ({ date: '2026-12-02', title: 'Gorivo', amount: '80.00', ...extra });
const create = (c: typeof owner, spId: string, b: Record<string, unknown> = body()) => c.call('POST', `/sp/${spId}/expenses`, b);
const list = (c: typeof owner, spId: string, b: Record<string, unknown> = {}) => c.call('POST', `/sp/${spId}/expenses/query`, { first: 100, ...b });
const cats = async (spId: string) => (await owner.call('GET', `/sp/${spId}/expense-categories`)).body.items as { id: string; code: string | null; name_ba: string; archived: boolean; sp_id: string | null; expense_count: number; version: number; is_other: boolean }[];
const cat = async (spId: string, name: string) => (await cats(spId)).find((c) => c.name_ba === name)!;
const asSystem = <T>(fn: (ctx: Parameters<ExpensesService['createFromStatementLine']>[0]) => Promise<T>) =>
  h.t.db.runInScope({ firmId: firmA, actor: { type: 'system', id: null } }, (tx) => fn({ tx, firmId: firmA, actor: { type: 'system', id: null }, requestId: 'test' }));
const service = () => h.app.get(ExpensesService, { strict: false });

beforeAll(async () => {
  h = await startHarness();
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
});
afterAll(async () => { await h?.stop(); });

describe('access', () => {
  it('needs a session, and another firm gets 404', async () => {
    expect((await h.client().call('POST', `/sp/${spA1}/expenses/query`, { first: 1 })).status).toBe(401);
    expect((await list(other, spA1)).status).toBe(404);
    expect((await list(owner, spB1)).status).toBe(404);
  });
  it('an accountant works in assigned SPs only, an SP user in their own but cannot manage categories', async () => {
    expect((await list(accountant, spA1)).status).toBe(200);
    expect((await list(accountant, spA2)).status).toBe(403);
    expect((await create(spUser, spA1)).status).toBe(201);
    expect((await create(spUser, spA2)).status).toBe(404);
    expect((await spUser.call('GET', `/sp/${spA1}/expense-categories`)).status).toBe(200);
    expect((await spUser.call('GET', '/firm/expense-categories')).status).toBe(403);
    expect((await accountant.call('GET', '/firm/expense-categories')).status).toBe(200);
  });
});

describe('categories', () => {
  it('seeds the firm defaults and offers the fixed system categories', async () => {
    const all = await cats(spA1);
    expect(all.filter((c) => c.code).map((c) => c.code)).toEqual(['SYS_TAXES', 'SYS_FEES_PUBLIC', 'SYS_BANK', 'SYS_ACCOUNTING']);
    const business = all.filter((c) => !c.code);
    expect(business).toHaveLength(8);
    expect(business.at(-1)).toMatchObject({ name_ba: 'Ostali troškovi', is_other: true });
  });

  it('renaming changes only the label (AC-14.2)', async () => {
    const utilities = await cat(spA1, 'Režijski troškovi');
    const e = (await create(owner, spA1, body({ title: 'Struja', category_id: utilities.id }))).body;
    const renamed = await owner.call('PATCH', `/firm/expense-categories/${utilities.id}`, { expected_version: utilities.version, name_ba: 'Režije', name_en: 'Bills' });
    expect(renamed.body).toMatchObject({ id: utilities.id, name_ba: 'Režije', expense_count: expect.any(Number) });
    expect((await owner.call('GET', `/sp/${spA1}/expenses/${e.id}`)).body.category_id).toBe(utilities.id);
    expect((await owner.call('PATCH', `/firm/expense-categories/${utilities.id}`, { expected_version: utilities.version, name_ba: 'x' })).status).toBe(409);
  });

  it('merges A into B: expenses move, A is archived and audited (AC-14.1)', async () => {
    const fuel = (await owner.call('POST', '/firm/expense-categories', { name_ba: 'Gorivo', name_en: 'Fuel', color: 'red' })).body;
    const travel = await cat(spA1, 'Putni troškovi i osiguranja');
    for (let k = 0; k < 3; k++) await create(owner, spA1, body({ title: `Pumpa ${k}`, category_id: fuel.id }));
    const merged = await owner.call('POST', `/firm/expense-categories/${fuel.id}/merge`, { expected_version: fuel.version, into_id: travel.id });
    expect(merged.status).toBe(200);
    expect(merged.body.moved_expenses).toBe(3);
    const all = await cats(spA1);
    expect(all.find((c) => c.id === fuel.id)).toMatchObject({ archived: true, expense_count: 0 });
    expect(all.find((c) => c.id === travel.id)!.expense_count).toBeGreaterThanOrEqual(3);
    const audit = await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT action FROM audit_event WHERE entity = 'expense_category' AND entity_id = ${fuel.id} ORDER BY at`));
    expect((audit.rows as { action: string }[]).map((r) => r.action)).toEqual(['category.created', 'category.merged']);
    // An archived category is no longer offered to new expenses; into itself or a stale version is refused.
    expect((await create(owner, spA1, body({ category_id: fuel.id }))).status).toBe(400);
    expect((await owner.call('POST', `/firm/expense-categories/${travel.id}/merge`, { expected_version: travel.version, into_id: travel.id })).status).toBe(400);
  });

  it('archive hides from new use, existing expenses keep it, restore brings it back', async () => {
    const edu = await cat(spA1, 'Edukacija i razvoj');
    const e = (await create(owner, spA1, body({ category_id: edu.id }))).body;
    const archived = await owner.call('POST', `/firm/expense-categories/${edu.id}/archive`, { expected_version: edu.version });
    expect(archived.body.archived).toBe(true);
    expect((await owner.call('GET', `/sp/${spA1}/expenses/${e.id}`)).body.category_id).toBe(edu.id);
    expect((await create(owner, spA1, body({ category_id: edu.id }))).status).toBe(400);
    const restored = await owner.call('POST', `/firm/expense-categories/${edu.id}/restore`, { expected_version: archived.body.version });
    expect(restored.body.archived).toBe(false);
    expect((await create(owner, spA1, body({ category_id: edu.id }))).status).toBe(201);
  });

  it('a per-SP extra is visible to that SP only; a subcategory needs a top-level parent', async () => {
    const extra = (await owner.call('POST', '/firm/expense-categories', { name_ba: 'Samo A2', name_en: 'A2 only', sp_id: spA2 })).body;
    expect((await cats(spA2)).some((c) => c.id === extra.id)).toBe(true);
    expect((await cats(spA1)).some((c) => c.id === extra.id)).toBe(false);
    expect((await create(owner, spA1, body({ category_id: extra.id }))).status).toBe(400);
    const sub = await owner.call('POST', '/firm/expense-categories', { name_ba: 'Pod', name_en: 'Sub', parent_id: extra.id });
    expect(sub.status).toBe(201);
    const deeper = await owner.call('POST', '/firm/expense-categories', { name_ba: 'Dublje', name_en: 'Deeper', parent_id: sub.body.id });
    expect(deeper.status).toBe(400);
  });

  it('other firms never see or touch them', async () => {
    const mine = await cat(spA1, 'Marketing i prodaja');
    expect((await other.call('PATCH', `/firm/expense-categories/${mine.id}`, { expected_version: mine.version, name_ba: 'x' })).status).toBe(404);
    expect((await other.call('GET', '/firm/expense-categories')).body.items.filter((c: { code: string | null }) => !c.code)).toHaveLength(8);
  });
});

describe('expenses', () => {
  it('a manual expense converts EUR at the peg and flags a currency without a rate (R-14.3)', async () => {
    const eur = (await create(owner, spA2, body({ currency: 'EUR', amount: '100.00' }))).body;
    expect(eur).toMatchObject({ amount_bam: '195.58', rate_missing: false, source: 'MANUAL', class: 'EXPENSE', category_id: null });
    const usd = (await create(owner, spA2, body({ currency: 'USD', amount: '50.00' }))).body;
    expect(usd).toMatchObject({ amount_bam: null, rate_missing: true });
    const sum = (await owner.call('POST', `/sp/${spA2}/expenses/summary`, { from: '2026-12-01', to: '2026-12-31' })).body;
    expect(sum).toMatchObject({ count: 2, total: '195.58', missing_rate_count: 1, uncategorized_count: 2, uncategorized_total: '195.58' });
  });

  it('lists with search, filters and a BAM aggregate that skips the missing rate', async () => {
    const missing = await list(owner, spA2, { filter: { and: [{ rate_missing: { eq: true } }] } });
    expect(missing.body.items).toHaveLength(1);
    const unc = await list(owner, spA2, { filter: { and: [{ uncategorized: { eq: true } }] }, include_total: true, aggregates: { amount_bam: 'sum' } });
    expect(unc.body.total).toBe(2);
    expect(unc.body.aggregates.amount_bam.BAM).toBe('195.58');
    expect((await list(owner, spA2, { search: 'gorivo' })).body.items.length).toBe(2);
    expect((await list(owner, spA2, { sort: [{ field: 'nope', direction: 'asc' }] })).status).toBe(400);
  });

  it('edits a manual expense fully; validates category, title and version', async () => {
    const e = (await create(owner, spA1, body({ title: 'Papir' }))).body;
    const up = await owner.call('PUT', `/sp/${spA1}/expenses/${e.id}`, { expected_version: e.version, title: 'Papir A4', category_id: 'SYS_BANK', amount: '12.00', date: '2026-12-03', notes: 'x' });
    expect(up.body).toMatchObject({ title: 'Papir A4', category_id: 'SYS_BANK', amount: '12.00', amount_bam: '12.00', date: '2026-12-03', notes: 'x' });
    expect((await owner.call('PUT', `/sp/${spA1}/expenses/${e.id}`, { expected_version: e.version, title: 'x', category_id: null })).status).toBe(409);
    expect((await owner.call('PUT', `/sp/${spA1}/expenses/${e.id}`, { expected_version: up.body.version, title: '', category_id: null })).status).toBe(400);
    expect((await owner.call('PUT', `/sp/${spA1}/expenses/${e.id}`, { expected_version: up.body.version, title: 'x', category_id: '00000000-0000-4000-8000-000000000000' })).body.error.field_errors.category_id).toBe('expense_form.err_category');
  });

  it('deletes a manual expense only (R-14.1)', async () => {
    const e = (await create(owner, spA1, body({ title: 'Za brisanje' }))).body;
    expect((await owner.call('DELETE', `/sp/${spA1}/expenses/${e.id}`)).status).toBe(200);
    expect((await owner.call('GET', `/sp/${spA1}/expenses/${e.id}`)).status).toBe(404);
    const line = await bankLine(h, firmA, spA1, { direction: 'OUT', amount: '30.00', postedAt: '2026-12-04' });
    const fromBank = await asSystem((ctx) => service().createFromStatementLine(ctx, spA1, { statementLineId: line, date: '2026-12-04', title: 'Provizija', amount: '30.00', currency: 'BAM' }));
    expect(fromBank.source).toBe('STATEMENT');
    expect((await owner.call('DELETE', `/sp/${spA1}/expenses/${fromBank.id}`)).status).toBe(409);
    const moneyEdit = await owner.call('PUT', `/sp/${spA1}/expenses/${fromBank.id}`, { expected_version: fromBank.version, title: 'Provizija', category_id: null, amount: '31.00' });
    expect(moneyEdit.status).toBe(409);
    const nameEdit = await owner.call('PUT', `/sp/${spA1}/expenses/${fromBank.id}`, { expected_version: fromBank.version, title: 'Provizija banke', category_id: 'SYS_BANK', amount: '30.00' });
    expect(nameEdit.status).toBe(200);
  });
});

describe('linking to a bank line', () => {
  it('offers lines of the same amount within ±42 days and links instead of duplicating', async () => {
    const near = await bankLine(h, firmA, spA1, { direction: 'OUT', amount: '77.70', postedAt: '2026-11-20' });
    await bankLine(h, firmA, spA1, { direction: 'OUT', amount: '77.70', postedAt: '2026-09-01' });
    await bankLine(h, firmA, spA1, { direction: 'IN', amount: '77.70', postedAt: '2026-11-21' });
    const found = (await owner.call('POST', `/sp/${spA1}/expenses/link-candidates`, { date: '2026-12-02', amount: '77.70' })).body.items;
    expect(found.map((c: { line_id: string }) => c.line_id)).toEqual([near]);
    const linked = await create(owner, spA1, body({ title: 'Kafa', amount: '77.70', date: '2026-12-02', statement_line_id: near }));
    expect(linked.body).toMatchObject({ source: 'STATEMENT', statement_line_id: near, date: '2026-11-20' });
    expect((await owner.call('POST', `/sp/${spA1}/expenses/link-candidates`, { date: '2026-12-02', amount: '77.70' })).body.items).toEqual([]);
    expect((await create(owner, spA1, body({ statement_line_id: near }))).status).toBe(409);
  });
});

describe('categorising', () => {
  it('offers the similar ones and applies to all (AC-14.4)', async () => {
    const spId = await h.fixtures.sp(firmA, 'SP mtel');
    const ids: string[] = [];
    for (let k = 0; k < 6; k++) ids.push((await create(owner, spId, body({ title: `Račun ${k}`, supplier: k % 2 ? 'M:TEL' : ' m:tel ', date: `2026-12-0${k + 1}` }))).body.id);
    await create(owner, spId, body({ title: 'Drugo', supplier: 'BH Telecom' }));
    const utilities = (await cats(spId)).find((c) => c.name_ba === 'Režije')!;
    const similar = await owner.call('POST', `/sp/${spId}/expenses/${ids[0]}/similar`, { category_id: utilities.id });
    expect(similar.body.count).toBe(5);
    const done = await owner.call('POST', `/sp/${spId}/expenses/categorize`, { ids: [ids[0]], category_id: utilities.id, apply_to_similar: true });
    expect(done.body.updated).toBe(6);
    expect((await owner.call('POST', `/sp/${spId}/expenses/${ids[0]}/similar`, { category_id: utilities.id })).body.count).toBe(0);
    const unc = (await list(owner, spId, { filter: { and: [{ uncategorized: { eq: true } }] } })).body.items;
    expect(unc.map((r: { title: string }) => r.title)).toEqual(['Drugo']);
    const only = await owner.call('POST', `/sp/${spId}/expenses/categorize`, { ids: [unc[0].id], category_id: null });
    expect(only.body.updated).toBe(0);
  });
});

describe('seam for matching', () => {
  it('links an outflow to the one open supplier invoice it pays: exact amount and its number in the text (business 12.3.3, 26.7)', async () => {
    const si = (await owner.call('POST', `/sp/${spA2}/supplier-invoices`, { supplier_name: 'Elektro Doboj', number: 'UF-2025/77', invoice_date: '2026-11-20', received_date: '2026-11-21', net_amount: '100', vat_amount: '17', vat_deductible: true })).body;
    await owner.call('POST', `/sp/${spA2}/supplier-invoices`, { supplier_name: 'Drugi', number: 'X-9', invoice_date: '2026-11-20', received_date: '2026-11-21', net_amount: '100', vat_amount: '17', vat_deductible: true });
    const other = await bankLine(h, firmA, spA2, { direction: 'OUT', amount: '117.00', postedAt: '2026-12-06', description: 'Uplata po racunu' });
    const none = await asSystem((ctx) => service().createFromStatementLine(ctx, spA2, { statementLineId: other, date: '2026-12-06', title: 'Uplata', amount: '117.00', currency: 'BAM' }));
    // Two invoices of 117.00 and neither number nor supplier in the text: not linked.
    expect(none.supplier_invoice_id).toBeNull();
    const line = await bankLine(h, firmA, spA2, { direction: 'OUT', amount: '117.00', postedAt: '2026-12-07', description: 'Placanje fakture UF-2025/77' });
    const e = await asSystem((ctx) => service().createFromStatementLine(ctx, spA2, { statementLineId: line, date: '2026-12-07', title: 'Placanje', amount: '117.00', currency: 'BAM' }));
    expect(e).toMatchObject({ supplier_invoice_id: si.id, supplier: 'Elektro Doboj' });
    // Paid: a second payment of the same amount does not link to it again.
    const again = await bankLine(h, firmA, spA2, { direction: 'OUT', amount: '117.00', postedAt: '2026-12-08', description: 'UF-2025/77' });
    const e2 = await asSystem((ctx) => service().createFromStatementLine(ctx, spA2, { statementLineId: again, date: '2026-12-08', title: 'x', amount: '117.00', currency: 'BAM' }));
    expect(e2.supplier_invoice_id).toBeNull();
  });

  it('files taxes and contributions under "Porezi i doprinosi", never a business category (AC-14.3)', async () => {
    const line = await bankLine(h, firmA, spA1, { direction: 'OUT', amount: '320.00', postedAt: '2026-12-05' });
    const e = await asSystem((ctx) => service().createFromStatementLine(ctx, spA1, {
      statementLineId: line, date: '2026-12-05', title: 'Doprinosi', amount: '320.00', currency: 'BAM', class: 'CONTRIBUTION_PAYMENT',
    }));
    expect(e).toMatchObject({ class: 'CONTRIBUTION_PAYMENT', category_id: 'SYS_TAXES', source: 'STATEMENT' });
    const again = await asSystem((ctx) => service().createFromStatementLine(ctx, spA1, { statementLineId: line, date: '2026-12-05', title: 'x', amount: '1.00', currency: 'BAM' }));
    expect(again.id).toBe(e.id);
    const taxes = await list(owner, spA1, { filter: { and: [{ category_id: { eq: 'SYS_TAXES' } }] } });
    expect(taxes.body.items.map((r: { id: string }) => r.id)).toContain(e.id);
    expect(await asSystem((ctx) => service().removeForStatementLine(ctx, spA1, line))).toBe(true);
    expect((await owner.call('GET', `/sp/${spA1}/expenses/${e.id}`)).status).toBe(404);
  });
});
