import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { FakeEmailIntakeProvider } from '../email-intake/ports';
import { isMonthTask, sendDayOf, severityAtRisk, severityFromDue, type AtRisk } from '@sp/contracts';
import { legalDues } from '../obligations/legal-dues';
import { addDays, previousMonth, todayIso } from '../obligations/months';

/** "Čeka vas" (business 6.3, tech 13): everything waiting for a person, read from its sources, scoped by role and assignment. */
const SECRET = 'vorxos-webhook-secret-for-tests';
let h: Harness;
let provider: FakeEmailIntakeProvider;
let firm: string, sp1: string, sp2: string, address: string;
let owner: ReturnType<Harness['client']>, acc: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>;

const sign = (raw: string) => {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex')}`;
};
const hold = async (from: string) => {
  const raw = JSON.stringify({
    id: `evt_${newId()}`, type: 'EMAIL_HELD', inbox_address: address,
    message: { id: `msg_${newId()}`, from, subject: 'Izvod', received_at: new Date().toISOString(), reason: 'UNVERIFIED_SENDER', attachments: [{ filename: 'izvod.pdf', size: 1000, outcome: null }] },
  });
  const res = await h.fastify.inject({ method: 'POST', url: '/api/webhooks/vorxos/email', payload: raw, headers: { 'content-type': 'application/json', 'x-vorxos-signature': sign(raw) } });
  expect(res.statusCode).toBe(200);
};
const summary = async (c = owner) => (await c.call('GET', '/firm/action-items/summary')).body as { groups: { group: string; count: number; severity: string; also_listed: number }[]; total: number; waiting_others: number };
type Item = { id: string; source: string; code: string; step: string | null; due: string | null; at_risk: AtRisk | null; group: string; severity: string; sp_id: string | null; count: number; title_key: string; link: { to: string; search: Record<string, string> } };
const items = async (c = owner, group?: string) => (await c.call('POST', '/firm/action-items/query', group ? { group } : {})).body.items as Item[];
/** What the missing-statement task of the working month is, by the clock of the test run (business 28.3: due the send day). */
const sendDay = sendDayOf(previousMonth(), 5);
/** No statement: the income tax is at risk on its legal date (business 28.13.3, R-28.19). */
const taxAtRisk = { kind: 'income_tax', due: legalDues(previousMonth()).income_tax } as const;
const sendSeverity = severityAtRisk(taxAtRisk, sendDay, todayIso(), 5);
const count = (s: Awaited<ReturnType<typeof summary>>, group: string) => s.groups.find((g) => g.group === group)?.count ?? 0;
const sys = (fn: (tx: any) => Promise<any>): Promise<any> => h.t.db.runCrossFirm('test', fn);
const yesterday = addDays(todayIso(), -1);

beforeAll(async () => {
  h = await startHarness({ env: { VORXOS_WEBHOOK_SECRET: SECRET } });
  provider = h.app.get(FakeEmailIntakeProvider);
  firm = await h.fixtures.firm('Biro Marić');
  sp1 = await h.fixtures.sp(firm, 'SP Jedan');
  sp2 = await h.fixtures.sp(firm, 'SP Dva');
  await h.fixtures.member(firm, 'owner@m.test', 'OWNER');
  const accId = await h.fixtures.member(firm, 'acc@m.test', 'ACCOUNTANT');
  await h.fixtures.assign(firm, sp1, accId);
  await h.fixtures.spUser(firm, sp1, 'sp@m.test');
  [owner, acc, spUser] = [h.client(), h.client(), h.client()];
  await owner.signIn('owner@m.test');
  await acc.signIn('acc@m.test');
  await spUser.signIn('sp@m.test');
  address = (await owner.call('GET', '/firm/email-intake')).body.address;
});
afterAll(async () => { await h?.stop(); });

describe('the hub', () => {
  it('is empty when nothing is open, and closed to SP users', async () => {
    const s = await summary();
    // The only open work of two fresh SPs: last month's statement (the overview's month check, tech 13.8).
    // Two tasks (rows), amber from the send day, red only after the legal date they put at risk (R-28.21).
    expect(s.groups.filter((g) => g.group !== 'account')).toEqual([{ group: 'send', count: 2, severity: sendSeverity, also_listed: 0 }]);
    const missing = await items(owner, 'send');
    expect(missing.map((r) => [r.source, r.sp_id, r.link.search['focus']]).sort()).toEqual([['month', sp1, 'missing_statement'], ['month', sp2, 'missing_statement']].sort());
    expect(missing[0]).toMatchObject({
      code: 'missing_statement', step: 'prepare', due: taxAtRisk.due, at_risk: taxAtRisk, amount: '0.00', amount_partial: true, title_key: 'task.missing_statement.title',
    });
    expect(s.waiting_others).toBe(0);
    expect(await items(owner, 'email')).toEqual([]);
    expect((await spUser.call('GET', '/firm/action-items/summary')).status).toBe(403);
  });

  it('shows held mail as one unit each, and an approved one is gone (AC-6.8)', async () => {
    await hold('ana@primjernet.ba');
    await hold('marko@primjernet.ba');
    const s = await summary();
    expect(count(s, 'email')).toBe(2);
    expect(s.total).toBeGreaterThanOrEqual(2);
    const rows = await items(owner, 'email');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ source: 'email_held', code: 'email_held', step: null, due: null, severity: 'info', count: 1, link: { to: '/attention', search: { tab: 'email' } } });
    const msg = (await owner.call('POST', '/firm/email-messages/query', { first: 10 })).body.items.find((m: { from_address: string }) => m.from_address === 'ana@primjernet.ba');
    expect((await owner.call('POST', `/firm/email-messages/${msg.id}/approve-once`)).status).toBe(200);
    expect(count(await summary(), 'email')).toBe(1);
    void provider;
  });

  it('shows the firm-account group to the owner only (AC-6.9)', async () => {
    const own = await summary(owner);
    const accountant = await summary(acc);
    expect(count(accountant, 'account')).toBe(0);
    expect(count(accountant, 'email')).toBe(1);
    // Whatever the owner has in "account" never reaches the accountant's rows.
    expect((await items(acc)).every((r) => r.group !== 'account')).toBe(true);
    expect(own.total).toBeGreaterThanOrEqual(accountant.total);
  });

  it('counts an unpaid, overdue obligation and an SP over the limit, only for SPs the accountant is assigned to', async () => {
    await sys(async (tx) => {
      for (const spId of [sp1, sp2]) {
        // The `obligation` table: the one the overview counts and the panel pays (tech 13.8).
        await tx.insert(schema.obligation).values({ id: newId(), firmId: firm, spId, kind: 'CONTRIBUTIONS', period: '2026-10', amount: '509.74', dueDate: yesterday });
      }
      await tx.execute(sql`UPDATE sp SET over_limit_since = '2026-11-02' WHERE id = ${sp2}`);
    });
    const ownerRows = await items(owner);
    const late = ownerRows.filter((r) => r.source === 'obligations_due');
    expect(late.map((r) => r.sp_id).sort()).toEqual([sp1, sp2].sort());
    // One task for late and due soon alike: the deadline says which (business 28.5.2); red because it is past.
    expect(late.every((r) => r.severity === 'danger' && r.title_key === 'task.obligations_due.title' && r.code === 'obligations_due' && r.step === 'pay' && r.due === yesterday)).toBe(true);
    // No deadline, so no red: the limit is a notice, not a late task.
    expect(ownerRows.find((r) => r.source === 'over_limit')).toMatchObject({ sp_id: sp2, group: 'limit', step: 'limit', due: null, severity: 'info' });

    const accRows = await items(acc);
    expect(accRows.filter((r) => r.source === 'obligations_due').map((r) => r.sp_id)).toEqual([sp1]);
    expect(accRows.some((r) => r.source === 'over_limit')).toBe(false);
  });

  it('removes an obligation item once it is paid (AC-6.12)', async () => {
    await sys((tx) => tx.execute(sql`UPDATE obligation SET paid_amount = amount, status = 'PAID' WHERE sp_id = ${sp1}`));
    expect((await items(owner)).filter((r) => r.source === 'obligations_due').map((r) => r.sp_id)).toEqual([sp2]);
  });

  it('puts the earliest deadline first, none last, and counts rows (not units) in the month groups', async () => {
    const rows = await items(owner);
    const key = (r: Item) => r.due ?? '9999-12-31';
    expect(rows.map(key)).toEqual([...rows.map(key)].sort());
    const s = await summary(owner);
    const lineGroups = ['confirm', 'duplicates', 'missing'];
    const units = rows.reduce((n, r) => n + (lineGroups.includes(r.group) ? r.count : 1), 0);
    const openLinesTasks = rows.filter((r) => r.code === 'open_lines').length;
    // Tab badges keep every row; the total leaves out the Priprema `open_lines` tasks, whose lines "Stavke" already counts (business 28.11).
    expect(s.groups.reduce((n, g) => n + g.count, 0)).toBe(units);
    expect(s.groups.reduce((n, g) => n + g.also_listed, 0)).toBe(openLinesTasks);
    expect(s.total).toBe(units - openLinesTasks);
  });

  it('never sets a severity by hand: it is the deadline that says it (tech 13.9)', async () => {
    // Priprema and Slanje take their tone from the legal date at risk and the send day (R-28.21), the rest from their deadline.
    for (const r of await items(owner)) {
      const failed = r.code === 'send_failed';
      const expected = isMonthTask(r.code) && (r.step === 'prepare' || r.step === 'send')
        ? severityAtRisk(r.at_risk, sendDay, todayIso(), 5, failed)
        : severityFromDue(r.due, todayIso(), 5, failed);
      expect(r.severity, r.id).toBe(expected);
    }
    expect((await items(owner)).filter((r) => r.title_key.startsWith('attention.item.'))).toEqual([]);
  });
});
