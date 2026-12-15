import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, newId, schema } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { TaxClock } from './config/clock';

let h: Harness;
let clock: TaxClock;
let firmA: string, firmB: string, sp1: string, sp2: string, spBare: string, spB: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;

const setToday = (d: string) => { clock.today = () => d; };
const sync = (c: typeof owner, spId: string, year = 2026) => c.call('POST', `/sp/${spId}/taxes/sync`, { year });
const list = (c: typeof owner, spId: string, body: Record<string, unknown> = {}) => c.call('POST', `/sp/${spId}/taxes/query`, { first: 100, sort: [{ field: 'period_month', direction: 'asc' }], ...body });
type R = { id: string; version: number; [k: string]: any };
const rows = async (spId: string, kind: string, year = 2026) =>
  (await list(owner, spId, { filter: { and: [{ kind: { eq: kind } }, { period_year: { eq: year } }] } })).body.items as R[];
const month = async (spId: string, kind: string, m: number, year = 2026) => (await rows(spId, kind, year)).find((r) => r.period_month === m)!;
const income = (spId: string, date: string, amount: string) => owner.call('POST', `/sp/${spId}/income-book`, { posted_at: date, description: 'Prihod', column: 'services', amount });
const pay = (spId: string, r: { id: string; version: number }, body: Record<string, unknown> = {}) => owner.call('POST', `/sp/${spId}/taxes/${r.id}/payments`, { paid_on: '2026-11-18', expected_version: r.version, ...body });
const download = (spId: string, obligationId: string, format: 'PDF' | 'XML', returnType = 'O') => owner.call('POST', `/sp/${spId}/forms/download`, { obligation_id: obligationId, format, return_type: returnType });
const updateSp = (id: string, values: Partial<typeof schema.sp.$inferInsert>) => h.t.db.runCrossFirm('test fixture', (tx) => tx.update(schema.sp).set(values).where(eq(schema.sp.id, id)));
const event = (firmId: string, spId: string, kind: string, effectiveOn: string, activityType?: string) =>
  h.t.db.runCrossFirm('test fixture', (tx) => tx.insert(schema.spLifecycleEvent).values({ firmId, spId, kind, effectiveOn, activityType: activityType ?? null }));
const complete = { registrationDate: '2020-01-01', activityType: 'PRIMARY', jib: '4400000000001', jmbg: '0101990710008', address: 'Ulica 1', city: 'Banja Luka', municipality: '014 Banja Luka', contactEmail: 'sp@example.test', phone: '051123456' };

beforeAll(async () => {
  h = await startHarness();
  clock = h.app.get(TaxClock, { strict: false });
  firmA = await h.fixtures.firm('Biro A');
  firmB = await h.fixtures.firm('Biro B');
  [sp1, sp2, spBare] = [await h.fixtures.sp(firmA, 'SP 1'), await h.fixtures.sp(firmA, 'SP 2'), await h.fixtures.sp(firmA, 'SP bare')];
  spB = await h.fixtures.sp(firmB, 'SP B');
  await updateSp(sp1, complete);
  await updateSp(sp2, { ...complete, jib: '4400000000002' });
  await h.fixtures.member(firmA, 'owner@a.test', 'OWNER');
  const acc = await h.fixtures.member(firmA, 'acc@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firmA, sp1, acc);
  await h.fixtures.member(firmB, 'other@b.test', 'OWNER');
  await h.fixtures.spUser(firmA, sp1, 'sp@a.test');
  [owner, accountant, spUser, other] = [h.client(), h.client(), h.client(), h.client()];
  await owner.signIn('owner@a.test');
  await accountant.signIn('acc@a.test');
  await spUser.signIn('sp@a.test');
  await other.signIn('other@b.test');
  setToday('2026-11-18');
});
afterAll(async () => { await h?.stop(); });

describe('access', () => {
  it('needs a session; another firm and an unassigned accountant are refused', async () => {
    expect((await h.client().call('POST', `/sp/${sp1}/taxes/query`, { first: 1 })).status).toBe(401);
    expect((await list(other, sp1)).status).toBe(404);
    expect((await list(owner, spB)).status).toBe(404);
    expect((await list(accountant, sp2)).status).toBe(403);
    expect((await list(accountant, sp1)).status).toBe(200);
    expect((await list(spUser, sp1)).status).toBe(200);
    expect((await sync(spUser, sp2)).status).toBe(404);
  });
});

describe('contributions', () => {
  it('names the data an SP is missing and creates nothing', async () => {
    const r = await sync(owner, spBare);
    expect(r.body).toMatchObject({ created: 0, missing: ['registration_date', 'activity_type'] });
  });

  it('creates one obligation per month up to the running one (AC-15.1)', async () => {
    const r = await sync(owner, sp1);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ created: 11, updated: 0 });
    const oct = await month(sp1, 'CONTRIBUTIONS', 10);
    expect(oct).toMatchObject({ amount: '509.74', due_date: '2026-11-20', state: 'DUE_SOON', base: '1644.30', activity: 'PRIMARY', frozen: false });
    const nov = await month(sp1, 'CONTRIBUTIONS', 11);
    expect(nov).toMatchObject({ state: 'UPCOMING', preview: true });
    expect((await month(sp1, 'CONTRIBUTIONS', 3)).due_date).toBe('2026-04-20');
    expect((await month(sp1, 'CONTRIBUTIONS', 1)).state).toBe('LATE');
    expect((await rows(sp1, 'CONTRIBUTIONS')).length).toBe(11);
  });

  it('is idempotent', async () => {
    expect((await sync(owner, sp1)).body).toMatchObject({ created: 0, updated: 0 });
  });

  it('shows the breakdown and the config rows it was calculated with', async () => {
    const oct = await month(sp1, 'CONTRIBUTIONS', 10);
    const d = (await owner.call('GET', `/sp/${sp1}/taxes/${oct.id}`)).body;
    expect(d.breakdown.segments[0].lines.map((l: { amount: string }) => l.amount)).toEqual(['304.20', '167.72', '9.87', '27.95']);
    expect(d.breakdown).toMatchObject({ salary: '2349.00', salary_year: 2025, prorated: false });
    expect(d.snapshot['rs.contributions.rate.pio']).toMatchObject({ value: '0.185', valid_from: '2020-01-01' });
    expect(d.snapshot['rs.salary.avg_gross_monthly.2025']).toBeDefined();
  });

  it('a bank-style payment freezes the month and survives later changes (AC-15.5)', async () => {
    const oct = await month(sp1, 'CONTRIBUTIONS', 10);
    const paid = await pay(sp1, oct);
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ state: 'PAID', paid_amount: '509.74', paid_on: '2026-11-18', paid_source: 'MANUAL', frozen: true });
    // The payment made its expense in "Porezi i doprinosi", dated on the payment date.
    const exp = await owner.call('POST', `/sp/${sp1}/expenses/query`, { first: 50 });
    expect(exp.body.items.find((e: { date: string }) => e.date === '2026-11-18')).toMatchObject({ amount: '509.74' });
    // The owner changes the activity from 1 November: October is paid and stays, the running month follows.
    await event(firmA, sp1, 'ACTIVITY', '2020-01-01', 'PRIMARY');
    await event(firmA, sp1, 'ACTIVITY', '2026-10-01', 'SUPPLEMENTARY');
    await sync(owner, sp1);
    const after = await month(sp1, 'CONTRIBUTIONS', 10);
    expect(after).toMatchObject({ amount: '509.74', calculated_amount: '130.37', difference: '379.37', state: 'PAID' });
    await event(firmA, sp1, 'ACTIVITY', '2026-11-01', 'ADDITIONAL');
    await sync(owner, sp1);
    expect((await month(sp1, 'CONTRIBUTIONS', 11)).amount).toBe('130.37');
    expect((await month(sp1, 'CONTRIBUTIONS', 9)).amount).toBe('509.74');
    const audit = await h.t.db.runCrossFirm('test', (tx) => tx.select().from(schema.auditEvent).where(eq(schema.auditEvent.action, 'tax_obligation.recalculated')));
    expect(audit.length).toBeGreaterThan(0);
  });

  it('removing a manual payment removes its expense', async () => {
    const oct = await month(sp1, 'CONTRIBUTIONS', 10);
    const detail = (await owner.call('GET', `/sp/${sp1}/taxes/${oct.id}`)).body;
    const gone = await owner.call('DELETE', `/sp/${sp1}/taxes/${oct.id}/payments/${detail.payments[0].id}`);
    expect(gone.body).toMatchObject({ paid_amount: '0.00', frozen: false });
    const exp = await owner.call('POST', `/sp/${sp1}/expenses/query`, { first: 50 });
    expect(exp.body.items.filter((e: { date: string }) => e.date === '2026-11-18')).toEqual([]);
    // Unfrozen again: it follows the new activity history (130.37, SUPPLEMENTARY from October).
    expect((await month(sp1, 'CONTRIBUTIONS', 10)).amount).toBe('130.37');
  });

  it('an overpayment lowers the next obligation (Q-TX-02)', async () => {
    const synced = await sync(owner, sp2);
    expect(synced.status).toBe(200);
    const r9 = await month(sp2, 'CONTRIBUTIONS', 9);
    const r10 = await month(sp2, 'CONTRIBUTIONS', 10);
    const paid = await pay(sp2, r9, { amount: '600.00', paid_on: '2026-10-15' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const after10 = await month(sp2, 'CONTRIBUTIONS', 10);
    expect(r10.amount).toBe('509.74');
    expect(after10).toMatchObject({ amount: '419.48', credit_applied: '90.26' });
    expect((await month(sp2, 'CONTRIBUTIONS', 9)).state).toBe('PAID');
  });

  it('a missing salary year is CONFIG_MISSING, never the old year (AC-2.1.1)', async () => {
    setToday('2027-02-01');
    const r = await sync(owner, sp1, 2027);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'CONFIG_MISSING', params: { key: 'rs.salary.avg_gross_monthly.2026' } });
    setToday('2026-11-18');
  });
});

describe('income tax', () => {
  it('is calculated from the income book with the YTD formula (AC-15.3)', async () => {
    await income(sp2, '2026-03-10', '30000.00');
    await income(sp2, '2026-10-05', '3000.00');
    const r = await sync(owner, sp2);
    expect(r.body.over_limit).toBe(false);
    const mar = await month(sp2, 'INCOME_TAX', 3);
    expect(mar).toMatchObject({ amount: '600.00', income: '30000.00', ytd: '30000.00', due_date: '2026-04-14' });
    const oct = await month(sp2, 'INCOME_TAX', 10);
    expect(oct).toMatchObject({ amount: '60.00', ytd: '33000.00', due_date: '2026-11-10', state: 'LATE', days_late: 8 });
    const d = (await owner.call('GET', `/sp/${sp2}/taxes/${oct.id}`)).body;
    expect(d.breakdown).toMatchObject({ cum_ytd: '660.00', cum_prev: '600.00', prev_ytd: '30000.00' });
    expect((await rows(sp2, 'INCOME_TAX')).map((x) => x.period_month)).toEqual([3, 10]);
  });

  it('the tax of a paid month is kept and the difference shown (R-2.4.1)', async () => {
    const oct = await month(sp2, 'INCOME_TAX', 10);
    await pay(sp2, oct, { paid_on: '2026-11-09' });
    await income(sp2, '2026-10-20', '2000.00');
    await sync(owner, sp2);
    expect(await month(sp2, 'INCOME_TAX', 10)).toMatchObject({ amount: '60.00', calculated_amount: '100.00', difference: '-40.00', state: 'PAID' });
  });

  it('a month crossing 50,000 includes the jump (AC-15.4)', async () => {
    await income(sp2, '2026-11-02', '15000.00');
    await income(sp2, '2026-11-03', '2000.00');
    await sync(owner, sp2);
    // YTD 52,000 against 35,000 before: cum(52000) = 1,200, cum(35000) = 700.
    expect(await month(sp2, 'INCOME_TAX', 11)).toMatchObject({ amount: '500.00', ytd: '52000.00', preview: true });
  });

  it('stops over the last bracket and says so', async () => {
    await income(sp2, '2026-11-04', '50000.00');
    const r = await sync(owner, sp2);
    expect(r.body.over_limit).toBe(true);
    const s = (await owner.call('POST', `/sp/${sp2}/taxes/summary`, { year: 2026 })).body;
    expect(s.over_limit).toBe(true);
  });

  it('only income on or after the registration day counts', async () => {
    const sp = await h.fixtures.sp(firmA, 'SP new');
    await updateSp(sp, { ...complete, registrationDate: '2026-09-15', jib: '4400000000003' });
    await income(sp, '2026-09-10', '999.00');
    await income(sp, '2026-09-20', '500.00');
    await sync(owner, sp);
    expect(await month(sp, 'INCOME_TAX', 9)).toMatchObject({ income: '500.00' });
    // March registration math: September is prorated by days (16 of 30).
    expect((await month(sp, 'CONTRIBUTIONS', 9)).base).toBe('876.96');
    expect((await rows(sp, 'CONTRIBUTIONS')).map((x) => x.period_month)).toEqual([9, 10, 11]);
  });
});

describe('summary and lists', () => {
  it('summarises the year', async () => {
    const s = (await owner.call('POST', `/sp/${sp1}/taxes/summary`, { year: 2026 })).body;
    expect(s.years).toContain(2026);
    expect(Number(s.total_this_year)).toBeGreaterThan(0);
    expect(s.next_deadline).not.toBeNull();
    expect(s.missing).toEqual([]);
  });
  it('summarises one kind at a time', async () => {
    const all = (await owner.call('POST', `/sp/${sp1}/taxes/summary`, { year: 2026 })).body;
    const c = (await owner.call('POST', `/sp/${sp1}/taxes/summary`, { year: 2026, kind: 'CONTRIBUTIONS' })).body;
    const i = (await owner.call('POST', `/sp/${sp1}/taxes/summary`, { year: 2026, kind: 'INCOME_TAX' })).body;
    expect(c.count + i.count).toBe(all.count);
    expect((Number(c.total_this_year) + Number(i.total_this_year)).toFixed(2)).toBe(Number(all.total_this_year).toFixed(2));
    if (c.next_deadline) expect(c.next_deadline.kind).toBe('CONTRIBUTIONS');
  });
  it('filters by state with the same expression as the rows', async () => {
    const late = (await list(owner, sp1, { filter: { and: [{ state: { eq: 'LATE' } }] } })).body.items;
    expect(late.length).toBeGreaterThan(0);
    expect(late.every((r: { state: string }) => r.state === 'LATE')).toBe(true);
  });
});

describe('forms', () => {
  it('lists a form per obligation with the data state', async () => {
    const r = await owner.call('POST', `/sp/${sp1}/forms/query`, { first: 100 });
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBe(11);
    expect(r.body.items[0]).toMatchObject({ form: '1002', missing: [] });
  });

  it('downloads the XML and the PDF and logs it', async () => {
    const oct = await month(sp1, 'CONTRIBUTIONS', 9);
    const xml = await download(sp1, oct.id, 'XML');
    expect(xml.status).toBe(200);
    expect(xml.body.filename).toBe('1002_4400000000001_2026-09.xml');
    expect(Buffer.from(xml.body.data_base64, 'base64').toString()).toContain('<IZNOS_OBAVEZE>509.74</IZNOS_OBAVEZE>');
    const pdf = await download(sp1, oct.id, 'PDF');
    expect(Buffer.from(pdf.body.data_base64, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    const logged = await h.t.db.runCrossFirm('test', (tx) => tx.select().from(schema.generatedDocument).where(eq(schema.generatedDocument.obligationId, oct.id)));
    expect(logged.map((x) => x.format).sort()).toEqual(['PDF', 'XML']);
  });

  it('offers the amended return only after a change following an XML download (business 10.4)', async () => {
    const oct = await month(sp2, 'INCOME_TAX', 3);
    expect((await download(sp2, oct.id, 'XML', 'I')).status).toBe(409);
    expect((await download(sp2, oct.id, 'XML')).status).toBe(200);
    expect((await download(sp2, oct.id, 'XML', 'I')).status).toBe(409);
    await income(sp2, '2026-03-12', '100.00');
    await sync(owner, sp2);
    const forms = (await owner.call('POST', `/sp/${sp2}/forms/query`, { first: 100 })).body.items;
    expect(forms.find((f: { obligation_id: string }) => f.obligation_id === oct.id).changed_after_download).toBe(true);
    const amended = await download(sp2, oct.id, 'XML', 'I');
    expect(amended.status).toBe(200);
    expect(Buffer.from(amended.body.data_base64, 'base64').toString()).toContain('<TIP_PRIJAVE>I</TIP_PRIJAVE>');
  });

  it('is blocked, listing the fields, while SP data is missing', async () => {
    await updateSp(sp1, { jmbg: null, municipality: 'Banja Luka' });
    const oct = await month(sp1, 'CONTRIBUTIONS', 9);
    const r = await download(sp1, oct.id, 'XML');
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'FORM_DATA_MISSING', params: { fields: ['jmbg', 'municipality'] } });
    expect((await owner.call('POST', `/sp/${sp1}/forms/query`, { first: 1 })).body.items[0].missing).toEqual(['jmbg', 'municipality']);
    await updateSp(sp1, { jmbg: complete.jmbg, municipality: complete.municipality });
  });

  it('slips: blocked without a treasury account, then one PDF with a slip per revenue code (AC-10.4)', async () => {
    const sep = await month(sp1, 'CONTRIBUTIONS', 9);
    const slips = (id: string) => owner.call('POST', `/sp/${sp1}/forms/slips`, { obligation_id: id });
    const blocked = await slips(sep.id);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({ code: 'FORM_DATA_MISSING', params: { fields: ['treasury_account'] } });
    const settings = await owner.call('GET', `/sp/${sp1}/settings`);
    expect((await owner.call('PUT', `/sp/${sp1}/settings`, { treasury_account: '567-000-00000000-00', expected_version: settings.body.version })).status).toBe(200);
    const ok = await slips(sep.id);
    expect(ok.status).toBe(200);
    expect(ok.body.filename).toBe('uplatnice_4400000000001_2026-09.pdf');
    expect(Buffer.from(ok.body.data_base64, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    const after = await owner.call('GET', `/sp/${sp1}/settings`);
    await owner.call('PUT', `/sp/${sp1}/settings`, { treasury_account: '', expected_version: after.body.version });
  });

  it('month ZIP: one archive for several entrepreneurs, leaving out the ones without files (business 6.2 bulk)', async () => {
    const settings = await owner.call('GET', `/sp/${sp1}/settings`);
    await owner.call('PUT', `/sp/${sp1}/settings`, { treasury_account: '567-000-00000000-00', expected_version: settings.body.version });
    const ok = await owner.call('POST', '/firm/forms/month-zip', { month: '2026-09', sp_ids: [sp1, spBare], xml: true });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ filename: 'Obrasci_2026-09.zip', content_type: 'application/zip', included: 1, skipped: 1 });
    const bytes = Buffer.from(ok.body.data_base64, 'base64');
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    for (const name of ['Uplatnice_', 'Obrazac_1002_2026-09.pdf', 'Obrazac_1002_2026-09.xml']) expect(bytes.includes(Buffer.from(name))).toBe(true);
    // Nothing to put in the archive is a clear error, not an empty file.
    expect((await owner.call('POST', '/firm/forms/month-zip', { month: '2026-09', sp_ids: [spBare], xml: false })).status).toBe(409);
    // An entrepreneur of another firm is never included.
    expect((await owner.call('POST', '/firm/forms/month-zip', { month: '2026-09', sp_ids: [spB], xml: false })).status).toBe(409);
    const after = await owner.call('GET', `/sp/${sp1}/settings`);
    await owner.call('PUT', `/sp/${sp1}/settings`, { treasury_account: '', expected_version: after.body.version });
  });

  it('an SP user downloads their own forms; another SP stays hidden', async () => {
    const oct = await month(sp1, 'CONTRIBUTIONS', 9);
    expect((await spUser.call('POST', `/sp/${sp1}/forms/download`, { obligation_id: oct.id, format: 'XML' })).status).toBe(200);
    expect((await spUser.call('POST', `/sp/${sp2}/forms/query`, { first: 1 })).status).toBe(404);
    expect((await owner.call('POST', `/sp/${sp2}/forms/download`, { obligation_id: oct.id, format: 'XML' })).status).toBe(404);
  });
});

describe('akontacija of a bigger SP (business 26.4)', () => {
  it('charges the schedule amount from its month instead of the brackets, and estimates the year', async () => {
    const big = await h.fixtures.sp(firmA, 'Veći SP');
    await updateSp(big, { ...complete, jib: '4400000000077', taxRegime: 'STANDARD', smallEntrepreneur: false });
    // Small SP rules would charge bracket tax on this income; a bigger SP with no schedule is charged none.
    await income(big, '2026-03-10', '20000.00');
    await sync(owner, big);
    expect(await rows(big, 'INCOME_TAX')).toHaveLength(0);
    const set = await owner.call('POST', `/sp/${big}/tax-advances`, { valid_from_month: '2026-06', amount: '250,00', note: 'Porez 2025 / 12' });
    expect(set.status).toBe(200);
    expect(set.body.items).toEqual([expect.objectContaining({ valid_from_month: '2026-06', amount: '250.00' })]);
    const it = await rows(big, 'INCOME_TAX');
    // June to November (today is 18 November).
    expect(it.map((r) => [r.period_month, r.amount])).toEqual([6, 7, 8, 9, 10, 11].map((m) => [m, '250.00']));
    const detail = (await owner.call('GET', `/sp/${big}/taxes/${it[0]!.id}`)).body;
    expect(detail.breakdown).toMatchObject({ kind: 'INCOME_TAX_ADVANCE', advance: '250.00', valid_from_month: '2026-06', note: 'Porez 2025 / 12' });
    // A later change applies from its month only.
    await owner.call('POST', `/sp/${big}/tax-advances`, { valid_from_month: '2026-10', amount: '300' });
    expect((await rows(big, 'INCOME_TAX')).map((r) => r.amount)).toEqual(['250.00', '250.00', '250.00', '250.00', '300.00', '300.00']);
    const s = (await owner.call('POST', `/sp/${big}/taxes/summary`, { year: 2026, kind: 'INCOME_TAX' })).body;
    expect(s.bracket).toBeNull();
    // 10 % × (20,000 income − 0 recognised expenses).
    expect(s.standard).toMatchObject({ advance: '300.00', advance_from: '2026-10', income: '20000.00', recognized_expenses: '0.00', rate: '0.10', estimate: '2000.00', advances_total: '1600.00' });
    // A small SP cannot have a schedule.
    expect((await owner.call('POST', `/sp/${sp1}/tax-advances`, { valid_from_month: '2026-06', amount: '10' })).status).toBe(409);
    const del = await owner.call('DELETE', `/sp/${big}/tax-advances/${set.body.items[0].id}`);
    expect(del.body.items.map((a: { valid_from_month: string }) => a.valid_from_month)).toEqual(['2026-10']);
    expect((await rows(big, 'INCOME_TAX')).map((r) => [r.period_month, r.amount])).toEqual([[6, '0.00'], [7, '0.00'], [8, '0.00'], [9, '0.00'], [10, '300.00'], [11, '300.00']]);
  });
});
