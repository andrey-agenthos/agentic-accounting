import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from '../test/harness';

let h: Harness;
let firmA: string, firmB: string, spA1: string, spA2: string, spB1: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;
let custA1: string, custA2: string;

const line = (description = 'Usluga', quantity = '1', unit_price = '100.00') => ({ description, quantity, unit_price });
const draftBody = (customer_id: string, extra: Record<string, unknown> = {}) => ({
  customer_id, issued_at: '2026-12-07', due_at: '2026-12-22', lines: [line()], ...extra,
});
const create = (c: typeof owner, spId: string, body: Record<string, unknown>) => c.call('POST', `/sp/${spId}/invoices`, body);
const list = (c: typeof owner, spId: string, body: Record<string, unknown> = {}) => c.call('POST', `/sp/${spId}/invoices/query`, { first: 50, ...body });
const status = (c: typeof owner, spId: string, id: string, body: Record<string, unknown>) => c.call('POST', `/sp/${spId}/invoices/${id}/status`, body);
const issue = async (spId: string, customer: string, extra: Record<string, unknown> = {}) => (await create(owner, spId, draftBody(customer, { issue: true, ...extra }))).body;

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
  const cust = (spId: string, name: string, taxId: string, extra: Record<string, unknown> = {}) =>
    owner.call('POST', `/sp/${spId}/customers`, { name, type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: taxId, address: 'Ulica 1', city: 'Banja Luka', ...extra });
  custA1 = (await cust(spA1, 'Acme d.o.o.', '4400000000001')).body.id;
  custA2 = (await cust(spA2, 'Beta d.o.o.', '4400000000002')).body.id;
});
afterAll(async () => { await h?.stop(); });

describe('access', () => {
  it('needs a session, and another firm gets 404', async () => {
    expect((await h.client().call('POST', `/sp/${spA1}/invoices/query`, { first: 1 })).status).toBe(401);
    expect((await list(other, spA1)).status).toBe(404);
    expect((await list(owner, spB1)).status).toBe(404);
  });
  it('an accountant works in assigned SPs only, an SP user in their own', async () => {
    expect((await list(accountant, spA1)).status).toBe(200);
    expect((await list(accountant, spA2)).status).toBe(403);
    expect((await list(spUser, spA1)).status).toBe(200);
    expect((await list(spUser, spA2)).status).toBe(404);
  });
  it('a customer of another SP cannot be invoiced', async () => {
    const res = await create(owner, spA1, draftBody(custA2));
    expect(res.status).toBe(400);
    expect(res.body.error.field_errors.customer_id).toBe('invoice_form.err_customer');
  });
});

describe('creating and numbering', () => {
  it('saves a draft without a number, and issuing assigns the next counter (AC-17.2.1)', async () => {
    const draft = (await create(owner, spA1, draftBody(custA1))).body;
    expect(draft).toMatchObject({ status: 'DRAFT', number: null, amount: '100.00', open_amount: '0.00', currency: 'BAM', customer: 'Acme d.o.o.' });
    const issued = await status(owner, spA1, draft.id, { status: 'ISSUED', expected_version: draft.version });
    expect(issued.body).toMatchObject({ status: 'ISSUED', number: '001/2026', open_amount: '100.00' });
    const next = await issue(spA1, custA1);
    expect(next.number).toBe('002/2026');
  });

  it('the counter resets each year and proformas have their own series', async () => {
    expect((await issue(spA1, custA1, { issued_at: '2027-01-05', due_at: '2027-01-20' })).number).toBe('001/2027');
    expect((await issue(spA1, custA1, { type: 'PROFORMA' })).number).toBe('P-001/2026');
  });

  it('computes line amounts with rounding, the total and the BAM figure for EUR', async () => {
    const inv = await issue(spA1, custA1, { currency: 'EUR', lines: [line('A', '2.5', '10.00'), line('B', '3', '0.33')] });
    expect(inv.lines.map((l: { amount: string }) => l.amount)).toEqual(['25.00', '0.99']);
    expect(inv).toMatchObject({ amount: '25.99', currency: 'EUR', amount_bam: '50.83' });
  });

  it('rejects a duplicate hand-typed number inside the series, and a due date before the issue date', async () => {
    const taken = await create(owner, spA1, draftBody(custA1, { issue: true, number: '001/2026' }));
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('INVOICE_NUMBER_TAKEN');
    const bad = await create(owner, spA1, draftBody(custA1, { due_at: '2026-12-01' }));
    expect(bad.status).toBe(400);
    expect(bad.body.error.field_errors.due_at).toBe('invoice_form.err_due');
  });

  it('the same number is fine in another SP, and two concurrent issues never share a number (AC-17.2.2)', async () => {
    const c2 = (await owner.call('POST', `/sp/${spA2}/customers`, { name: 'Gama', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000003', address: 'x', city: 'y' })).body.id;
    const other = await issue(spA2, c2);
    expect(other.number).toBe('001/2026');
    const results = await Promise.all(Array.from({ length: 6 }, () => create(owner, spA2, draftBody(c2, { issue: true }))));
    const numbers = results.map((r) => r.body.number);
    expect(results.every((r) => r.status < 300)).toBe(true);
    expect(new Set(numbers).size).toBe(6);
  });
});

describe('list', () => {
  it('filters by status, overdue and search; derives open amount and overdue days', async () => {
    const late = await issue(spA1, custA1, { issued_at: '2025-11-01', due_at: '2025-11-15' });
    const res = await list(owner, spA1, { filter: { and: [{ overdue: { eq: true } }] }, include_total: true });
    expect(res.body.items.map((r: { id: string }) => r.id)).toContain(late.id);
    const row = res.body.items.find((r: { id: string }) => r.id === late.id);
    expect(row.overdue_days).toBeGreaterThan(0);
    expect(row.status).toBe('ISSUED');
    const drafts = await list(owner, spA1, { filter: { and: [{ status: { in: ['DRAFT'] } }] } });
    expect(drafts.body.items.every((r: { status: string }) => r.status === 'DRAFT')).toBe(true);
    const found = await list(owner, spA1, { search: 'acme', first: 3, sort: [{ field: 'number', direction: 'asc' }] });
    expect(found.body.items.length).toBe(3);
    expect(found.body.page_info.has_next).toBe(true);
    const exact = await list(owner, spA1, { search: '25.99' });
    expect(exact.body.items.length).toBe(1);
  });
  it('aggregates money per currency and rejects unknown fields', async () => {
    const res = await list(owner, spA1, { aggregates: { amount: 'sum' } });
    expect(res.body.aggregates.amount.BAM).toMatch(/^\d+\.\d{2}$/);
    expect((await list(owner, spA1, { sort: [{ field: 'nope', direction: 'asc' }] })).status).toBe(400);
  });
});

describe('status transitions and payments', () => {
  it('follows the allowed transitions and demands a reason to cancel', async () => {
    const inv = await issue(spA1, custA1);
    const noReason = await status(owner, spA1, inv.id, { status: 'CANCELLED', expected_version: inv.version });
    expect(noReason.status).toBe(400);
    const sent = (await status(owner, spA1, inv.id, { status: 'SENT', expected_version: inv.version })).body;
    expect(sent.status).toBe('SENT');
    expect(sent.sent_at).toBeTruthy();
    expect((await status(owner, spA1, inv.id, { status: 'SENT', expected_version: sent.version })).body.error.code).toBe('INVALID_STATE');
    const cancelled = (await status(owner, spA1, inv.id, { status: 'CANCELLED', reason: 'Greška', expected_version: sent.version })).body;
    expect(cancelled).toMatchObject({ status: 'CANCELLED', status_reason: 'Greška', open_amount: '0.00' });
    const reopened = (await status(owner, spA1, inv.id, { status: 'ISSUED', expected_version: cancelled.version })).body;
    expect(reopened).toMatchObject({ status: 'ISSUED', number: inv.number, status_reason: null });
  });

  it('records a partial then the full payment, and removing payments reopens (AC-17.1.1)', async () => {
    const inv = await issue(spA1, custA1, { lines: [line('Posao', '1', '1200.00')] });
    const part = await (owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/payments`, { paid_on: '2026-12-10', amount: '200.00', expected_version: inv.version }));
    expect(part.body).toMatchObject({ status: 'PARTIALLY_PAID', paid_amount: '200.00', open_amount: '1000.00' });
    const over = await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/payments`, { paid_on: '2026-12-11', amount: '1000.01', expected_version: part.body.version });
    expect(over.status).toBe(400);
    const full = await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/payments`, { paid_on: '2026-12-11', expected_version: part.body.version });
    expect(full.body).toMatchObject({ status: 'PAID', paid_amount: '1200.00', open_amount: '0.00', paid_at: '2026-12-11' });
    expect(full.body.payments).toHaveLength(2);
    // With payments, hand transitions and line edits are blocked (business 17.1.2).
    expect((await status(owner, spA1, inv.id, { status: 'CANCELLED', reason: 'x', expected_version: full.body.version })).body.error.code).toBe('INVALID_STATE');
    const edit = await owner.call('PUT', `/sp/${spA1}/invoices/${inv.id}`, { ...draftBody(custA1), expected_version: full.body.version });
    expect(edit.body.error.code).toBe('INVALID_STATE');
    const [p1, p2] = full.body.payments;
    const back1 = await owner.call('DELETE', `/sp/${spA1}/invoices/${inv.id}/payments/${p2.id}`);
    expect(back1.body).toMatchObject({ status: 'PARTIALLY_PAID', paid_amount: '200.00', paid_at: null });
    const back2 = await owner.call('DELETE', `/sp/${spA1}/invoices/${inv.id}/payments/${p1.id}`);
    expect(back2.body).toMatchObject({ status: 'ISSUED', paid_amount: '0.00', open_amount: '1200.00' });
  });

  it('corrects a manual payment: status, paid date and its income book entry follow (business 17.1.2)', async () => {
    const inv = await issue(spA1, custA1, { lines: [line('Ispravka', '1', '1000.00')] });
    const part = (await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/payments`, { paid_on: '2026-12-10', amount: '400.00', expected_version: inv.version })).body;
    const [pay] = part.payments;
    const url = `/sp/${spA1}/invoices/${inv.id}/payments/${pay.id}`;
    expect((await owner.call('PUT', url, { paid_on: '2026-12-12', amount: '1000.01', expected_version: part.version })).status).toBe(400);
    expect((await owner.call('PUT', url, { paid_on: '2026-12-12', amount: '1000.00', expected_version: inv.version })).status).toBe(409);
    const full = (await owner.call('PUT', url, { paid_on: '2026-12-12', amount: '1000.00', expected_version: part.version })).body;
    expect(full).toMatchObject({ status: 'PAID', paid_amount: '1000.00', open_amount: '0.00', paid_at: '2026-12-12' });
    expect(full.payments).toEqual([expect.objectContaining({ id: pay.id, paid_on: '2026-12-12', amount: '1000.00' })]);
    const entries = (await owner.call('POST', `/sp/${spA1}/income-book/query`, { first: 50 })).body.items.filter((e: { invoice_id: string; status: string }) => e.invoice_id === inv.id && e.status === 'ACTIVE');
    expect(entries.map((e: { posted_at: string; total: string }) => [e.posted_at, e.total])).toEqual([['2026-12-12', '1000.00']]);
    const less = (await owner.call('PUT', url, { paid_on: '2026-12-12', amount: '300.00', expected_version: full.version })).body;
    expect(less).toMatchObject({ status: 'PARTIALLY_PAID', paid_amount: '300.00', open_amount: '700.00', paid_at: null });
  });

  it('a draft and a proforma take no payments', async () => {
    const draft = (await create(owner, spA1, draftBody(custA1))).body;
    const res = await owner.call('POST', `/sp/${spA1}/invoices/${draft.id}/payments`, { paid_on: '2026-12-10', expected_version: draft.version });
    expect(res.body.error.code).toBe('INVALID_STATE');
    const pro = await issue(spA1, custA1, { type: 'PROFORMA' });
    expect((await owner.call('POST', `/sp/${spA1}/invoices/${pro.id}/payments`, { paid_on: '2026-12-10', expected_version: pro.version })).body.error.code).toBe('INVALID_STATE');
  });
});

describe('editing and deleting', () => {
  it('edits lines of an unpaid invoice, keeps its number, and guards concurrent edits with the version', async () => {
    const inv = await issue(spA1, custA1);
    const edited = await owner.call('PUT', `/sp/${spA1}/invoices/${inv.id}`, { ...draftBody(custA1, { lines: [line('Nova', '2', '50.00')] }), expected_version: inv.version });
    expect(edited.body).toMatchObject({ number: inv.number, amount: '100.00', status: 'ISSUED' });
    expect(edited.body.lines[0].description).toBe('Nova');
    const stale = await owner.call('PUT', `/sp/${spA1}/invoices/${inv.id}`, { ...draftBody(custA1), expected_version: inv.version });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('deletes only drafts', async () => {
    const draft = (await create(owner, spA1, draftBody(custA1))).body;
    expect((await owner.call('DELETE', `/sp/${spA1}/invoices/${draft.id}`)).body).toEqual({ ok: true });
    expect((await owner.call('GET', `/sp/${spA1}/invoices/${draft.id}`)).status).toBe(404);
    const issued = await issue(spA1, custA1);
    expect((await owner.call('DELETE', `/sp/${spA1}/invoices/${issued.id}`)).body.error.code).toBe('INVALID_STATE');
  });
});

describe('tenancy and audit', () => {
  it('an SP user cannot read another SP’s invoice by id', async () => {
    const mine = await issue(spA1, custA1);
    expect((await spUser.call('GET', `/sp/${spA1}/invoices/${mine.id}`)).status).toBe(200);
    expect((await owner.call('GET', `/sp/${spA2}/invoices/${mine.id}`)).status).toBe(404);
    expect((await other.call('GET', `/sp/${spA1}/invoices/${mine.id}`)).status).toBe(404);
  });
  it('writes an audit event for each change', async () => {
    const events = await h.t.db.runCrossFirm('test assert', (tx) => tx.execute(`SELECT action FROM audit_event WHERE entity = 'invoice'` as never));
    const actions = new Set((events.rows as { action: string }[]).map((r) => r.action));
    expect(actions).toEqual(new Set(['invoice.created', 'invoice.status_changed', 'invoice.payment_recorded', 'invoice.payment_updated', 'invoice.payment_deleted', 'invoice.updated', 'invoice.deleted']));
  });
});

describe('SP bank account in use (business 19)', () => {
  it('an account an invoice pays into cannot be deleted', async () => {
    const acc = (await owner.call('POST', `/sp/${spA1}/bank-accounts`, { kind: 'DOMESTIC', account_number: '5620000000000021', currency: 'BAM' })).body;
    await issue(spA1, custA1, { payment_account_id: acc.id });
    const del = await owner.call('DELETE', `/sp/${spA1}/bank-accounts/${acc.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error).toMatchObject({ code: 'BANK_ACCOUNT_IN_USE', params: { statements: 0, invoices: 1 } });
  });
});
