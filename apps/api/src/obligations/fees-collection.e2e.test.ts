import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, newId, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { addMonths, currentMonth, monthEnd } from './months';

/** Naplata (business 29, tech 16): who paid the firm, who owes, what comes in. */
let h: Harness;
let firm: string, other: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, stranger: ReturnType<Harness['client']>;
const sps: Record<'paid' | 'arrears' | 'late' | 'unconfirmed' | 'noFee' | 'closed' | 'split' | 'waived', string> = {} as never;

// The collection month is last month, so every due date in it is already past whatever day the suite runs.
const C = addMonths(currentMonth(), -1);
const S = addMonths(C, -1);
const due = (collection: string) => `${collection}-15`;
const PAID_ON = `${C}-20`;

const sys = (fn: (tx: any) => Promise<unknown>) => h.t.db.runCrossFirm('test fixture', fn);
const charge = (firmId: string, spId: string, period: string, amount: string, status = 'OPEN') => sys((tx) => tx.insert(schema.obligation).values({
  firmId, spId, period, kind: 'SERVICE_FEE', amount, status, dueDate: due(addMonths(period, 1)), ...(status === 'WAIVED' ? { waivedReason: 'Dogovor' } : {}),
}));
const statementThrough = (spId: string, to: string) => sys(async (tx) => {
  const uploadId = newId();
  await tx.insert(schema.statementUpload).values({ id: uploadId, firmId: firm, spId, fileName: 'x.pdf', storageKey: `k/${uploadId}`, sizeBytes: 1, status: 'COMPLETED' });
  await tx.insert(schema.statement).values({
    firmId: firm, spId, uploadId, fileName: 'x.pdf', accountNumber: '1', periodFrom: `${to.slice(0, 7)}-01`, periodTo: to, currency: 'BAM',
    openingBalance: '0.00', closingBalance: '0.00', totalIn: '0.00', totalOut: '0.00',
  });
});
const fees = async (spId: string) => (await owner.call('POST', `/sp/${spId}/obligations/query`, {})).body.items
  .filter((o: { kind: string }) => o.kind === 'SERVICE_FEE') as { id: string; period: string; status: string; paid_amount: string; version: number }[];
const list = async (c = owner, extra: Record<string, unknown> = {}) => (await c.call('POST', '/firm/fees/collection/query', { first: 100, month: C, ...extra })).body.items as Record<string, any>[];
const rowOf = async (spId: string) => (await list()).find((r) => r.id === spId)!;
const summary = async (month = C, c = owner) => c.call('POST', '/firm/fees/collection/summary', { month });

beforeAll(async () => {
  h = await startHarness();
  firm = await h.fixtures.firm('Biro Naplata');
  await h.fixtures.subscribe(firm);
  await h.fixtures.member(firm, 'owner@n.test', 'OWNER');
  const accId = await h.fixtures.member(firm, 'acc@n.test', 'ACCOUNTANT');
  for (const k of Object.keys({ paid: 1, arrears: 1, late: 1, unconfirmed: 1, noFee: 1, closed: 1, split: 1, waived: 1 }) as (keyof typeof sps)[]) {
    sps[k] = await h.fixtures.sp(firm, `SP ${k}`);
  }
  await sys(async (tx) => {
    for (const [k, id] of Object.entries(sps)) {
      await tx.update(schema.sp).set({ status: k === 'closed' ? 'CLOSED' : 'ACTIVE', monthlyFee: k === 'noFee' ? null : '50.00' }).where(eq(schema.sp.id, id));
    }
  });
  await charge(firm, sps.paid, S, '50.00');
  await charge(firm, sps.arrears, addMonths(S, -2), '50.00');
  await charge(firm, sps.arrears, addMonths(S, -1), '50.00');
  await charge(firm, sps.arrears, S, '50.00');
  await charge(firm, sps.late, S, '80.00');
  await statementThrough(sps.late, monthEnd(C));
  await charge(firm, sps.unconfirmed, S, '100.00');
  await charge(firm, sps.closed, addMonths(S, -1), '30.00');
  for (const p of [addMonths(S, -2), addMonths(S, -1), S]) await charge(firm, sps.split, p, '50.00');
  await charge(firm, sps.waived, S, '40.00', 'WAIVED');
  await h.fixtures.assign(firm, sps.late, accId);
  await h.fixtures.spUser(firm, sps.paid, 'sp@n.test');

  // Another firm's debt never shows.
  other = await h.fixtures.firm('Drugi biro');
  const foreign = await h.fixtures.sp(other, 'SP stranac');
  await sys((tx) => tx.update(schema.sp).set({ status: 'ACTIVE', monthlyFee: '999.00' }).where(eq(schema.sp.id, foreign)));
  await charge(other, foreign, S, '999.00');
  await h.fixtures.member(other, 'owner@other.test', 'OWNER');

  [owner, accountant, spUser, stranger] = [h.client(), h.client(), h.client(), h.client()];
  await owner.signIn('owner@n.test');
  await accountant.signIn('acc@n.test');
  await spUser.signIn('sp@n.test');
  await stranger.signIn('owner@other.test');
});
afterAll(async () => { await h?.stop(); });

describe('states of a charge (business 29.5, AC-29.3)', () => {
  it('names each entrepreneur\'s charge, and a missing statement is "not confirmed", not "late"', async () => {
    const rows = await list();
    const by = new Map(rows.map((r) => [r.id, r]));
    expect(by.get(sps.late)).toMatchObject({ state: 'LATE', charged: '80.00', owed: '80.00', standing: 'OWING', statements_through: monthEnd(C) });
    expect(by.get(sps.unconfirmed)).toMatchObject({ state: 'NOT_CONFIRMED', owed: '100.00' });
    expect(by.get(sps.noFee)).toMatchObject({ state: 'NO_FEE', standing: 'NO_FEE', fee_amount: null });
    expect(by.get(sps.waived)).toMatchObject({ state: 'WAIVED', charged: '0.00', owed: '0.00', standing: 'SETTLED' });
    expect(by.get(sps.closed)).toMatchObject({ state: 'NO_CHARGE', arrears: '30.00', arrears_months: 1, sp_status: 'CLOSED' });
    expect(rows.some((r) => r.sp_name === 'SP stranac')).toBe(false);
  });

  it('the tabs filter on standing', async () => {
    const noFee = await list(owner, { filter: { and: [{ standing: { in: ['NO_FEE'] } }] } });
    expect(noFee.map((r) => r.id)).toEqual([sps.noFee]);
  });
});

describe('"Evidentiraj uplatu" (AC-29.4, AC-29.5)', () => {
  it('previews the split oldest first, then records it', async () => {
    const body = { amount: '120.00', paid_on: PAID_ON, note: 'gotovina' };
    const preview = await owner.call('POST', `/sp/${sps.split}/fees/payments`, { ...body, preview: true });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.allocation.map((a: { period: string; amount: string; settles: boolean }) => [a.period, a.amount, a.settles])).toEqual([
      [addMonths(S, -2), '50.00', true], [addMonths(S, -1), '50.00', true], [S, '20.00', false],
    ]);
    expect(preview.body).toMatchObject({ owed_before: '150.00', owed_after: '30.00' });
    expect((await fees(sps.split)).every((o) => o.status === 'OPEN')).toBe(true);

    expect((await owner.call('POST', `/sp/${sps.split}/fees/payments`, body)).status).toBe(200);
    const after = new Map((await fees(sps.split)).map((o) => [o.period, o]));
    expect(after.get(addMonths(S, -2))).toMatchObject({ status: 'PAID', paid_amount: '50.00' });
    expect(after.get(S)).toMatchObject({ status: 'PAID_PARTLY', paid_amount: '20.00' });

    const ledger = (await owner.call('GET', `/sp/${sps.split}/fees/ledger`)).body;
    expect(ledger.totals).toMatchObject({ charged: '150.00', paid: '120.00', owed: '30.00' });
    expect(ledger.items[0]).toMatchObject({ period: S, state: 'PAID_PARTLY', balance: '30.00' });
    expect(ledger.items[0].payments).toMatchObject([{ amount: '20.00', paid_on: PAID_ON, source: 'MANUAL', note: 'gotovina' }]);
    expect(await rowOf(sps.split)).toMatchObject({ state: 'PAID_PARTLY', paid: '20.00', owed: '30.00', last_paid_on: PAID_ON, last_paid_source: 'MANUAL' });
  });

  it('refuses more than is owed', async () => {
    const res = await owner.call('POST', `/sp/${sps.split}/fees/payments`, { amount: '200.00', paid_on: PAID_ON });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('fees.err_exceeds_debt');
  });
});

describe('marking paid (AC-29.2)', () => {
  it('bulk marks this month\'s charge of each selected entrepreneur, skipping those with nothing open', async () => {
    const res = await owner.call('POST', '/firm/fees/collection/mark-paid', { month: C, sp_ids: [sps.paid, sps.noFee], paid_on: PAID_ON });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ paid: 1, skipped: 1 });
    expect(await rowOf(sps.paid)).toMatchObject({ state: 'PAID', standing: 'SETTLED', owed: '0.00' });
  });

  it('an entrepreneur paid for this month but not for two earlier months shows the arrears and the oldest debt', async () => {
    const cur = (await fees(sps.arrears)).find((o) => o.period === S)!;
    expect((await owner.call('POST', `/sp/${sps.arrears}/obligations/${cur.id}/pay`, { paid_on: PAID_ON, expected_version: cur.version })).status).toBe(200);
    expect(await rowOf(sps.arrears)).toMatchObject({ state: 'PAID', arrears: '100.00', arrears_months: 2, owed: '100.00', oldest_period: addMonths(S, -2), standing: 'OWING' });
  });

  it('undoing a manual payment removes it from the history', async () => {
    const fee = (await fees(sps.paid))[0]!;
    expect((await owner.call('POST', `/sp/${sps.paid}/obligations/${fee.id}/unpay`, { expected_version: fee.version })).status).toBe(200);
    expect(await rowOf(sps.paid)).toMatchObject({ state: 'NOT_CONFIRMED', owed: '50.00', last_paid_on: null });
    const again = (await fees(sps.paid))[0]!;
    expect((await owner.call('POST', `/sp/${sps.paid}/obligations/${again.id}/pay`, { paid_on: PAID_ON, expected_version: again.version })).status).toBe(200);
  });
});

describe('figures (AC-29.1, AC-29.6, AC-29.10)', () => {
  it('the strip adds up to the table, waived charges count nowhere, and the history equals the cache', async () => {
    const s = (await summary()).body;
    // Due in C: paid 50 + arrears 50 + late 80 + unconfirmed 100 + split 50 (the waived 40 is left out).
    expect(s).toMatchObject({ month: C, service_month: S, projected: false, expected: '330.00', expected_sps: 5, collected: '120.00', remaining: '210.00' });
    expect(s).toMatchObject({ arrears: '130.00', arrears_sps: 2, owed: '340.00', owed_sps: 5, not_confirmed_sps: 1, no_fee_sps: 1 });
    expect(s).toMatchObject({ cash_in: '220.00', cash_in_count: 5, due_date: due(C) });
    const aging = Object.values(s.aging as Record<string, string>).reduce((a, v) => a + Math.round(Number(v) * 100), 0);
    expect(aging).toBe(34000);
    const rows = await list();
    expect(rows.reduce((a, r) => a + Math.round(Number(r.owed) * 100), 0)).toBe(34000);
    expect(s.trend).toHaveLength(12);
    expect(s.trend[11]).toEqual({ month: C, expected: '330.00', collected: '120.00' });

    const drift = await sys((tx) => tx.execute(sql`SELECT o.id FROM obligation o WHERE o.kind = 'SERVICE_FEE'
      AND o.paid_amount <> (SELECT coalesce(sum(amount), 0) FROM obligation_payment p WHERE p.obligation_id = o.id)`)) as { rows: unknown[] };
    expect(drift.rows).toEqual([]);
  });

  it('a month with no charges yet is projected from the fee of every active entrepreneur (AC-29.8)', async () => {
    const s = (await summary(addMonths(currentMonth(), 1))).body;
    // Six active entrepreneurs at 50,00; the one without a fee and the closed one add nothing.
    expect(s).toMatchObject({ projected: true, expected: '300.00', expected_sps: 6 });
  });
});

describe('who sees it (AC-29.9)', () => {
  it('an accountant is refused until the firm allows it, then sees only assigned entrepreneurs', async () => {
    expect((await summary(C, accountant)).status).toBe(403);
    expect((await accountant.call('POST', '/firm/fees/collection/query', { first: 10, month: C })).status).toBe(403);
    const settings = (await owner.call('GET', '/firm/settings')).body;
    const put = await owner.call('PUT', '/firm/settings', {
      name: settings.name, fee_due_day: settings.fee_due_day, fee_charge_mode: settings.fee_charge_mode, fees_accountants_see_collection: true, expected_version: settings.version,
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.fees_accountants_see_collection).toBe(true);
    expect((await list(accountant)).map((r) => r.id)).toEqual([sps.late]);
    expect((await summary(C, accountant)).body).toMatchObject({ expected: '80.00', owed: '80.00' });
  });

  it('an entrepreneur never sees it, and another firm sees only its own', async () => {
    expect((await summary(C, spUser)).status).toBe(403);
    expect((await spUser.call('GET', `/sp/${sps.paid}/fees/ledger`)).status).toBe(403);
    expect((await summary(C, stranger)).body).toMatchObject({ expected: '999.00' });
  });
});
