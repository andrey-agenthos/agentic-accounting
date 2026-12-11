import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from '../test/harness';
import { bankLine } from '../test/ledger-fixtures';
import { IncomeBookService } from './service/income-book.service';

let h: Harness;
let firmA: string, firmB: string, spA1: string, spA2: string, spB1: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;
let custA1: string, ownerId: string;

const entryBody = (extra: Record<string, unknown> = {}) => ({ posted_at: '2026-03-10', description: 'Gotovinska prodaja', column: 'goods', amount: '100.00', ...extra });
const create = (c: typeof owner, spId: string, body: Record<string, unknown> = entryBody()) => c.call('POST', `/sp/${spId}/income-book`, body);
const list = (c: typeof owner, spId: string, body: Record<string, unknown> = {}) => c.call('POST', `/sp/${spId}/income-book/query`, { first: 100, ...body });
const summary = (spId: string, year: number) => owner.call('POST', `/sp/${spId}/income-book/summary`, { year });
const invoiceBody = (extra: Record<string, unknown> = {}) => ({
  customer_id: custA1, issued_at: '2026-11-01', due_at: '2026-11-30', issue: true, income_column: 'services', lines: [{ description: 'Usluga', quantity: '1', unit_price: '1200.00' }], ...extra,
});
const pay = (spId: string, inv: { id: string; version: number }, extra: Record<string, unknown> = {}) =>
  owner.call('POST', `/sp/${spId}/invoices/${inv.id}/payments`, { paid_on: '2026-11-03', expected_version: inv.version, ...extra });
const issue = async (spId: string, extra: Record<string, unknown> = {}) => (await owner.call('POST', `/sp/${spId}/invoices`, invoiceBody(extra))).body;

beforeAll(async () => {
  h = await startHarness();
  firmA = await h.fixtures.firm('Biro A');
  firmB = await h.fixtures.firm('Biro B');
  spA1 = await h.fixtures.sp(firmA, 'SP A1');
  spA2 = await h.fixtures.sp(firmA, 'SP A2');
  spB1 = await h.fixtures.sp(firmB, 'SP B1');
  ownerId = await h.fixtures.member(firmA, 'owner@a.test', 'OWNER');
  const acc = await h.fixtures.member(firmA, 'acc@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firmA, spA1, acc);
  await h.fixtures.member(firmB, 'other@b.test', 'OWNER');
  await h.fixtures.spUser(firmA, spA1, 'sp@a.test');
  [owner, accountant, spUser, other] = [h.client(), h.client(), h.client(), h.client()];
  await owner.signIn('owner@a.test');
  await accountant.signIn('acc@a.test');
  await spUser.signIn('sp@a.test');
  await other.signIn('other@b.test');
  custA1 = (await owner.call('POST', `/sp/${spA1}/customers`, { name: 'Acme d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000001', address: 'Ulica 1', city: 'Banja Luka' })).body.id;
});
afterAll(async () => { await h?.stop(); });

describe('access', () => {
  it('needs a session, and another firm gets 404', async () => {
    expect((await h.client().call('POST', `/sp/${spA1}/income-book/query`, { first: 1 })).status).toBe(401);
    expect((await list(other, spA1)).status).toBe(404);
    expect((await list(owner, spB1)).status).toBe(404);
  });
  it('an accountant works in assigned SPs only, an SP user in their own', async () => {
    expect((await list(accountant, spA1)).status).toBe(200);
    expect((await list(accountant, spA2)).status).toBe(403);
    expect((await create(spUser, spA1)).status).toBe(201);
    expect((await create(spUser, spA2)).status).toBe(404);
  });
});

describe('numbering and storno', () => {
  it('numbers entries per SP and year, and a deleted entry keeps its number (AC-13.3)', async () => {
    const nums = [];
    for (const d of ['2026-02-01', '2026-02-02', '2026-02-03']) nums.push((await create(owner, spA2, entryBody({ posted_at: d }))).body);
    expect(nums.map((n) => n.entry_number)).toEqual([1, 2, 3]);
    const gone = await owner.call('DELETE', `/sp/${spA2}/income-book/${nums[1].id}`);
    expect(gone.body).toMatchObject({ status: 'STORNO', entry_number: 2, storno_reason: 'USER' });
    const next = (await create(owner, spA2, entryBody({ posted_at: '2026-02-04' }))).body;
    expect(next.entry_number).toBe(4);
    expect((await create(owner, spA2, entryBody({ posted_at: '2027-01-02' }))).body.entry_number).toBe(1);
    expect((await owner.call('DELETE', `/sp/${spA2}/income-book/${nums[1].id}`)).status).toBe(409);
    const rows = (await list(owner, spA2, { filter: { and: [{ year: { eq: 2026 } }] }, sort: [{ field: 'entry_number', direction: 'asc' }] })).body.items;
    expect(rows.map((r: { entry_number: number; status: string }) => [r.entry_number, r.status])).toEqual([[1, 'ACTIVE'], [2, 'STORNO'], [3, 'ACTIVE'], [4, 'ACTIVE']]);
  });

  it('concurrent creates never share a number', async () => {
    const res = await Promise.all(Array.from({ length: 8 }, () => create(owner, spA1, entryBody({ posted_at: '2025-05-05' }))));
    expect(res.every((r) => r.status === 201)).toBe(true);
    expect(new Set(res.map((r) => r.body.entry_number)).size).toBe(8);
  });

  it('puts the amount in one column and the total follows', async () => {
    const e = (await create(owner, spA1, entryBody({ column: 'financial', amount: '12.50' }))).body;
    expect(e).toMatchObject({ financial: '12.50', services: '0.00', total: '12.50', pdv: '0.00', source: 'MANUAL' });
    expect((await create(owner, spA1, entryBody({ amount: '0.00' }))).status).toBe(400);
    expect((await create(owner, spA1, entryBody({ amount: '12.5' }))).status).toBe(400);
  });
});

describe('editing', () => {
  it('a hand entry is fully editable; the year cannot change', async () => {
    const e = (await create(owner, spA1, entryBody({ posted_at: '2026-04-01' }))).body;
    const up = await owner.call('PUT', `/sp/${spA1}/income-book/${e.id}`, { expected_version: e.version, description: 'Novo', column: 'services', amount: '250.00', posted_at: '2026-04-09' });
    expect(up.body).toMatchObject({ description: 'Novo', services: '250.00', goods: '0.00', total: '250.00', posted_at: '2026-04-09', version: e.version + 1 });
    const year = await owner.call('PUT', `/sp/${spA1}/income-book/${e.id}`, { expected_version: up.body.version, description: 'x', column: 'services', posted_at: '2027-01-01' });
    expect(year.status).toBe(400);
    expect(year.body.error.field_errors.posted_at).toBe('income_form.err_year');
    const stale = await owner.call('PUT', `/sp/${spA1}/income-book/${e.id}`, { expected_version: e.version, description: 'x', column: 'services' });
    expect(stale.status).toBe(409);
  });

  it('an entry from an invoice allows only description and column (business 13.4)', async () => {
    const inv = await issue(spA1);
    const paid = await pay(spA1, inv);
    expect(paid.status).toBe(200);
    const entry = (await list(owner, spA1, { filter: { and: [{ source: { eq: 'INVOICE_MANUAL' } }] } })).body.items[0];
    const money = await owner.call('PUT', `/sp/${spA1}/income-book/${entry.id}`, { expected_version: entry.version, description: entry.description, column: 'services', amount: '1.00' });
    expect(money.status).toBe(409);
    const ok = await owner.call('PUT', `/sp/${spA1}/income-book/${entry.id}`, { expected_version: entry.version, description: 'Izmijenjen opis', column: 'goods' });
    expect(ok.body).toMatchObject({ description: 'Izmijenjen opis', goods: '1200.00', services: '0.00', total: '1200.00' });
  });
});

describe('entries from paid invoices', () => {
  it('paying an invoice adds the entry on the payment date, in the invoice column (AC-13.1 shape)', async () => {
    const inv = await issue(spA2, { customer_id: (await owner.call('POST', `/sp/${spA2}/customers`, { name: 'Beta d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000002', address: 'x', city: 'y' })).body.id });
    const paid = await pay(spA2, inv, { paid_on: '2026-11-05' });
    expect(paid.body.status).toBe('PAID');
    const entry = (await list(owner, spA2, { filter: { and: [{ invoice_id: { eq: inv.id } }] } }));
    expect(entry.status).toBe(400); // invoice_id is not an allowlisted filter
    const rows = (await list(owner, spA2, { filter: { and: [{ source: { eq: 'INVOICE_MANUAL' } }] } })).body.items;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ services: '1200.00', total: '1200.00', posted_at: '2026-11-05', invoice_number: inv.number, customer: 'Beta d.o.o.', status: 'ACTIVE' });
    expect(rows[0].description).toBe(`${inv.number} · Beta d.o.o.`);
  });

  it('"add to book" off leaves a reconciliation gap that from-payment closes, once', async () => {
    const inv = await issue(spA1);
    const before = (await summary(spA1, 2026)).body.payments_without_entry;
    const paid = await pay(spA1, inv, { add_to_book: false });
    const gap = (await summary(spA1, 2026)).body.payments_without_entry;
    expect(gap).toBe(before + 1);
    const detail = (await owner.call('GET', `/sp/${spA1}/invoices/${inv.id}`)).body;
    expect(paid.body.payments).toHaveLength(1);
    const fixed = await owner.call('POST', `/sp/${spA1}/income-book/from-payment`, { payment_id: detail.payments[0].id });
    expect(fixed.status).toBe(200);
    const again = await owner.call('POST', `/sp/${spA1}/income-book/from-payment`, { payment_id: detail.payments[0].id });
    expect(again.body.id).toBe(fixed.body.id);
    expect((await summary(spA1, 2026)).body.payments_without_entry).toBe(before);
  });

  it('deleting the manual payment storno-es its entry; the number stays used', async () => {
    const inv = await issue(spA1);
    await pay(spA1, inv);
    const detail = (await owner.call('GET', `/sp/${spA1}/invoices/${inv.id}`)).body;
    const live = (await list(owner, spA1, { filter: { and: [{ source: { eq: 'INVOICE_MANUAL' } }, { status: { eq: 'ACTIVE' } }] } })).body.items.length;
    const del = await owner.call('DELETE', `/sp/${spA1}/invoices/${inv.id}/payments/${detail.payments[0].id}`);
    expect(del.status).toBe(200);
    const after = (await list(owner, spA1, { filter: { and: [{ source: { eq: 'INVOICE_MANUAL' } }, { status: { eq: 'ACTIVE' } }] } })).body.items.length;
    expect(after).toBe(live - 1);
    const storno = (await list(owner, spA1, { filter: { and: [{ status: { eq: 'STORNO' } }] } })).body.items;
    expect(storno.some((r: { description: string }) => r.description.startsWith(inv.number))).toBe(true);
  });

  it('a payment in a currency without a rate does not make an entry (but EUR is converted at the peg)', async () => {
    const usd = await issue(spA1, { currency: 'USD' });
    await pay(spA1, usd);
    const eur = await issue(spA1, { currency: 'EUR', lines: [{ description: 'x', quantity: '1', unit_price: '100.00' }] });
    await pay(spA1, eur, { paid_on: '2026-11-10' });
    const rows = (await list(owner, spA1, { filter: { and: [{ posted_at: { eq: '2026-11-10' } }] } })).body.items;
    expect(rows.map((r: { total: string }) => r.total)).toContain('195.58');
  });
});

describe('summary', () => {
  it('groups by month with running year-to-date, excluding storno', async () => {
    const spId = await h.fixtures.sp(firmA, 'SP sum');
    await create(owner, spId, entryBody({ posted_at: '2026-01-15', amount: '100.00', column: 'goods' }));
    await create(owner, spId, entryBody({ posted_at: '2026-01-20', amount: '50.00', column: 'services' }));
    const gone = (await create(owner, spId, entryBody({ posted_at: '2026-02-02', amount: '999.00' }))).body;
    await owner.call('DELETE', `/sp/${spId}/income-book/${gone.id}`);
    await create(owner, spId, entryBody({ posted_at: '2026-03-05', amount: '10.00', column: 'goods' }));
    const s = (await summary(spId, 2026)).body;
    expect(s.months.map((m: { month: number; total: string; ytd: string; count: number }) => [m.month, m.total, m.ytd, m.count])).toEqual([[1, '150.00', '150.00', 2], [3, '10.00', '160.00', 1]]);
    expect(s.totals).toMatchObject({ goods: '110.00', services: '50.00', total: '160.00' });
    expect(s.years).toContain(2026);
    expect((await summary(spId, 2030)).body.totals.total).toBe('0.00');
  });

  it('carries the firm\'s income book layout and the V2 columns over the same data (business 26.3)', async () => {
    const spId = await h.fixtures.sp(firmA, 'SP v2');
    await create(owner, spId, entryBody({ posted_at: '2026-04-15', amount: '80.00', column: 'services' }));
    expect((await summary(spId, 2026)).body).toMatchObject({ income_book_version: 'V1', totals: { pdv: '0.00', total_net: '80.00', total: '80.00' } });
    const firm = (await owner.call('GET', '/firm/settings')).body;
    const { closed_at: _c, purge_after: _p, version, ...fields } = firm;
    const nulls = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v === null ? '' : v]));
    const put = await owner.call('PUT', '/firm/settings', { ...nulls, income_book_version: 'V2', expected_version: version });
    expect(put.status).toBe(200);
    expect(put.body.income_book_version).toBe('V2');
    expect((await summary(spId, 2026)).body.income_book_version).toBe('V2');
    const rows = (await list(owner, spId, { filter: { and: [{ year: { eq: 2026 } }] } })).body.items;
    expect(rows[0]).toMatchObject({ services: '80.00', pdv: '0.00', total_net: '80.00' });
    // Back to V1: nothing in the data changed.
    await owner.call('PUT', '/firm/settings', { ...nulls, income_book_version: 'V1', expected_version: put.body.version });
    expect((await summary(spId, 2026)).body.income_book_version).toBe('V1');
  });
});

describe('seam for matching', () => {
  const service = () => h.app.get(IncomeBookService, { strict: false });
  const asSystem = <T>(firmId: string, fn: (ctx: Parameters<IncomeBookService['createFromStatementLine']>[0]) => Promise<T>) =>
    h.t.db.runInScope({ firmId, actor: { type: 'system', id: null } }, (tx) => fn({ tx, firmId, actor: { type: 'system', id: null }, requestId: 'test' }));

  it('creates a bank entry, once per line, with no click (AC-13.1)', async () => {
    const line = await bankLine(h, firmA, spA1, { direction: 'IN', amount: '1200.00', postedAt: '2026-11-05' });
    const input = { statementLineId: line, postedAt: '2026-11-05', amount: '1200.00', description: '001/2026 · Acme · Izvod 14' };
    const a = await asSystem(firmA, (ctx) => service().createFromStatementLine(ctx, spA1, input));
    const b = await asSystem(firmA, (ctx) => service().createFromStatementLine(ctx, spA1, input));
    expect(a).toMatchObject({ source: 'STATEMENT', services: '1200.00', posted_at: '2026-11-05', created_by_system: true, statement_line_id: line });
    expect(b.id).toBe(a.id);
    const undone = await asSystem(firmA, (ctx) => service().stornoFor(ctx, spA1, { statementLineId: line }, 'LINE_DECISION_UNDONE'));
    expect(undone).toBe(1);
    expect((await owner.call('GET', `/sp/${spA1}/income-book/${a.id}`)).body.status).toBe('STORNO');
  });

  it('a user cannot storno a bank entry directly', async () => {
    const line = await bankLine(h, firmA, spA1, { direction: 'IN', amount: '5.00', postedAt: '2026-06-05' });
    const e = await asSystem(firmA, (ctx) => service().createFromStatementLine(ctx, spA1, { statementLineId: line, postedAt: '2026-06-05', amount: '5.00', description: 'Uplata' }));
    expect((await owner.call('DELETE', `/sp/${spA1}/income-book/${e.id}`)).status).toBe(409);
  });

  it('the bank line claims a manual payment: one entry, bank date, source STATEMENT (AC-13.2)', async () => {
    const inv = await issue(spA1, { issued_at: '2026-10-20', due_at: '2026-11-20' });
    await pay(spA1, inv, { paid_on: '2026-10-03' });
    const detail = (await owner.call('GET', `/sp/${spA1}/invoices/${inv.id}`)).body;
    const paymentId = detail.payments[0].id;
    const line = await bankLine(h, firmA, spA1, { direction: 'IN', amount: '1200.00', postedAt: '2026-10-05' });
    const claimed = await asSystem(firmA, (ctx) => service().createFromStatementLine(ctx, spA1, {
      statementLineId: line, postedAt: '2026-10-05', amount: '1200.00', description: 'ignored', invoicePaymentId: paymentId, invoiceId: inv.id,
    }));
    expect(claimed).toMatchObject({ posted_at: '2026-10-05', source: 'STATEMENT', statement_line_id: line, invoice_number: inv.number });
    const all = (await list(owner, spA1, { search: inv.number })).body.items.filter((r: { status: string }) => r.status === 'ACTIVE');
    expect(all).toHaveLength(1);
  });

  it('audits entry changes with the actor', async () => {
    const rows = await h.t.db.runCrossFirm('test', (tx) => tx.execute(`SELECT action FROM audit_event WHERE entity = 'income_entry' AND actor_id = '${ownerId}' LIMIT 1` as never));
    expect(rows.rows.length).toBe(1);
  });
});
