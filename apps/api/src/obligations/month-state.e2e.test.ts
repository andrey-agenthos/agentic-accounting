import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, newId, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { addDays, monthEnd, previousMonth, todayIso } from './months';

/**
 * The state of the month and what is open (business 6.2.1, tech 13.8): one computation read by the overview, the
 * panel and "Čeka vas", the filing marks, and the lifecycle from "Treba riješiti" to "Završeno".
 */
let h: Harness;
let firm: string, spDone: string, spOpen: string, spOther: string;
let owner: ReturnType<Harness['client']>, acc: ReturnType<Harness['client']>;
const M = previousMonth();
const yesterday = addDays(todayIso(), -1);
type Issue = { code: string; count: number; severity: string; blocks: boolean };
type Row = { id: string; state: string; issues: Issue[]; open_count: number; tax_filed: boolean; contributions_filed: boolean; late_count: number };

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

describe('what is open for the month (business 6.2.1)', () => {
  it('lists every reason, worst first, and counts the units the member has to do', async () => {
    let r = await rowOf(spOpen);
    expect(r.state).toBe('blocked');
    expect(codes(r)).toEqual(['contributions_unfiled', 'late', 'missing_data', 'missing_statement', 'no_contact', 'tax_unfiled']);
    expect(r.issues.find((i) => i.code === 'missing_statement')).toMatchObject({ severity: 'danger', blocks: true });
    expect(r.issues.find((i) => i.code === 'late')).toMatchObject({ count: 2, blocks: false });

    await statement(spOpen, [{ resolution: 'REVIEW' }, { resolution: 'REVIEW' }, { resolution: 'REVIEW', askSp: true }]);
    r = await rowOf(spOpen);
    expect(codes(r)).not.toContain('missing_statement');
    expect(r.issues.find((i) => i.code === 'open_lines')).toMatchObject({ count: 2, severity: 'warning' });
    expect(r.issues.find((i) => i.code === 'waiting_sp')).toMatchObject({ count: 1, severity: 'info' });
    // Forwarded lines are listed but are not the member's work (business 6.3.1).
    expect(r.open_count).toBe(r.issues.filter((i) => i.code !== 'waiting_sp').reduce((n, i) => n + i.count, 0));
    expect(r.issues.map((i) => i.severity)).toEqual([...r.issues.map((i) => i.severity)].sort((a, b) => ['danger', 'warning', 'info'].indexOf(a) - ['danger', 'warning', 'info'].indexOf(b)));
  });

  it('agrees with "Čeka vas" for the same SP and month (AC-6.25)', async () => {
    const r = await rowOf(spOpen);
    const items = (await owner.call('POST', '/firm/action-items/query', {})).body.items as { source: string; sp_id: string; id: string; count: number; group: string }[];
    const mine = items.filter((i) => i.sp_id === spOpen);
    const month = mine.filter((i) => i.source === 'month');
    expect(month.map((i) => i.id.split(':')[1]).sort()).toEqual(['contributions_unfiled', 'missing_data', 'no_contact', 'tax_unfiled']);
    expect(month.every((i) => i.id.endsWith(`:${M}`))).toBe(true);
    const issueUnits = (code: string) => r.issues.find((i) => i.code === code)?.count ?? 0;
    const lines = mine.filter((i) => i.source === 'lines').reduce((n, i) => n + i.count, 0);
    expect(lines).toBe(issueUnits('open_lines'));
    // Late obligations: the same `obligation` rows the overview counts (tech 13.8).
    expect(mine.find((i) => i.source === 'obligations_due')).toMatchObject({ count: issueUnits('late') });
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
    await ready(spOther);
    await statement(spOther);
    await obligations(spOther, addDays(todayIso(), 10));
    await notified(spOther);
    expect(await rowOf(spOther)).toMatchObject({ state: 'notified', late_count: 0 });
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
