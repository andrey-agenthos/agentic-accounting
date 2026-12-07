import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { currentMonth } from '../obligations/months';
import { InProcessJobs } from '../obligations/jobs';
import { JOBS } from '../obligations/ports';

let h: Harness;
let jobs: InProcessJobs;
let firm: string, sp: string, sp2: string, accId: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>;
const THIS = currentMonth();
const YEAR = Number(THIS.slice(0, 4));
const TAX_DATA = { registrationDate: '2020-01-01', activityType: 'PRIMARY', jib: '4400000000001', address: 'Ulica 1', city: 'Banja Luka', phone: '051123456', contactEmail: 'sp@x.test', jmbg: '0101990100001', municipality: 'Banja Luka', ownerName: 'Petar Petrović' } as const;

const book = (amount: string, spId = sp) => owner.call('POST', `/sp/${spId}/income-book`, { posted_at: `${THIS}-01`, description: 'Gotovinska prodaja', column: 'services', amount });
const spRow = async () => (await owner.call('GET', `/sp/${sp}`)).body;
const notes = (type: string, spId = sp) =>
  h.t.db.runCrossFirm('test read', (tx) => tx.select().from(schema.notification).where(eq(schema.notification.spId, spId))).then((rs) => rs.filter((n) => n.type === type));
const inApp = async (type: string, spId = sp) => (await notes(type, spId)).filter((n) => n.channel === 'IN_APP');

beforeAll(async () => {
  h = await startHarness();
  jobs = h.app.get(JOBS, { strict: false }) as InProcessJobs;
  firm = await h.fixtures.firm('Biro A');
  sp = await h.fixtures.sp(firm, 'SP Limit');
  sp2 = await h.fixtures.sp(firm, 'SP Ispod');
  await h.fixtures.member(firm, 'owner@a.test', 'OWNER');
  accId = await h.fixtures.member(firm, 'acc@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firm, sp, accId);
  await h.fixtures.spUser(firm, sp, 'sp@a.test');
  [owner, accountant, spUser] = [h.client(), h.client(), h.client()];
  await owner.signIn('owner@a.test');
  await accountant.signIn('acc@a.test');
  await spUser.signIn('sp@a.test');
  await h.t.db.runCrossFirm('test fixture', async (tx) => {
    await tx.update(schema.sp).set({ ...TAX_DATA, monthlyFee: '50.00' }).where(eq(schema.sp.id, sp));
    await tx.update(schema.sp).set({ ...TAX_DATA, jib: '4400000000002', monthlyFee: '50.00' }).where(eq(schema.sp.id, sp2));
  });
});
afterAll(async () => { await h?.stop(); });

describe('warnings before the limit (AC-2.2.1, business 18)', () => {
  it('emits 80% and 90% once each, to the accountant and the owner', async () => {
    expect((await book('79999.99')).status).toBe(201);
    expect(await inApp('limit_threshold')).toHaveLength(0);
    await book('0.01');
    const at80 = await inApp('limit_threshold');
    expect(at80.map((n) => n.recipientUserId).sort()).toEqual([accId, (await h.t.db.runCrossFirm('t', (tx) => tx.select().from(schema.user).where(eq(schema.user.email, 'owner@a.test'))))[0]!.id].sort());
    expect(at80.every((n) => (n.params as { percent: number }).percent === 80)).toBe(true);
    // A further entry in the same band emits nothing new; 90% adds one batch.
    await book('1000.00');
    expect(await inApp('limit_threshold')).toHaveLength(2);
    await book('9000.00');
    expect((await inApp('limit_threshold')).filter((n) => (n.params as { percent: number }).percent === 90)).toHaveLength(2);
    expect((await spRow()).over_limit_since).toBeNull();
  });
});

describe('crossing the limit', () => {
  it('YTD of exactly 100,000.00 is still small (AC-2.2.2)', async () => {
    // 79,999.99 + 0.01 + 1,000.00 + 9,000.00 = 90,000.00; another 10,000.00 makes exactly 100,000.00.
    await book('10000.00');
    expect((await spRow()).over_limit_since).toBeNull();
    expect(await inApp('limit_exceeded')).toHaveLength(0);
  });

  it('an entry that makes YTD 100,000.01 switches the SP to OVER_LIMIT and notifies A, O and S (AC-22.1)', async () => {
    h.mail.outbox.length = 0;
    expect((await book('0.01')).status).toBe(201);
    expect((await spRow()).over_limit_since).toBe(`${THIS}-01`);
    const exceeded = await inApp('limit_exceeded');
    expect(exceeded).toHaveLength(3);
    expect(exceeded.every((n) => n.severity === 'CRITICAL')).toBe(true);
    // The SP user sees the state too: the banner reads it from the SP.
    expect((await spUser.call('GET', `/sp/${sp}`)).body.over_limit_since).toBe(`${THIS}-01`);
    expect((await accountant.call('GET', `/sp/${sp}`)).body.over_limit_since).toBe(`${THIS}-01`);
    expect(h.mail.outbox.length).toBeGreaterThan(0);
  });

  it('is idempotent: more income and edits notify nobody twice', async () => {
    await book('500.00');
    expect(await inApp('limit_exceeded')).toHaveLength(3);
    expect(await inApp('limit_threshold')).toHaveLength(4);
  });

  it('a storno that brings YTD back to the limit lifts the status again', async () => {
    const page = (await owner.call('POST', `/sp/${sp}/income-book/query`, { first: 100 })).body.items as { id: string; total: string; status: string }[];
    const extra = page.filter((x) => (x.total === '500.00' || x.total === '0.01') && x.status === 'ACTIVE');
    // Two 0.01 entries exist (80%: 79,999.99 + 0.01, and the crossing one): storno the crossing one and the 500.00.
    const crossing = extra.filter((x) => x.total === '0.01').at(-1)!;
    for (const e of [crossing, ...extra.filter((x) => x.total === '500.00')]) expect((await owner.call('DELETE', `/sp/${sp}/income-book/${e.id}`)).status).toBe(200);
    expect((await spRow()).over_limit_since).toBeNull();
  });
});

describe('what stops and what shows (AC-22.2, AC-22.3)', () => {
  beforeAll(async () => {
    // Put the SP firmly over the limit for the checks below.
    await book('50000.00');
  });

  it('income tax is not calculated from the crossing month: the summary says so and no number is made (AC-22.2)', async () => {
    const synced = await owner.call('POST', `/sp/${sp}/taxes/sync`, { year: YEAR });
    expect(synced.body.over_limit).toBe(true);
    const summary = (await owner.call('POST', `/sp/${sp}/taxes/summary`, { year: YEAR })).body;
    expect(summary.over_limit).toBe(true);
    const rows = (await owner.call('POST', `/sp/${sp}/taxes/query`, { first: 100 })).body.items as { kind: string; period_month: number }[];
    expect(rows.filter((r) => r.kind === 'INCOME_TAX' && r.period_month >= Number(THIS.slice(5)))).toHaveLength(0);
  });

  it('the overview marks the SP and "Pošalji svima" skips it with the reason (AC-22.3)', async () => {
    const list = (await owner.call('POST', '/firm/overview/query', { first: 100, month: THIS })).body.items as { id: string; over_limit: boolean; readiness: string }[];
    expect(list.find((r) => r.id === sp)).toMatchObject({ over_limit: true, readiness: 'OVER_LIMIT' });
    expect(list.find((r) => r.id === sp2)).toMatchObject({ over_limit: false });
    h.mail.outbox.length = 0;
    const res = await owner.call('POST', '/firm/email-run', { month: THIS });
    expect(res.status).toBe(200);
    await jobs.idle();
    expect(h.mail.outbox.filter((m) => m.to === 'sp@x.test')).toHaveLength(0);
    expect((await owner.call('POST', '/firm/email-run/status', { month: THIS })).body.items.find((i: { sp_id: string }) => i.sp_id === sp)).toBeUndefined();
    // Even by name, a single send is refused the same way.
    const one = await owner.call('POST', '/firm/email-run', { month: THIS, sp_ids: [sp] });
    expect(one.body.queued).toBe(0);
  });

  it('an earlier month, before the crossing, is not marked', async () => {
    const prev = `${YEAR}-01`;
    if (THIS === prev) return;
    const list = (await owner.call('POST', '/firm/overview/query', { first: 100, month: prev })).body.items as { id: string; over_limit: boolean }[];
    expect(list.find((r) => r.id === sp)!.over_limit).toBe(Number(THIS.slice(5)) <= 1);
  });
});

describe('data model readiness and onboarding (22.2 items 4, 5)', () => {
  it('every SP has a regime, a regime history row and nullable VAT / deductible fields', async () => {
    const r = await h.t.db.runCrossFirm('test read', async (tx) => ({
      sp: (await tx.select().from(schema.sp).where(eq(schema.sp.id, sp)))[0]!,
      history: await tx.select().from(schema.spRegimePeriod).where(eq(schema.spRegimePeriod.spId, sp)),
      entry: (await tx.select().from(schema.incomeEntry).where(eq(schema.incomeEntry.spId, sp)).limit(1))[0]!,
    }));
    expect(r.sp.taxRegime).toBe('SMALL_LUMP_SUM');
    expect(r.entry.bookType).toBe('KPR');
    const created = await owner.call('POST', '/firm/sps', { name: 'Novi' });
    expect(created.body.tax_regime).toBe('SMALL_LUMP_SUM');
    const hist = await h.t.db.runCrossFirm('test read', (tx) => tx.select().from(schema.spRegimePeriod).where(eq(schema.spRegimePeriod.spId, created.body.id)));
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ taxRegime: 'SMALL_LUMP_SUM', validTo: null });
  });

  it('an SP already in PDV is blocked in the wizard (AC-5.4)', async () => {
    const res = await owner.call('POST', '/firm/sps', { name: 'U PDV-u', pdv_status: 'IN_PDV' });
    expect(res.status).toBe(400);
  });
});
