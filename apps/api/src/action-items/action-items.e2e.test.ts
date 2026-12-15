import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { FakeEmailIntakeProvider } from '../email-intake/ports';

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
const summary = async (c = owner) => (await c.call('GET', '/firm/action-items/summary')).body as { groups: { group: string; count: number; severity: string }[]; total: number; waiting_others: number };
const items = async (c = owner, group?: string) => (await c.call('POST', '/firm/action-items/query', group ? { group } : {})).body.items as { id: string; source: string; group: string; severity: string; sp_id: string | null; count: number; title_key: string; link: { to: string; search: Record<string, string> } }[];
const count = (s: Awaited<ReturnType<typeof summary>>, group: string) => s.groups.find((g) => g.group === group)?.count ?? 0;
const sys = (fn: (tx: any) => Promise<any>): Promise<any> => h.t.db.runCrossFirm('test', fn);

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
    expect(s.groups.filter((g) => g.group !== 'account')).toEqual([{ group: 'send', count: 2, severity: 'danger' }]);
    const missing = await items(owner, 'send');
    expect(missing.map((r) => [r.source, r.sp_id, r.link.search['task']]).sort()).toEqual([['month', sp1, 'statement.upload'], ['month', sp2, 'statement.upload']].sort());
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
    expect(rows[0]).toMatchObject({ source: 'email_held', severity: 'warning', count: 1, link: { to: '/attention', search: { tab: 'email' } } });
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
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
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
    expect(late.every((r) => r.severity === 'danger' && r.title_key === 'attention.item.obligations_late')).toBe(true);
    expect(ownerRows.find((r) => r.source === 'over_limit')).toMatchObject({ sp_id: sp2, group: 'limit', severity: 'danger' });

    const accRows = await items(acc);
    expect(accRows.filter((r) => r.source === 'obligations_due').map((r) => r.sp_id)).toEqual([sp1]);
    expect(accRows.some((r) => r.source === 'over_limit')).toBe(false);
  });

  it('removes an obligation item once it is paid (AC-6.12)', async () => {
    await sys((tx) => tx.execute(sql`UPDATE obligation SET paid_amount = amount, status = 'PAID' WHERE sp_id = ${sp1}`));
    expect((await items(owner)).filter((r) => r.source === 'obligations_due').map((r) => r.sp_id)).toEqual([sp2]);
  });

  it('lists a supplier invoice still unpaid 15 days after its due date, and drops it once an expense pays it (business 12.3.3)', async () => {
    const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    const ids = { late: newId(), fresh: newId() };
    await sys(async (tx) => {
      await tx.insert(schema.supplierInvoice).values({ id: ids.late, firmId: firm, spId: sp1, supplierName: 'Dobavljač', number: 'D-1', invoiceDate: day(-40), receivedDate: day(-40), dueDate: day(-20), netAmount: '100.00', vatAmount: '0.00', vatDeductible: false, total: '100.00' });
      await tx.insert(schema.supplierInvoice).values({ id: ids.fresh, firmId: firm, spId: sp1, supplierName: 'Dobavljač', number: 'D-2', invoiceDate: day(-10), receivedDate: day(-10), dueDate: day(-10), netAmount: '50.00', vatAmount: '0.00', vatDeductible: false, total: '50.00' });
    });
    const row = (await items(owner)).find((r) => r.source === 'supplier_unpaid');
    expect(row).toMatchObject({ sp_id: sp1, group: 'deadlines', count: 1, link: { to: `/sp/${sp1}/receivables-book`, search: { tab: 'payables' } } });
    expect((await items(acc)).some((r) => r.source === 'supplier_unpaid')).toBe(true);
    await sys((tx) => tx.insert(schema.expense).values({ firmId: firm, spId: sp1, date: day(-1), title: 'Plaćanje D-1', amount: '100.00', currency: 'BAM', amountBam: '100.00', source: 'MANUAL', supplierInvoiceId: ids.late }));
    expect((await items(owner)).some((r) => r.source === 'supplier_unpaid')).toBe(false);
  });

  it('puts the most severe first and keeps summary and list in agreement', async () => {
    const rows = await items(owner);
    const rank = { danger: 3, warning: 2, info: 1 } as const;
    const ranks = rows.map((r) => rank[r.severity as keyof typeof rank]);
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
    const s = await summary(owner);
    expect(s.total).toBe(rows.reduce((n, r) => n + r.count, 0));
  });
});
