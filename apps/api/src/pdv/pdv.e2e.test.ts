import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { rsConfigStore } from '../taxes/config/rs-config';

let h: Harness;
let firmA: string, spPdv: string, spSmall: string, cust: string;
let owner: ReturnType<Harness['client']>;

const issue = async (spId: string, issuedAt: string, unitPrice: string) =>
  (await owner.call('POST', `/sp/${spId}/invoices`, {
    customer_id: cust, issued_at: issuedAt, due_at: issuedAt, issue: true, income_column: 'services', lines: [{ description: 'Usluga', quantity: '1', unit_price: unitPrice }],
  })).body;
const supplier = (spId: string, receivedDate: string, vat: string, extra: Record<string, unknown> = {}) =>
  owner.call('POST', `/sp/${spId}/supplier-invoices`, {
    supplier_name: 'Dobavljač d.o.o.', number: `UF-${receivedDate}`, invoice_date: receivedDate, received_date: receivedDate,
    net_amount: (Number(vat) / 0.17).toFixed(2), vat_amount: vat, vat_deductible: true, ...extra,
  });
const year = async (spId: string, y = 2026) => (await owner.call('POST', `/sp/${spId}/pdv/year`, { year: y })).body;
const month = async (spId: string, period: string) => (await year(spId, Number(period.slice(0, 4)))).months.find((m: { period: string }) => m.period === period);

beforeAll(async () => {
  h = await startHarness();
  firmA = await h.fixtures.firm('Biro PDV');
  spPdv = await h.fixtures.sp(firmA, 'SP u PDV-u');
  spSmall = await h.fixtures.sp(firmA, 'Mali SP');
  await h.fixtures.member(firmA, 'owner@pdv.test', 'OWNER');
  owner = h.client();
  await owner.signIn('owner@pdv.test');
  await h.t.db.runCrossFirm('test fixture', async (tx) => {
    await tx.update(schema.sp).set({ taxRegime: 'STANDARD', smallEntrepreneur: false, pdvStatus: 'IN_PDV', pdvNumber: '400000000011', contactEmail: 'pdv@x.test' }).where(eq(schema.sp.id, spPdv));
    await tx.insert(schema.spRegimePeriod).values({ firmId: firmA, spId: spPdv, taxRegime: 'STANDARD', pdvStatus: 'NOT_IN_PDV', validFrom: '2026-01-01', validTo: '2026-09-30' });
    await tx.insert(schema.spRegimePeriod).values({ firmId: firmA, spId: spPdv, taxRegime: 'STANDARD', pdvStatus: 'IN_PDV', pdvNumber: '400000000011', validFrom: '2026-10-01' });
    await tx.insert(schema.spRegimePeriod).values({ firmId: firmA, spId: spSmall, taxRegime: 'SMALL_LUMP_SUM', validFrom: '2026-01-01' });
  });
  for (const spId of [spPdv, spSmall]) {
    const c = await owner.call('POST', `/sp/${spId}/customers`, { name: 'Acme d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000001', address: 'Ulica 1', city: 'Banja Luka' });
    if (spId === spPdv) cust = c.body.id;
  }
});
afterAll(async () => { await h?.stop(); });

describe('invoices of an SP in PDV (business 26.5.2)', () => {
  it('adds 17 % PDV per line from the day the SP is in PDV; before that, none', async () => {
    const before = await issue(spPdv, '2026-09-15', '100.00');
    expect(before.amount).toBe('100.00');
    const inv = await issue(spPdv, '2026-10-05', '10000.00');
    expect(inv.amount).toBe('11700.00');
    const pdf = await owner.call('GET', `/sp/${spPdv}/invoices/${inv.id}/pdf`);
    expect(pdf.status).toBe(200);
  });
});

describe('the PDV month (business 26.5.5, worked example)', () => {
  it('October 1,700 − 340 = 1,360; November a credit of 340; December 1,020 − 340 = 680', async () => {
    expect((await supplier(spPdv, '2026-10-20', '340.00')).status).toBe(201);
    await issue(spPdv, '2026-11-10', '1000.00');
    await supplier(spPdv, '2026-11-12', '510.00');
    // Not deductible: counted, but not in the input PDV.
    await supplier(spPdv, '2026-11-13', '99.00', { vat_deductible: false, number: 'AUTO-1' });
    await issue(spPdv, '2026-12-01', '6000.00');
    const y = await year(spPdv);
    const pick = (p: string) => y.months.find((m: { period: string }) => m.period === p);
    expect(pick('2026-09')).toMatchObject({ in_pdv: false, output: '0.00', due: '0.00' });
    expect(pick('2026-10')).toMatchObject({ in_pdv: true, output: '1700.00', input: '340.00', due: '1360.00', credit_out: '0.00', invoices: 1, supplier_invoices: 1 });
    expect(pick('2026-11')).toMatchObject({ output: '170.00', input: '510.00', due: '0.00', credit_out: '340.00', supplier_invoices: 2 });
    expect(pick('2026-12')).toMatchObject({ output: '1020.00', credit_in: '340.00', due: '680.00' });
  });

  it('a correction with a reason changes the month and the chain; zero removes it', async () => {
    const bad = await owner.call('PUT', `/sp/${spPdv}/pdv/adjustment`, { period: '2026-12', amount: '-100', reason: '' });
    expect(bad.status).toBe(400);
    const ok = await owner.call('PUT', `/sp/${spPdv}/pdv/adjustment`, { period: '2026-12', amount: '-100,00', reason: 'Ispravka' });
    expect(ok.status).toBe(200);
    expect(await month(spPdv, '2026-12')).toMatchObject({ adjustment: '-100.00', adjustment_reason: 'Ispravka', due: '580.00' });
    await owner.call('PUT', `/sp/${spPdv}/pdv/adjustment`, { period: '2026-12', amount: '0', reason: '' });
    expect((await month(spPdv, '2026-12')).due).toBe('680.00');
  });

  it('a credit note reverses its invoice\'s PDV', async () => {
    const inv = await issue(spPdv, '2026-12-02', '500.00');
    const cn = await owner.call('POST', `/sp/${spPdv}/invoices/${inv.id}/credit-notes`, { issued_at: '2026-12-03', expected_version: inv.version });
    expect(cn.status).toBe(200);
    expect((await month(spPdv, '2026-12')).due).toBe('680.00');
  });

  it('an SP not in PDV has no PDV', async () => {
    expect((await year(spSmall)).months.every((m: { in_pdv: boolean; due: string }) => !m.in_pdv && m.due === '0.00')).toBe(true);
  });
});

describe('PDV in the monthly obligations (business 26.5.6)', () => {
  it('creates a VAT obligation due on the 10th and shows it unpaid before the total', async () => {
    const gen = await owner.call('POST', '/firm/obligations/generate', { month: '2026-10' });
    expect(gen.status).toBe(200);
    const obl = (await owner.call('POST', `/sp/${spPdv}/obligations/query`, { month: '2026-10' })).body.items as { kind: string; amount: string; due_date: string }[];
    expect(obl.find((o) => o.kind === 'VAT')).toMatchObject({ amount: '1360.00', due_date: '2026-11-10' });
    const row = (await owner.call('POST', '/firm/overview/query', { first: 100, month: '2026-10' })).body.items.find((r: { id: string }) => r.id === spPdv);
    expect(row).toMatchObject({ vat: '1360.00', vat_unpaid: '1360.00', pdv_status: 'IN_PDV' });
    expect(Number(row.total_due)).toBeGreaterThanOrEqual(1360);
    // The month is over and PDV is owed: the PDV return is asked for until it is marked filed.
    expect(row.issues.map((i: { code: string }) => i.code)).toContain('vat_unfiled');
    await owner.call('POST', '/firm/overview/filing', { month: '2026-10', sp_ids: [spPdv], kind: 'VAT', filed: true });
    const after = (await owner.call('POST', '/firm/overview/query', { first: 100, month: '2026-10' })).body.items.find((r: { id: string }) => r.id === spPdv);
    expect(after.vat_filed).toBe(true);
    expect(after.issues.map((i: { code: string }) => i.code)).not.toContain('vat_unfiled');
  });
});

describe('PDV slip and payment block (business 26.5.1)', () => {
  it('lists the missing UIO account while it is not configured, then adds the slip and the payment block', async () => {
    await owner.call('POST', '/firm/obligations/generate', { month: '2026-10' });
    const before = (await owner.call('POST', `/sp/${spPdv}/email-run/preview`, { month: '2026-10' })).body;
    expect(before.attachments_missing).toEqual(expect.arrayContaining(['pdv_account', 'pdv_revenue_code']));
    expect(before.text).not.toContain('Poziv na broj');
    // Stand-in values for the accountant's confirmed ones (Q-BK-09), only for this test.
    const original = rsConfigStore.find.bind(rsConfigStore);
    const fake: Record<string, string> = { 'bih.pdv.slip.account': '5620990000000000', 'bih.pdv.slip.revenue_code': '717111' };
    rsConfigStore.find = (key, date) => (key in fake ? { key, value: fake[key], valid_from: '2020-01-01' } : original(key, date));
    try {
      const after = (await owner.call('POST', `/sp/${spPdv}/email-run/preview`, { month: '2026-10' })).body;
      expect(after.attachments_missing).not.toContain('pdv_account');
      expect(after.text).toContain('562-099-00000000-00');
      expect(after.text).toContain('717111');
      expect(after.text).toContain('400000000011');
      expect(after.text).toContain('PDV za oktobar 2026');
      const slips = after.attachments.find((a: { filename: string }) => a.filename.startsWith('Uplatnice_'));
      expect(slips).toBeTruthy();
    } finally {
      rsConfigStore.find = original;
    }
  });
});

describe('PDV per line: standard rate or 0 % with an exemption reason (business 26.5.2)', () => {
  const body = (lines: unknown[]) => ({ customer_id: cust, issued_at: '2027-03-05', due_at: '2027-03-20', issue: true, income_column: 'services', lines });
  it('totals each line at its own rate, prints the reason, and credits the rest per rate', async () => {
    expect((await owner.call('POST', `/sp/${spPdv}/invoices/vat-options`, { issued_at: '2026-09-15' })).body).toEqual({ rate: null, exempt_reasons: [] });
    const opts = (await owner.call('POST', `/sp/${spPdv}/invoices/vat-options`, { issued_at: '2027-03-05' })).body;
    expect(Number(opts.rate)).toBe(17);
    expect(opts.exempt_reasons.map((r: { code: string }) => r.code)).toContain('EXPORT');
    const bad = await owner.call('POST', `/sp/${spPdv}/invoices`, body([{ description: 'A', quantity: '1', unit_price: '10.00', vat_rate: '5' }]));
    expect(bad.status).toBe(400);
    const noReason = await owner.call('POST', `/sp/${spPdv}/invoices`, body([{ description: 'A', quantity: '1', unit_price: '10.00', vat_rate: '0' }]));
    expect(noReason.status).toBe(400);
    const inv = (await owner.call('POST', `/sp/${spPdv}/invoices`, body([
      { description: 'Usluga', quantity: '1', unit_price: '1000.00' },
      { description: 'Izvoz', quantity: '2', unit_price: '100.00', vat_rate: '0', vat_exempt_reason: 'EXPORT' },
    ]))).body;
    expect(inv.amount).toBe('1370.00');
    expect(inv.lines.map((l: { vat_rate: string; vat_exempt_reason: string | null }) => [l.vat_rate, l.vat_exempt_reason])).toEqual([['17.00', null], ['0.00', 'EXPORT']]);
    expect((await owner.call('GET', `/sp/${spPdv}/invoices/${inv.id}/pdf`)).status).toBe(200);
    const dup = (await owner.call('POST', `/sp/${spPdv}/invoices/${inv.id}/duplicate`)).body;
    expect(dup.lines.map((l: { vat_rate: string }) => l.vat_rate)).toEqual(['17.00', '0.00']);
    // A partial credit note of the exempt line, then the rest split per rate to the cent.
    const cn1 = await owner.call('POST', `/sp/${spPdv}/invoices/${inv.id}/credit-notes`, { issued_at: '2027-03-06', expected_version: inv.version, lines: [{ description: 'Izvoz', quantity: '1', unit_price: '100.00', vat_rate: '0', vat_exempt_reason: 'EXPORT' }] });
    expect(cn1.body.amount).toBe('100.00');
    const cur = (await owner.call('GET', `/sp/${spPdv}/invoices/${inv.id}`)).body;
    const cn2 = await owner.call('POST', `/sp/${spPdv}/invoices/${inv.id}/credit-notes`, { issued_at: '2027-03-07', expected_version: cur.version });
    expect(cn2.status).toBe(200);
    expect(cn2.body.amount).toBe('1270.00');
    expect(cn2.body.lines.map((l: { vat_rate: string }) => l.vat_rate)).toEqual(['17.00', '0.00']);
  });
});
