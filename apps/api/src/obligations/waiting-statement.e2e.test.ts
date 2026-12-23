import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, newId, schema, sql } from '@sp/db';
import { MONTH_BUCKETS, type OverviewRow } from '@sp/contracts';
import { startHarness, type Harness } from '../test/harness';
import { legalDues } from './legal-dues';
import { defaultTiming, OverviewRepository, type OverviewParams } from './overview.repository';

/**
 * "Čeka izvod" (business 30.4): a statement that arrives by email on its own is nobody's task until its window passes. The
 * clock is fixed (only `Date` is faked, the database and the timers run as usual): November 2026, seen from December.
 */
const M = '2026-11';
const at = (day: string) => vi.setSystemTime(new Date(`${day}T10:00:00Z`));

let h: Harness;
let firm: string;
let mail: string, plain: string, noJmbg: string, contributions: string, paused: string;
let owner: ReturnType<Harness['client']>;

const sys = (fn: (tx: any) => Promise<unknown>) => h.t.db.runCrossFirm('test fixture', fn);
type Summary = { groups: { group: string; count: number }[]; total: number; month: { total: number; buckets: Record<string, number>; waiting_payments: number } };
type Item = { sp_id: string; code: string; severity: string; due: string | null; title_params: Record<string, unknown>; at_risk: { kind: string; due: string } | null };
const signIn = async () => { owner = h.client(); expect((await owner.signIn('owner@w.test')).status).toBe(200); };
const rows = async (filter?: unknown): Promise<OverviewRow[]> => (await owner.call('POST', '/firm/overview/query', { first: 100, month: M, ...(filter ? { filter } : {}) })).body.items;
const rowOf = async (id: string) => (await rows()).find((r) => r.id === id)!;
/** The rows of `/waiting-statement`: the page's own filter and sort. */
const page = async (): Promise<OverviewRow[]> => {
  const res = await owner.call('POST', '/firm/overview/query', {
    first: 50, month: M, filter: { and: [{ bucket: { in: ['waiting_statement'] } }, { sp_status: { in: ['ACTIVE'] } }] },
    sort: [{ field: 'statement_expected_until', direction: 'asc' }, { field: 'name', direction: 'asc' }], include_total: true,
  });
  expect(res.status).toBe(200);
  expect(res.body.total).toBe(res.body.items.length);
  return res.body.items;
};
const summary = async (): Promise<Summary> => (await owner.call('GET', '/firm/action-items/summary')).body;
const tasks = async (id: string): Promise<Item[]> => ((await owner.call('POST', '/firm/action-items/query', {})).body.items as Item[]).filter((i) => i.sp_id === id);

const statement = (spId: string, month: string, source: 'EMAIL' | 'UPLOAD', status = 'COMPLETED') => sys(async (tx) => {
  const [uploadId, last] = [newId(), new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)];
  await tx.insert(schema.statementUpload).values({ id: uploadId, firmId: firm, spId, fileName: 'x.pdf', storageKey: `k/${uploadId}`, sizeBytes: 1, status, source });
  if (status !== 'COMPLETED') return;
  await tx.insert(schema.statement).values({
    id: newId(), firmId: firm, spId, uploadId, fileName: 'x.pdf', accountNumber: '1', periodFrom: `${month}-01`, periodTo: last, currency: 'BAM',
    openingBalance: '0.00', closingBalance: '0.00', totalIn: '0.00', totalOut: '0.00',
  });
});
const contributionsOf = (spId: string) => sys((tx) => tx.insert(schema.obligation).values({ id: newId(), firmId: firm, spId, period: M, kind: 'CONTRIBUTIONS', amount: '509.74', dueDate: '2026-12-21' }));
const complete = (spId: string, extra: Record<string, unknown> = {}) =>
  sys((tx) => tx.update(schema.sp).set({ contactEmail: `${spId.slice(-6)}@x.test`, jmbg: '0101990100001', municipality: 'Banja Luka', ...extra }).where(eq(schema.sp.id, spId)));

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-12-02');
  h = await startHarness();
  firm = await h.fixtures.firm('Biro Izvod');
  const sp = (name: string) => h.fixtures.sp(firm, name);
  [mail, plain, noJmbg, contributions, paused] = [await sp('SP Epošta'), await sp('SP Bez kanala'), await sp('SP Bez JMBG'), await sp('SP Doprinosi'), await sp('SP Pauza')];
  await h.fixtures.member(firm, 'owner@w.test', 'OWNER');
  await signIn();
  for (const id of [mail, plain, contributions]) await complete(id);
  await complete(noJmbg, { jmbg: null });
  await complete(paused, { status: 'PAUSED' });
  for (const id of [mail, noJmbg, contributions, paused]) await statement(id, '2026-10', 'EMAIL');
  // An uploaded statement, or an email that never became one, is no automatic channel (R-30.7).
  await statement(plain, '2026-10', 'UPLOAD');
  await statement(plain, '2026-10', 'EMAIL', 'FAILED');
  // Missing data is a task only when something is owed; its return is marked filed so that it is the one task.
  await contributionsOf(noJmbg);
  await contributionsOf(contributions);
  expect((await owner.call('POST', '/firm/overview/filing', { month: M, sp_ids: [noJmbg], kind: 'CONTRIBUTIONS', filed: true })).status).toBe(200);
});
afterAll(async () => { await h?.stop(); vi.useRealTimers(); });

describe('inside the arrival window (business R-30.9)', () => {
  it('is no task: the entrepreneur waits for the statement, in the menu, the progress line and on the page (AC-30.1)', async () => {
    at('2026-12-02');
    const r = await rowOf(mail);
    expect(r).toMatchObject({ statement_expected_until: '2026-12-05', bucket: 'waiting_statement', open_count: 0, issues: [], statements_ok: false });
    expect(r.steps.prepare).toMatchObject({ state: 'waiting', count: 0 });
    // Sending stays blocked exactly as before: no statement, no figures.
    expect(r).toMatchObject({ state: 'blocked' });
    expect(await tasks(mail)).toEqual([]);
    expect((await page()).map((x) => [x.id, x.statement_expected_until])).toEqual([[contributions, '2026-12-05'], [mail, '2026-12-05']]);
    expect((await summary()).month.buckets['waiting_statement']).toBe(2);
  });

  it('changes nothing for an entrepreneur with no earlier statement by email (AC-30.3)', async () => {
    const r = await rowOf(plain);
    expect(r).toMatchObject({ statement_expected_until: null, bucket: 'yours' });
    const [task, ...rest] = await tasks(plain);
    expect(rest).toEqual([]);
    expect(task).toMatchObject({ code: 'missing_statement', severity: 'info', due: legalDues(M).income_tax });
    expect(task!.title_params['expected']).toBeUndefined();
  });

  it('keeps the other tasks of Priprema, with the figures of a month without a statement (AC-30.5)', async () => {
    const r = await rowOf(noJmbg);
    expect(r).toMatchObject({ statement_expected_until: '2026-12-05', bucket: 'yours', open_count: 1 });
    expect(r.steps.prepare).toMatchObject({ state: 'yours', count: 1 });
    // The income tax is still unknown, so it is at risk and the sum is only the known part (R-28.19, R-28.23).
    expect(r.issues).toMatchObject([{ code: 'missing_data', at_risk: { kind: 'income_tax', due: legalDues(M).income_tax }, amount: '509.74', amount_partial: true }]);
    expect((await tasks(noJmbg)).map((i) => i.code)).toEqual(['missing_data']);
  });

  it('holds the contributions return back until the statement arrives or the window passes (R-30.17)', async () => {
    const r = await rowOf(contributions);
    expect(r).toMatchObject({ statement_expected_until: '2026-12-05', bucket: 'waiting_statement', open_count: 0, issues: [] });
    expect(r.steps.prepare.state).toBe('waiting');
    expect(r.steps.file).toMatchObject({ state: 'not_yet', count: 0 });
    expect(await tasks(contributions)).toEqual([]);
  });

  it('splits the active entrepreneurs into buckets that add up; the page, the bucket and the menu are one number (AC-30.6)', async () => {
    const { month } = await summary();
    expect(Object.keys(month.buckets).sort()).toEqual([...MONTH_BUCKETS].sort());
    expect(Object.values(month.buckets).reduce((a, b) => a + b, 0)).toBe(month.total);
    expect(month.total).toBe(4);
    // The paused one is in the window too, but it is not an active entrepreneur.
    expect((await rowOf(paused)).bucket).toBe('waiting_statement');
    expect((await page()).length).toBe(month.buckets['waiting_statement']);
  });

  it('lasts to the end of the missing day', async () => {
    at('2026-12-05');
    await signIn(); // The session of the 2nd has expired by now.
    expect((await rowOf(mail)).bucket).toBe('waiting_statement');
  });
});

describe('after the window (business R-30.10)', () => {
  it('moves to "Čeka vas" by itself, saying until when it was expected (AC-30.2)', async () => {
    at('2026-12-06');
    await signIn();
    const r = await rowOf(mail);
    expect(r).toMatchObject({ statement_expected_until: null, bucket: 'yours', open_count: 1 });
    expect(r.steps.prepare).toMatchObject({ state: 'yours', due: legalDues(M).income_tax });
    const [task] = await tasks(mail);
    expect(task).toMatchObject({ code: 'missing_statement', severity: 'warning', due: legalDues(M).income_tax, title_params: { period: M, expected: '2026-12-05' } });
    // The contributions return comes back with it (R-30.17).
    expect((await rowOf(contributions)).steps.file).toMatchObject({ state: 'yours', count: 1 });
    expect((await tasks(contributions)).map((i) => i.code).sort()).toEqual(['contributions_unfiled', 'missing_statement']);
    expect(await page()).toEqual([]);
    expect((await tasks(plain))[0]!.title_params['expected']).toBeUndefined();
  });
});

describe('the window and the legal date (business R-30.8)', () => {
  const read = async (p: Partial<OverviewParams>, id = mail) => {
    const repo = h.app.get(OverviewRepository);
    const [r] = await h.t.db.runCrossFirm('test', (tx) => repo.rows(tx as never, { month: M, allowOpenMonth: false, today: '2026-12-01', ...defaultTiming(M), spIds: [id], ...p }));
    return r!;
  };
  const dues = (income_tax: string) => ({ income_tax, contributions: '2026-12-21', vat: '2026-12-10' });

  it('starts on the first day of the next month: a month that is still open has no window', async () => {
    expect((await read({ today: '2026-11-30', allowOpenMonth: true })).statement_expected_until).toBeNull();
    expect((await read({ today: '2026-12-01' })).statement_expected_until).toBe('2026-12-05');
  });

  it('ends before the missing day when a legal date is close', async () => {
    expect((await read({ dues: dues('2026-12-08') })).statement_expected_until).toBe('2026-12-03');
    expect((await read({ dues: dues('2026-12-08'), today: '2026-12-04' })).issues).toMatchObject([{ code: 'missing_statement', params: { expected: '2026-12-03' } }]);
    // Only dates the missing statement puts at risk count: unpaid contributions do, contributions nobody owes do not.
    const early = { ...dues('2026-12-10'), contributions: '2026-12-07' };
    expect((await read({ dues: early })).statement_expected_until).toBe('2026-12-05');
    expect((await read({ dues: early }, contributions)).statement_expected_until).toBe('2026-12-02');
  });

  it('does not exist when the legal date is 3 days after the first of the month: a task from day one (AC-30.9)', async () => {
    const r = await read({ dues: dues('2026-12-04') });
    expect(r).toMatchObject({ statement_expected_until: null, bucket: 'yours' });
    // It was never waited for, so the sentence has no "očekivan do".
    expect(r.issues).toMatchObject([{ code: 'missing_statement', params: {} }]);
  });
});

describe('when the statement arrives (AC-30.4)', () => {
  it('leaves the page and was never a task', async () => {
    at('2026-12-03');
    await signIn();
    expect((await page()).map((r) => r.id)).toEqual([contributions, mail]);
    await statement(mail, M, 'EMAIL');
    expect((await page()).map((r) => r.id)).toEqual([contributions]);
    expect(await rowOf(mail)).toMatchObject({ statements_ok: true, statement_expected_until: null, bucket: 'done', open_count: 0 });
    expect(await tasks(mail)).toEqual([]);
  });
});

describe('"Čeka preduzetnika" → Uplate (business R-30.14, R-30.16)', () => {
  it('counts the notified entrepreneurs with nothing due soon, the same rows the page lists', async () => {
    const page = async () => (await owner.call('POST', '/firm/overview/query', {
      first: 50, month: M, filter: { and: [{ bucket: { in: ['waiting_sp'] } }, { pay_state: { in: ['waiting'] } }, { sp_status: { in: ['ACTIVE'] } }] },
      sort: [{ field: 'pay_due', direction: 'asc' }, { field: 'total_due', direction: 'desc' }, { field: 'name', direction: 'asc' }],
    })).body.items as OverviewRow[];
    expect(await page()).toEqual([]);
    expect((await summary()).month.waiting_payments).toBe(0);
    // The statement is in, the return is filed and the email is out; the contributions are due on the 21st.
    await statement(contributions, M, 'EMAIL');
    // With the statement in, the return is a task at once (R-30.17).
    expect((await tasks(contributions)).map((i) => i.code)).toContain('contributions_unfiled');
    expect((await owner.call('POST', '/firm/overview/filing', { month: M, sp_ids: [contributions], kind: 'CONTRIBUTIONS', filed: true })).status).toBe(200);
    // The rows were written with the database's real clock, so the email must be later than that, not than the faked day.
    await sys((tx) => tx.insert(schema.obligationEmail).values({ id: newId(), firmId: firm, spId: contributions, period: M, status: 'SENT', recipients: ['x@x.test'], total: '509.74', monthAmount: '509.74', sentAt: sql`now() + interval '1 minute'` }));
    const [row, ...rest] = await page();
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ id: contributions, bucket: 'waiting_sp', total_due: '509.74', steps: { pay: { state: 'waiting', due: '2026-12-21' } } });
    expect((await summary()).month.waiting_payments).toBe(1);
    // Within the soon window it is the member's task again, and leaves the page.
    at('2026-12-16');
    await signIn();
    expect(await page()).toEqual([]);
    expect((await summary()).month.waiting_payments).toBe(0);
  });
});
