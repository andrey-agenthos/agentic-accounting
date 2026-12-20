import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, newId, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { MONTH_TASKS, sendDayOf, severityAtRisk, type OverviewIssue } from '@sp/contracts';
import { legalDues } from './legal-dues';
import { addDays, currentMonth, monthEnd, previousMonth, todayIso } from './months';

/**
 * The state of the month and what is open (business 6.2.1, tech 13.8): one computation read by the overview, the
 * panel and "Čeka vas", the filing marks, and the lifecycle from "Treba riješiti" to "Završeno".
 */
let h: Harness;
let firm: string, spDone: string, spOpen: string, spOther: string, spNear: string, spAc3: string, spData: string;
let owner: ReturnType<Harness['client']>, acc: ReturnType<Harness['client']>;
const M = previousMonth();
const yesterday = addDays(todayIso(), -1);
type StepInfo = { state: string; due: string | null; count: number };
type Row = {
  id: string; state: string; issues: OverviewIssue[]; open_count: number; tax_filed: boolean; contributions_filed: boolean; late_count: number;
  steps: { prepare: StepInfo; send: StepInfo; pay: StepInfo; file: StepInfo };
};
const SEND_DAY = sendDayOf(M, 5);
const LEGAL = legalDues(M);
/** Priprema and Slanje are due on the legal date they put at risk and late only after it (business 28.13.3, R-28.19, R-28.21). */
const yoursOrLate = (due: string) => (todayIso() > due ? 'late' : 'yours');

const sys = (fn: (tx: any) => Promise<unknown>) => h.t.db.runCrossFirm('test fixture', fn);
const rowOf = async (spId: string, c = owner): Promise<Row> => (await c.call('POST', '/firm/overview/query', { first: 100, month: M })).body.items.find((r: Row) => r.id === spId);
const codes = (r: Row) => r.issues.map((i) => i.code).sort();
const filing = (body: Record<string, unknown>, c = owner) => c.call('POST', '/firm/overview/filing', { month: M, ...body });

const statement = (spId: string, lines: { resolution: 'REVIEW' | 'AUTO'; askSp?: boolean }[] = []) => sys(async (tx) => {
  const uploadId = newId();
  await tx.insert(schema.statementUpload).values({ id: uploadId, firmId: firm, spId, fileName: 'x.pdf', storageKey: `k/${uploadId}`, sizeBytes: 1, status: 'COMPLETED' });
  const statementId = newId();
  await tx.insert(schema.statement).values({
    id: statementId, firmId: firm, spId, uploadId, fileName: 'x.pdf', accountNumber: '1', periodFrom: `${M}-01`, periodTo: monthEnd(M), currency: 'BAM',
    openingBalance: '0.00', closingBalance: '0.00', totalIn: '0.00', totalOut: '0.00',
  });
  for (const [i, l] of lines.entries()) {
    await tx.insert(schema.statementLine).values({
      firmId: firm, spId, statementId, rowIndex: i, postedAt: monthEnd(M), direction: 'IN', amount: '10.00', currency: 'BAM', fingerprint: `${statementId}-${i}`,
      resolution: l.resolution, askSp: l.askSp ?? false,
    });
  }
});
const obligations = (spId: string, due: string) => sys(async (tx) => {
  for (const [kind, amount] of [['INCOME_TAX', '40.00'], ['CONTRIBUTIONS', '509.74']] as const) {
    await tx.insert(schema.obligation).values({ id: newId(), firmId: firm, spId, period: M, kind, amount, dueDate: due });
  }
});
const notified = (spId: string) => sys((tx) => tx.insert(schema.obligationEmail).values({
  id: newId(), firmId: firm, spId, period: M, status: 'SENT', total: '549.74', monthAmount: '549.74', sentAt: new Date(),
}));
const ready = (spId: string, extra: Record<string, unknown> = {}) =>
  sys((tx) => tx.update(schema.sp).set({ contactEmail: `${spId.slice(0, 6)}@x.test`, jmbg: '0101990100001', municipality: 'Banja Luka', ...extra }).where(eq(schema.sp.id, spId)));

beforeAll(async () => {
  h = await startHarness();
  firm = await h.fixtures.firm('Biro Stanje');
  [spDone, spOpen, spOther] = [await h.fixtures.sp(firm, 'SP Završava'), await h.fixtures.sp(firm, 'SP Otvoren'), await h.fixtures.sp(firm, 'SP Drugi')];
  [spNear, spAc3, spData] = [await h.fixtures.sp(firm, 'SP Blizu'), await h.fixtures.sp(firm, 'SP Spreman'), await h.fixtures.sp(firm, 'SP Podaci')];
  await h.fixtures.member(firm, 'owner@s.test', 'OWNER');
  const accId = await h.fixtures.member(firm, 'acc@s.test', 'ACCOUNTANT');
  await h.fixtures.assign(firm, spDone, accId);
  [owner, acc] = [h.client(), h.client()];
  await owner.signIn('owner@s.test');
  await acc.signIn('acc@s.test');
  await ready(spDone);
  await statement(spDone);
  await obligations(spDone, yesterday);
  // spOpen: no data, no contact, 2 open lines and 1 forwarded, no statement for the month.
  await obligations(spOpen, yesterday);
});
afterAll(async () => { await h?.stop(); });

describe('what is open for the month (business 6.2.1, 28.5)', () => {
  it('lists every task with its step, its deadline and a severity derived from it, and counts tasks (rows)', async () => {
    let r = await rowOf(spOpen);
    expect(r.state).toBe('blocked');
    // Missing JMBG, municipality and contact are ONE task (R-28.9); the due obligations are one task, late or not.
    expect(codes(r)).toEqual(['contributions_unfiled', 'missing_data', 'missing_statement', 'obligations_due', 'tax_unfiled']);
    const missing = r.issues.find((i) => i.code === 'missing_statement')!;
    // AC-28.12: the deadline is the legal date of the unpaid tax (the earliest at risk), and "Iznos" is the unpaid sum,
    // only its known part ("+") while the statement is missing and the tax cannot be final.
    const atRisk = { kind: 'income_tax', due: LEGAL.income_tax } as const;
    expect(missing).toMatchObject({ step: 'prepare', due: LEGAL.income_tax, at_risk: atRisk, severity: severityAtRisk(atRisk, SEND_DAY, todayIso(), 5), amount: '549.74', amount_partial: true });
    expect(r.issues.find((i) => i.code === 'missing_data')).toMatchObject({ step: 'prepare', count: 1, params: { missing: ['jmbg', 'municipality', 'contact'] } });
    expect(r.issues.find((i) => i.code === 'obligations_due')).toMatchObject({ step: 'pay', count: 2, severity: 'danger', due: yesterday });
    for (const i of r.issues) expect(i.step, i.code).toBe(MONTH_TASKS[i.code].step);
    // Rows, not units: two late obligations are one task.
    expect(r.open_count).toBe(r.issues.length);
    expect(r.steps.prepare).toMatchObject({ state: yoursOrLate(LEGAL.income_tax), due: LEGAL.income_tax, count: 2 });
    expect(r.steps.pay).toMatchObject({ state: 'late', due: yesterday, count: 1 });
    expect(r.steps.file).toMatchObject({ state: 'late', count: 2 });

    await statement(spOpen, [{ resolution: 'REVIEW' }, { resolution: 'REVIEW' }, { resolution: 'REVIEW', askSp: true }]);
    r = await rowOf(spOpen);
    expect(codes(r)).not.toContain('missing_statement');
    // Two of the three lines are the member's; the forwarded one is the entrepreneur's and is no task (Q-CV-01).
    expect(r.issues.find((i) => i.code === 'open_lines')).toMatchObject({ step: 'prepare', count: 2, amount: '549.74', amount_partial: false });
    expect(codes(r)).not.toContain('waiting_sp');
    expect(r.open_count).toBe(r.issues.length);
    // Ordered by deadline, the ones without last.
    const key = (i: OverviewIssue) => i.due ?? '9999-12-31';
    expect(r.issues.map(key)).toEqual([...r.issues.map(key)].sort());
  });

  it('agrees with "Čeka vas" for the same SP and month, tab count and footer included (AC-6.25, AC-28.5)', async () => {
    const r = await rowOf(spOpen);
    const all = (await owner.call('POST', '/firm/action-items/query', {})).body.items as { source: string; sp_id: string; id: string; count: number; group: string; code: string }[];
    const mine = all.filter((i) => i.sp_id === spOpen);
    const month = mine.filter((i) => i.source === 'month');
    expect(month.map((i) => i.id.split(':')[1]).sort()).toEqual(['contributions_unfiled', 'missing_data', 'open_lines', 'tax_unfiled']);
    expect(month.every((i) => i.id.endsWith(`:${M}`))).toBe(true);
    const issueUnits = (code: string) => r.issues.find((i) => i.code === code)?.count ?? 0;
    // The statement lines themselves still live in "Stavke"; the month task says how many.
    expect(mine.filter((i) => i.source === 'lines').reduce((n, i) => n + i.count, 0)).toBe(issueUnits('open_lines'));
    expect(mine.find((i) => i.source === 'obligations_due')).toMatchObject({ count: issueUnits('obligations_due'), code: 'obligations_due' });

    // AC-28.5: the "Mjesec" tab badge, the footer count (rows) and the sum of the overview's counts are one number.
    const monthRows = all.filter((i) => ['send', 'deadlines', 'limit'].includes(i.group));
    const summary = (await owner.call('GET', '/firm/action-items/summary')).body as { groups: { group: string; count: number }[] };
    const tab = summary.groups.filter((g) => ['send', 'deadlines', 'limit'].includes(g.group)).reduce((n, g) => n + g.count, 0);
    const overview = (await owner.call('POST', '/firm/overview/query', { first: 100, month: M })).body.items as Row[];
    expect(monthRows.length).toBe(tab);
    expect(tab).toBe(overview.reduce((n, x) => n + x.open_count, 0));
    // The sum (menu badge, total) counts the open lines once, in "Stavke": the month task stays in the tab, not in the sum (28.11).
    const total = (await owner.call('GET', '/firm/action-items/summary')).body as { total: number; groups: { count: number; also_listed: number }[] };
    expect(total.total).toBe(total.groups.reduce((n, g) => n + g.count - g.also_listed, 0));
    expect(summary.groups.reduce((n, g) => n + ((g as { also_listed?: number }).also_listed ?? 0), 0)).toBe(monthRows.filter((i) => i.code === 'open_lines').length);
  });

  it('is one task, "missing data", until the JMBG, municipality and contact are all filled in (AC-28.4)', async () => {
    await statement(spData);
    await obligations(spData, addDays(todayIso(), 20));
    let r = await rowOf(spData);
    expect(r.issues.filter((i) => i.step === 'prepare' && i.code !== 'open_lines')).toHaveLength(1);
    expect(r.issues.find((i) => i.code === 'missing_data')?.params['missing']).toEqual(['jmbg', 'municipality', 'contact']);
    expect((await owner.call('POST', '/firm/action-items/query', {})).body.items.filter((i: { sp_id: string; code: string }) => i.sp_id === spData && i.code === 'missing_data')).toHaveLength(1);
    await ready(spData);
    r = await rowOf(spData);
    expect(codes(r)).not.toContain('missing_data');
  });

  it('turns nothing red before the send day: a missing statement of a month still open is amber or plain (AC-28.2, R-28.4)', async () => {
    // The current month's send day is in the next month: whatever is missing is not late yet.
    const rows = (await owner.call('POST', '/firm/overview/query', { first: 100, month: currentMonth() })).body.items as Row[];
    const missing = rows.flatMap((r) => r.issues.filter((i) => i.code === 'missing_statement'));
    expect(missing.length).toBeGreaterThan(0);
    for (const i of missing) {
      expect(i.severity).not.toBe('danger');
      // No statement: the income tax is at risk on its legal date, which is next month (R-28.19).
      expect(i.at_risk).toEqual({ kind: 'income_tax', due: legalDues(currentMonth()).income_tax });
    }
    expect(rows.every((r) => r.steps.prepare.state !== 'late')).toBe(true);
  });

  it('shows a ready month as a task, with its steps and pill, and a late filing next to it (AC-28.3)', async () => {
    // Ready to send, tax paid but its return overdue and unfiled, a contributions charge not yet due.
    await ready(spAc3);
    await statement(spAc3);
    const taxDue = SEND_DAY < todayIso() ? addDays(SEND_DAY, -1) : yesterday;
    await sys(async (tx) => {
      await tx.insert(schema.obligation).values({ id: newId(), firmId: firm, spId: spAc3, period: M, kind: 'INCOME_TAX', amount: '40.00', paidAmount: '40.00', status: 'PAID', dueDate: taxDue });
      await tx.insert(schema.obligation).values({ id: newId(), firmId: firm, spId: spAc3, period: M, kind: 'CONTRIBUTIONS', amount: '509.74', dueDate: addDays(todayIso(), 30) });
    });
    // The contributions return is already filed: only the tax return is open next to the send.
    await filing({ sp_ids: [spAc3], kind: 'CONTRIBUTIONS', filed: true });
    const r = await rowOf(spAc3);
    expect(r.state).toBe('ready');
    expect(r.steps.prepare.state).toBe('done');
    expect(r.steps.send).toMatchObject({ state: yoursOrLate(LEGAL.contributions), due: LEGAL.contributions });
    expect(r.steps.pay.state).toBe('not_yet');
    expect(r.steps.file.state).toBe('late');
    // Two tasks, the filing one first (its deadline is the earlier).
    expect(r.issues.map((i) => i.code)).toEqual(['tax_unfiled', 'ready_to_send']);
    expect(r.issues[0]).toMatchObject({ step: 'file', severity: 'danger' });
    // The tax is paid, so the unsent email puts the contributions at risk (R-28.19).
    expect(r.issues[1]).toMatchObject({ step: 'send', due: LEGAL.contributions, at_risk: { kind: 'contributions', due: LEGAL.contributions }, amount: '509.74' });
    expect(r.open_count).toBe(2);
    // The same two rows are in the list, with the same codes.
    const rows = (await owner.call('POST', '/firm/action-items/query', {})).body.items as { sp_id: string; code: string }[];
    expect(rows.filter((i) => i.sp_id === spAc3).map((i) => i.code).sort()).toEqual(['ready_to_send', 'tax_unfiled']);
  });

  it('is not a task while the entrepreneur has been notified and the due date is far; it is, amber, within the soon window (AC-28.6)', async () => {
    await ready(spOther);
    await statement(spOther);
    await obligations(spOther, addDays(todayIso(), 12));
    await notified(spOther);
    const far = await rowOf(spOther);
    expect(far.steps.pay).toMatchObject({ state: 'waiting', count: 0 });
    expect(codes(far)).not.toContain('obligations_due');
    const list = (await owner.call('POST', '/firm/action-items/query', {})).body.items as { sp_id: string; source: string }[];
    expect(list.some((i) => i.sp_id === spOther && i.source === 'obligations_due')).toBe(false);

    await ready(spNear);
    await statement(spNear);
    await obligations(spNear, addDays(todayIso(), 5));
    await notified(spNear);
    const near = await rowOf(spNear);
    expect(near.steps.pay).toMatchObject({ state: 'yours', count: 1 });
    expect(near.issues.find((i) => i.code === 'obligations_due')).toMatchObject({ severity: 'warning', due: addDays(todayIso(), 5) });
  });
});

describe('the lifecycle of a month', () => {
  it('goes ready → late → unfiled → done, and never ends at "notified"', async () => {
    expect((await rowOf(spDone)).state).toBe('ready');
    await notified(spDone);
    const late = await rowOf(spDone);
    expect(late).toMatchObject({ state: 'late', late_count: 2 });

    await sys((tx) => tx.execute(sql`UPDATE obligation SET paid_amount = amount, status = 'PAID' WHERE sp_id = ${spDone}`));
    const paid = await rowOf(spDone);
    expect(paid.state).toBe('unfiled');
    expect(codes(paid)).toEqual(['contributions_unfiled', 'tax_unfiled']);
    expect(paid.issues.every((i) => i.severity === 'danger')).toBe(true); // past the due date

    expect((await filing({ sp_ids: [spDone], kind: 'INCOME_TAX', filed: true })).body).toEqual({ changed: 1 });
    expect((await rowOf(spDone)).state).toBe('unfiled');
    expect((await filing({ sp_ids: [spDone], kind: 'CONTRIBUTIONS', filed: true })).body).toEqual({ changed: 1 });
    const done = await rowOf(spDone);
    expect(done).toMatchObject({ state: 'done', tax_filed: true, contributions_filed: true, open_count: 0, issues: [] });
  });

  it('shows "notified" while waiting for a payment that is not late', async () => {
    // spOther was prepared and notified by the AC-28.6 test above: due in 12 days, so the pay step waits.
    expect(await rowOf(spOther)).toMatchObject({ state: 'notified', late_count: 0, steps: { pay: { state: 'waiting' } } });
  });
});

describe('filing marks (business 6.2.1)', () => {
  it('marks many at once, leaves already filed ones, unmarks, and is audited', async () => {
    const res = await filing({ sp_ids: [spDone, spOpen, spOther], kind: 'CONTRIBUTIONS', filed: true });
    expect(res.body).toEqual({ changed: 2 });
    expect((await filing({ sp_ids: [spDone, spOpen, spOther], kind: 'CONTRIBUTIONS', filed: true })).body).toEqual({ changed: 0 });
    expect(codes(await rowOf(spOpen))).not.toContain('contributions_unfiled');
    expect((await filing({ sp_ids: [spOpen], kind: 'CONTRIBUTIONS', filed: false })).body).toEqual({ changed: 1 });
    expect((await rowOf(spOpen)).contributions_filed).toBe(false);
    const audit = await sys(async (tx) => (await tx.execute(sql`SELECT action FROM audit_event WHERE firm_id = ${firm} AND action LIKE 'month.%'`)).rows);
    expect((audit as { action: string }[]).filter((a) => a.action === 'month.unfiled')).toHaveLength(1);
  });

  it('lets an accountant mark only assigned SPs, and is filterable on the list', async () => {
    expect((await filing({ sp_ids: [spOpen], kind: 'INCOME_TAX', filed: true }, acc)).body).toEqual({ changed: 0 });
    expect((await rowOf(spOpen)).tax_filed).toBe(false);
    const res = await owner.call('POST', '/firm/overview/query', { first: 100, month: M, filter: { and: [{ tax_filed: { eq: true } }] } });
    expect(res.status).toBe(200);
    expect(res.body.items.map((r: Row) => r.id)).toEqual([spDone]);
  });

  it('rejects an empty or invalid request', async () => {
    expect((await filing({ sp_ids: [], kind: 'INCOME_TAX', filed: true })).status).toBe(400);
    expect((await filing({ sp_ids: [spDone], kind: 'SERVICE_FEE', filed: true })).status).toBe(400);
  });
});

describe('routine in one line and the month\'s progress (business 28.13.5, 28.13.6)', () => {
  type Summary = { groups: { group: string; count: number }[]; total: number; month: { period: string; total: number; buckets: Record<string, number>; ready_only: number } };
  it('counts entrepreneurs whose only task is "ready to send" as one task in the badges (AC-28.14, R-28.26)', async () => {
    const before = (await owner.call('GET', '/firm/action-items/summary')).body as Summary;
    const extra = [await h.fixtures.sp(firm, 'SP Rutina A'), await h.fixtures.sp(firm, 'SP Rutina B'), await h.fixtures.sp(firm, 'SP Rutina C')];
    for (const sp of extra) {
      await ready(sp);
      await statement(sp);
      await obligations(sp, addDays(todayIso(), 30));
    }
    await filing({ sp_ids: extra, kind: 'INCOME_TAX', filed: true });
    await filing({ sp_ids: extra, kind: 'CONTRIBUTIONS', filed: true });
    const items = (await owner.call('POST', '/firm/action-items/query', {})).body.items as { sp_id: string; code: string; group: string }[];
    for (const sp of extra) expect(items.filter((i) => i.sp_id === sp).map((i) => i.code)).toEqual(['ready_to_send']);
    const after = (await owner.call('GET', '/firm/action-items/summary')).body as Summary;
    expect(after.month.ready_only).toBe(before.month.ready_only + 3);
    const send = (s: Summary) => s.groups.find((g) => g.group === 'send')?.count ?? 0;
    const rows = items.filter((i) => i.group === 'send').length;
    // Every ready-only entrepreneur is one row in the list, but all of them together are one task in the badge.
    expect(send(after)).toBe(rows - after.month.ready_only + (after.month.ready_only > 0 ? 1 : 0));
  });

  it('splits the active entrepreneurs into buckets that add up, each matching the overview filter (AC-28.15, R-28.28)', async () => {
    const { month } = (await owner.call('GET', '/firm/action-items/summary')).body as Summary;
    expect(month.period).toBe(M);
    expect(Object.values(month.buckets).reduce((a, b) => a + b, 0)).toBe(month.total);
    const all = (await owner.call('POST', '/firm/overview/query', { first: 100, month: M })).body.items as (Row & { sp_status: string; bucket: string })[];
    expect(month.total).toBe(all.filter((r) => r.sp_status === 'ACTIVE').length);
    expect(month.buckets['ready']).toBeGreaterThanOrEqual(3);
    for (const [bucket, n] of Object.entries(month.buckets)) {
      const res = await owner.call('POST', '/firm/overview/query', { first: 100, month: M, filter: { and: [{ bucket: { in: [bucket] } }] } });
      expect(res.body.items.filter((r: { sp_status: string }) => r.sp_status === 'ACTIVE').length, bucket).toBe(n);
    }
    // "Čeka vas" is anyone with a task other than ready-to-send: they all have rows in the list.
    const listed = new Set(((await owner.call('POST', '/firm/action-items/query', {})).body.items as { sp_id: string }[]).map((i) => i.sp_id));
    for (const r of all.filter((x) => x.bucket === 'yours')) expect(listed.has(r.id), r.id).toBe(true);
  });
});
