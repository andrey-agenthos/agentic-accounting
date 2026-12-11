import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';

let h: Harness;
let firm: string, spId: string, cust: string;
let owner: ReturnType<Harness['client']>;
const call = (method: 'POST' | 'GET' | 'DELETE', url: string, body?: unknown) => owner.call(method, `/sp/${spId}${url}`, body);
const list = async (book: string, filter: unknown[] = [], extra: Record<string, unknown> = {}) =>
  (await call('POST', `/books/${book}/query`, { first: 100, filter: { and: filter }, ...extra })).body;
const expense = (date: string, amount: string, extra: Record<string, unknown> = {}) =>
  h.t.db.runCrossFirm('test fixture', async (tx) => {
    const [r] = await tx.insert(schema.expense).values({ firmId: firm, spId, date, title: 'Trošak', amount, currency: 'BAM', amountBam: amount, source: 'MANUAL', ...extra }).returning();
    return r!;
  });

beforeAll(async () => {
  h = await startHarness();
  firm = await h.fixtures.firm('Biro Knjige');
  spId = await h.fixtures.sp(firm, 'Veći SP');
  await h.fixtures.member(firm, 'owner@books.test', 'OWNER');
  owner = h.client();
  await owner.signIn('owner@books.test');
  await h.t.db.runCrossFirm('test fixture', (tx) => tx.update(schema.sp).set({ taxRegime: 'STANDARD', smallEntrepreneur: false }).where(eq(schema.sp.id, spId)));
  cust = (await call('POST', '/customers', { name: 'Kupac d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000001', address: 'Ulica 1', city: 'Banja Luka' })).body.id;
});
afterAll(async () => { await h?.stop(); });

describe('Knjiga rashoda (business 26.6)', () => {
  it('numbers expenses per year on insert, never reusing a number, and puts each in its column', async () => {
    const a = await expense('2026-03-01', '100.00');
    const b = await expense('2026-03-02', '50.00', { class: 'BANK_FEE' });
    const c = await expense('2027-01-05', '10.00');
    expect([a.bookNumber, b.bookNumber, c.bookNumber]).toEqual([1, 2, 1]);
    await h.t.db.runCrossFirm('test fixture', (tx) => tx.delete(schema.expense).where(eq(schema.expense.id, b.id)));
    const d = await expense('2026-04-01', '200.00', { deductibleShare: '0.5', vatAmount: '29.06' });
    expect(d.bookNumber).toBe(3);
    // Income tax is not in the book.
    await expense('2026-04-02', '80.00', { class: 'INCOME_TAX_PAYMENT' });
    const rows = (await list('kr', [{ year: { eq: 2026 } }])).items as Record<string, string>[];
    expect(rows.map((r) => r['book_number'])).toEqual([1, 3]);
    expect(rows[1]).toMatchObject({ column: 'OTHER', other: '170.94', vat: '29.06', recognized: '85.47', unrecognized: '85.47' });
    const fee = await expense('2026-05-01', '7.00', { class: 'BANK_FEE' });
    const feeRow = (await list('kr', [{ year: { eq: 2026 } }])).items.find((r: { expense_id: string }) => r.expense_id === fee.id);
    expect(feeRow).toMatchObject({ column: 'FINANCIAL', financial: '7.00' });
    const sum = (await call('POST', '/books/kr/summary', { year: 2026 })).body;
    expect(sum.months.find((m: { month: number }) => m.month === 4)).toMatchObject({ other: '170.94', vat: '29.06' });
  });
});

describe('Knjiga potraživanja i obaveza (business 26.7)', () => {
  it('lists invoices and their payments with the open amount after each row, and supplier invoices paid by expenses', async () => {
    const inv = (await call('POST', '/invoices', { customer_id: cust, issued_at: '2026-02-01', due_at: '2026-02-15', issue: true, income_column: 'services', lines: [{ description: 'Usluga', quantity: '1', unit_price: '1000.00' }] })).body;
    const pay = await call('POST', `/invoices/${inv.id}/payments`, { paid_on: '2026-02-20', amount: '400.00', expected_version: inv.version });
    expect(pay.body).toMatchObject({ id: inv.id });
    const rec = (await list('kpo', [{ part: { eq: 'RECEIVABLE' } }, { year: { eq: 2026 } }])).items as Record<string, string>[];
    expect(rec.map((r) => [r['kind'], r['amount'], r['paid'], r['open_after'], r['open_total']])).toEqual([
      ['DOCUMENT', '1000.00', '0.00', '1000.00', '1000.00'],
      ['PAYMENT', '0.00', '400.00', '600.00', '600.00'],
    ]);
    const si = (await call('POST', '/supplier-invoices', { supplier_name: 'Dobavljač', number: 'D-1', invoice_date: '2026-03-01', received_date: '2026-03-02', net_amount: '300', vat_amount: '0', vat_deductible: false })).body;
    await expense('2026-03-10', '300.00', { supplierInvoiceId: si.id });
    const pay2 = (await list('kpo', [{ part: { eq: 'PAYABLE' } }])).items as Record<string, string>[];
    expect(pay2.map((r) => [r['kind'], r['open_after']])).toEqual([['DOCUMENT', '300.00'], ['PAYMENT', '0.00']]);
    expect(Number(pay2[1]!['book_number'])).toBeGreaterThan(0);
    const s = (await call('POST', '/books/kpo/summary', { year: 2027 })).body;
    expect(s.receivables).toMatchObject({ brought: '600.00', carried: '600.00' });
  });
});

describe('Knjiga stalnih sredstava (business 26.8)', () => {
  it('records an asset, depreciates it pro rata into the KR, and books the disposal gain', async () => {
    const a = await call('POST', '/books/kss/assets', { name: 'Kombi', acquired_on: '2026-06-15', value: '12000,00', useful_life_years: 5 });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ rate: '20.00', written_down: '12000.00' });
    const d = (await call('POST', '/books/kss/depreciate', { year: 2026 })).body;
    // July-December: 12,000 × 20 % × 6 / 12.
    expect(d).toMatchObject({ rows: 1, total: '1200.00' });
    const again = (await call('POST', '/books/kss/depreciate', { year: 2026 })).body;
    expect(again.total).toBe('1200.00');
    const entries = (await list('kss', [{ year: { eq: 2026 } }])).items as Record<string, unknown>[];
    expect(entries.map((e) => e['kind'])).toEqual(['ACQUISITION', 'DEPRECIATION']);
    const dep = entries[1]!;
    expect(dep).toMatchObject({ depreciation: '1200.00', accumulated: '1200.00', written_down: '10800.00' });
    const kr = (await list('kr', [{ kind: { eq: 'DEPRECIATION' } }])).items as Record<string, unknown>[];
    expect(kr).toHaveLength(1);
    expect(kr[0]).toMatchObject({ depreciation: '1200.00', book_number: dep['kr_number'] });
    const del = await call('DELETE', `/books/kss/assets/${a.body.id}`);
    expect(del.status).toBe(409);
    const cur = (await call('GET', `/books/kss/assets/${a.body.id}`)).body;
    const disp = await call('POST', `/books/kss/assets/${a.body.id}/dispose`, { disposed_on: '2027-03-31', sale_value: '10000', expected_version: cur.version });
    expect(disp.body).toMatchObject({ status: 'DISPOSED' });
    const e27 = (await list('kss', [{ year: { eq: 2027 } }])).items as Record<string, unknown>[];
    // January-March 2027: 600; written down 10,200; gain 10,000 − 10,200 = −200.
    expect(e27.map((e) => [e['kind'], e['depreciation'], e['gain']])).toEqual([['DEPRECIATION', '600.00', null], ['DISPOSAL', '0.00', '-200.00']]);
  });
});
