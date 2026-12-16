import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';

let h: Harness;
let firm: string, spId: string, cust: string;
let owner: ReturnType<Harness['client']>;
const call = (method: 'POST' | 'GET' | 'DELETE' | 'PUT', url: string, body?: unknown) => owner.call(method, `/sp/${spId}${url}`, body);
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

describe('Expense book fields, storno and asset from an expense (business 26.6, 26.8)', () => {
  it('keeps the book number of a cancelled manual expense, struck through with no amounts, out of the expense list', async () => {
    const made = (await call('POST', '/expenses', { title: 'Papir', date: '2026-09-03', amount: '40.00', currency: 'BAM' })).body;
    const before = (await call('GET', `/expenses/${made.id}`)).body;
    expect(before).toMatchObject({ status: 'ACTIVE', effective_book_column: 'OTHER', effective_deductible_share: '1.0000' });
    expect(before.book_number).toBeGreaterThan(0);
    const del = await call('DELETE', `/expenses/${made.id}`);
    expect(del.body).toEqual({ ok: true, storno: true });
    const after = (await call('GET', `/expenses/${made.id}`)).body;
    expect(after).toMatchObject({ status: 'STORNO', book_number: before.book_number });
    const kr = (await list('kr', [{ year: { eq: 2026 } }])).items.find((r: { expense_id: string }) => r.expense_id === made.id);
    expect(kr).toMatchObject({ storno: true, other: '0.00', recognized: '0.00', book_number: before.book_number });
    const rows = (await call('POST', '/expenses/query', { first: 200 })).body.items as { id: string }[];
    expect(rows.find((r) => r.id === made.id)).toBeUndefined();
    // A cancelled expense is final.
    expect((await call('DELETE', `/expenses/${made.id}`)).status).toBe(409);
  });

  it('saves the book column, share, input PDV and supplier invoice of an expense, and the category default share', async () => {
    const cat = (await owner.call('POST', '/firm/expense-categories', { name_ba: 'Gorivo', name_en: 'Fuel', book_column: 'MATERIAL', deductible_share: '0.5' })).body;
    expect(cat).toMatchObject({ book_column: 'MATERIAL', deductible_share: '0.5000' });
    const e = (await call('POST', '/expenses', { title: 'Gorivo', date: '2026-10-01', amount: '117.00', currency: 'BAM', category_id: cat.id })).body;
    expect(e).toMatchObject({ effective_book_column: 'MATERIAL', effective_deductible_share: '0.5000' });
    const si = (await call('POST', '/supplier-invoices', { supplier_name: 'Pumpa', number: 'P-9', invoice_date: '2026-10-01', received_date: '2026-10-01', net_amount: '100', vat_amount: '17', vat_deductible: true })).body;
    const tooMuch = await call('PUT', `/expenses/${e.id}`, { expected_version: e.version, title: e.title, category_id: cat.id, vat_amount: '200.00' });
    expect(tooMuch.status).toBe(400);
    const saved = (await call('PUT', `/expenses/${e.id}`, {
      expected_version: e.version, title: e.title, category_id: cat.id, book_column: 'GOODS', deductible_share: '1', vat_amount: '17.00', supplier_invoice_id: si.id,
    })).body;
    expect(saved).toMatchObject({ book_column: 'GOODS', effective_book_column: 'GOODS', effective_deductible_share: '1.0000', vat_amount: '17.00', supplier_invoice_id: si.id, supplier_invoice_label: 'Pumpa · P-9' });
    const kr = (await list('kr', [{ year: { eq: 2026 } }])).items.find((r: { expense_id: string }) => r.expense_id === e.id);
    expect(kr).toMatchObject({ column: 'GOODS', goods: '100.00', vat: '17.00', recognized: '100.00' });
  });

  it('records a purchase as a fixed asset: the expense leaves the KR and links to the asset', async () => {
    const e = (await call('POST', '/expenses', { title: 'Laptop', date: '2026-11-05', amount: '2400.00', currency: 'BAM' })).body;
    const a = await call('POST', '/books/kss/assets', { name: 'Laptop', acquired_on: '2026-11-05', value: '2400', useful_life_years: 4, expense_id: e.id });
    expect(a.status).toBe(200);
    expect((await call('GET', `/expenses/${e.id}`)).body.fixed_asset_id).toBe(a.body.id);
    const kr = (await list('kr', [{ year: { eq: 2026 } }])).items.find((r: { expense_id: string }) => r.expense_id === e.id);
    expect(kr).toBeUndefined();
    // One asset per purchase.
    expect((await call('POST', '/books/kss/assets', { name: 'Laptop 2', acquired_on: '2026-11-05', value: '2400', useful_life_years: 4, expense_id: e.id })).status).toBe(409);
  });
});

describe('book PDFs in the official layouts (business 26.2-26.8)', () => {
  it('renders each book of the year as a PDF', async () => {
    for (const [book, file] of [['KPR', 'Knjiga_prihoda_2026.pdf'], ['KR', 'Knjiga_rashoda_2026.pdf'], ['KPO', 'Knjiga_potrazivanja_i_obaveza_2026.pdf'], ['KSS', 'Knjiga_osnovnih_sredstava_2026.pdf']] as const) {
      const r = await call('POST', '/books/pdf', { book, year: 2026 });
      expect(r.status, book).toBe(200);
      expect(r.body.filename).toBe(file);
      expect(Buffer.from(r.body.data_base64, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    }    const cyr = await call('POST', '/books/pdf', { book: 'KPO', year: 2026, script: 'CYRILLIC' });
    expect(cyr.body.filename).toBe('Knjiga_potrazivanja_i_obaveza_2026_cir.pdf');
    if (process.env['BOOK_PDF_OUT']) (await import('node:fs')).writeFileSync(process.env['BOOK_PDF_OUT'], Buffer.from(cyr.body.data_base64, 'base64'));
  });
});

describe('KPO opening state and write-offs (business 26.7, 12.2.5)', () => {
  it('carries opening items into Doneseno stanje, closes them on their settled date, and prints a written-off remainder', async () => {
    const before = (await call('POST', '/books/kpo/summary', { year: 2028 })).body.receivables.brought as string;
    const created = await call('POST', '/books/kpo/opening', { part: 'RECEIVABLE', party: 'Stari kupac', document_number: 'F-99/2027', document_date: '2027-11-05', amount: '250,00' });
    expect(created.status).toBe(200);
    expect((await call('POST', '/books/kpo/opening', { part: 'RECEIVABLE', party: 'X', document_number: 'Y', document_date: '2027-11-05', amount: '1', settled_on: '2027-10-01' })).status).toBe(400);
    expect((await call('POST', '/books/kpo/summary', { year: 2028 })).body.receivables.brought).toBe((Number(before) + 250).toFixed(2));
    const settled = await call('PUT', `/books/kpo/opening/${created.body.id}`, { part: 'RECEIVABLE', party: 'Stari kupac', document_number: 'F-99/2027', document_date: '2027-11-05', amount: '250', settled_on: '2028-02-01', expected_version: 1 });
    expect(settled.body).toMatchObject({ settled_on: '2028-02-01', version: 2 });
    const opening = (await list('kpo', [{ part: { eq: 'RECEIVABLE' } }, { year: { eq: 2028 } }])).items as Record<string, string>[];
    expect(opening.map((r) => [r['kind'], r['paid'], r['party']])).toEqual([['PAYMENT', '250.00', 'Stari kupac']]);
    expect((await call('GET', '/books/kpo/opening')).body.items).toHaveLength(1);

    const inv = (await call('POST', '/invoices', { customer_id: cust, issued_at: '2028-03-01', due_at: '2028-03-15', issue: true, income_column: 'services', lines: [{ description: 'Usluga', quantity: '1', unit_price: '1000.00' }] })).body;
    await call('POST', `/invoices/${inv.id}/payments`, { paid_on: '2028-03-05', amount: '990.00', expected_version: inv.version });
    await h.t.db.runCrossFirm('test fixture', (tx) => tx.update(schema.invoice).set({ writtenOffAmount: '10.00', paidAt: '2028-03-05' }).where(eq(schema.invoice.id, inv.id)));
    const rows = (await list('kpo', [{ part: { eq: 'RECEIVABLE' } }, { year: { eq: 2028 } }, { kind: { in: ['DOCUMENT', 'PAYMENT', 'WRITE_OFF'] } }])).items as Record<string, string | null>[];
    const mine = rows.filter((r) => r['invoice_id'] === inv.id);
    expect(mine.map((r) => [r['kind'], r['net'], r['vat'], r['paid'], r['open_after']])).toEqual([
      ['DOCUMENT', '1000.00', '0.00', '0.00', '1000.00'],
      ['PAYMENT', null, null, '990.00', '10.00'],
      ['WRITE_OFF', null, null, '10.00', '0.00'],
    ]);
    expect((await call('DELETE', `/books/kpo/opening/${created.body.id}`)).body).toEqual({ ok: true });
  });
});

describe('Editing a fixed asset (business 26.8)', () => {
  it('edits the description at any time, and the amounts of an active asset by recalculating its depreciation', async () => {
    const created = (await call('POST', '/books/kss/assets', { name: 'Strug', acquired_on: '2029-03-10', value: '6000', useful_life_years: 5 })).body;
    // April-December: 6,000 × 20 % × 9 / 12.
    await call('POST', '/books/kss/depreciate', { year: 2029 });
    expect((await call('GET', `/books/kss/assets/${created.id}`)).body).toMatchObject({ accumulated: '900.00' });
    const fields = { name: 'Strug', acquired_on: '2029-03-10', value: '6000', useful_life_years: 5 };

    const renamed = await call('PUT', `/books/kss/assets/${created.id}`, { ...fields, name: 'Strug TOS', inventory_number: 'OS-9', document_number: 'R-1', expected_version: created.version });
    expect(renamed.body).toMatchObject({ name: 'Strug TOS', inventory_number: 'OS-9', document_number: 'R-1', version: created.version + 1, accumulated: '900.00' });
    expect((await call('PUT', `/books/kss/assets/${created.id}`, { ...fields, expected_version: created.version })).status).toBe(409);

    const dearer = (await call('PUT', `/books/kss/assets/${created.id}`, { ...fields, name: 'Strug TOS', value: '12000,00', acquired_on: '2029-06-15', expected_version: renamed.body.version })).body;
    // July-December: 12,000 × 20 % × 6 / 12.
    expect(dearer).toMatchObject({ value: '12000.00', acquired_on: '2029-06-15', accumulated: '1200.00', written_down: '10800.00' });
    const entries = (await list('kss', [{ year: { eq: 2029 } }, { asset_id: { eq: created.id } }])).items as Record<string, unknown>[];
    expect(entries.map((e) => [e['kind'], e['entry_date'], e['acquisition_value'], e['depreciation'], e['name']])).toEqual([
      ['ACQUISITION', '2029-06-15', '12000.00', '0.00', 'Strug TOS'],
      ['DEPRECIATION', '2029-12-31', '0.00', '1200.00', 'Strug TOS'],
    ]);
    const kr = (await list('kr', [{ kind: { eq: 'DEPRECIATION' } }, { year: { eq: 2029 } }])).items as Record<string, unknown>[];
    expect(kr.filter((r) => r['asset_id'] === created.id).map((r) => [r['depreciation'], r['book_number']])).toEqual([['1200.00', entries[1]!['kr_number']]]);

    // A disposed asset keeps its amounts and dates; its description can still change.
    const sold = (await call('POST', `/books/kss/assets/${created.id}/dispose`, { disposed_on: '2029-12-31', sale_value: '9000', expected_version: dearer.version })).body;
    const sale = { ...fields, name: 'Strug TOS', value: '12000', acquired_on: '2029-06-15', expected_version: sold.version };
    expect((await call('PUT', `/books/kss/assets/${created.id}`, { ...sale, value: '11000' })).status).toBe(409);
    expect((await call('PUT', `/books/kss/assets/${created.id}`, { ...sale, note: 'Prodat' })).body).toMatchObject({ note: 'Prodat', value: '12000.00', status: 'DISPOSED' });
  });
});

describe('Undoing a disposal (business 26.8)', () => {
  it('makes the asset active again, drops the disposal row and the depreciation of a year nobody ran, and lets it be disposed again', async () => {
    const created = (await call('POST', '/books/kss/assets', { name: 'Viljuškar', acquired_on: '2031-06-15', value: '12000', useful_life_years: 5 })).body;
    await call('POST', '/books/kss/depreciate', { year: 2031 });
    const ran = (await call('GET', `/books/kss/assets/${created.id}`)).body;
    expect(ran).toMatchObject({ accumulated: '1200.00' });
    expect((await call('POST', `/books/kss/assets/${created.id}/undispose`, { expected_version: ran.version })).status).toBe(409);

    const sold = (await call('POST', `/books/kss/assets/${created.id}/dispose`, { disposed_on: '2032-03-31', sale_value: '5000', expected_version: ran.version })).body;
    expect(sold).toMatchObject({ status: 'DISPOSED', accumulated: '1800.00' });
    expect((await call('POST', `/books/kss/assets/${created.id}/undispose`, { expected_version: ran.version })).status).toBe(409);

    const back = (await call('POST', `/books/kss/assets/${created.id}/undispose`, { expected_version: sold.version })).body;
    expect(back).toMatchObject({ status: 'ACTIVE', disposed_on: null, sale_value: null, accumulated: '1200.00', version: sold.version + 1 });
    const rows = (await list('kss', [{ asset_id: { eq: created.id } }])).items as Record<string, unknown>[];
    expect(rows.map((e) => [e['kind'], e['year']])).toEqual([['ACQUISITION', 2031], ['DEPRECIATION', 2031]]);

    const again = (await call('POST', `/books/kss/assets/${created.id}/dispose`, { disposed_on: '2032-06-30', sale_value: '9000', expected_version: back.version })).body;
    // January-June 2032: 1,200; written down 9,600; gain 9,000 − 9,600 = −600.
    const y32 = (await list('kss', [{ year: { eq: 2032 } }, { asset_id: { eq: created.id } }])).items as Record<string, unknown>[];
    expect(again).toMatchObject({ status: 'DISPOSED', disposed_on: '2032-06-30' });
    expect(y32.map((e) => [e['kind'], e['depreciation'], e['gain']])).toEqual([['DEPRECIATION', '1200.00', null], ['DISPOSAL', '0.00', '-600.00']]);
  });
});
