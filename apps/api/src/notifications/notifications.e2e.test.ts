import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq as sqlEq, newId, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { NotificationsService } from './notifications.service';

let h: Harness;
let firmA: string, firmB: string;
let spA1: string, spA2: string;
let accId: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;
let service: NotificationsService;

beforeAll(async () => {
  h = await startHarness();
  service = h.app.get(NotificationsService, { strict: false });
  firmA = await h.fixtures.firm('Biro A');
  firmB = await h.fixtures.firm('Biro B');
  spA1 = await h.fixtures.sp(firmA, 'SP A1');
  spA2 = await h.fixtures.sp(firmA, 'SP A2');
  await h.fixtures.member(firmA, 'owner@a.test', 'OWNER');
  accId = await h.fixtures.member(firmA, 'acc@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firmA, spA1, accId);
  await h.fixtures.member(firmB, 'other@b.test', 'OWNER');
  await h.fixtures.spUser(firmA, spA1, 'sp@a.test');
  [owner, accountant, spUser, other] = [h.client(), h.client(), h.client(), h.client()];
  await Promise.all([owner.signIn('owner@a.test'), accountant.signIn('acc@a.test'), spUser.signIn('sp@a.test'), other.signIn('other@b.test')]);
});
afterAll(async () => { await h?.stop(); });

const inbox = async (c: typeof owner, body: Record<string, unknown> = {}) => (await c.call('POST', '/firm/notifications/query', { first: 100, ...body })).body.items as any[];
/** What is stored for a user's in-app inbox, whatever the API shows: firm members do not see the types "Čeka vas" covers (tech 13.5). */
const stored = async (email: string, status?: string) => (await h.t.db.runCrossFirm('test read', async (tx) => (await tx.execute(sql`
  SELECT n.type, n.severity, n.status, n.sp_id, n.title, n.body, n.params, n.due_date::text AS due_date FROM notification n JOIN "user" u ON u.id = n.recipient_user_id
  WHERE u.email = ${email} AND n.channel = 'IN_APP' ${status ? sql`AND n.status = ${status}` : sql``} ORDER BY n.created_at`)).rows)) as any[];
const due = (key: string, over: Record<string, unknown> = {}) => ({
  firmId: firmA, spId: spA1, type: 'obligation_due_soon' as const, dedupeKey: key, params: { obligation: 'Doprinosi 10/2026', due: '20.11.2026' }, dueDate: '2026-11-20', actionUrl: `/sp/${spA1}/dashboard`, ...over,
});

describe('engine', () => {
  it('writes one notification per event and recipient, to the assigned accountant only (AC-18.1)', async () => {
    await service.emit(due('contrib_due:sp1:2026-11:5'));
    await service.emit(due('contrib_due:sp1:2026-11:5'));
    const mine = await stored('acc@a.test');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ type: 'obligation_due_soon', severity: 'WARNING', status: 'UNREAD', sp_id: spA1, due_date: '2026-11-20' });
    expect(mine[0].title).toBe('Obaveza uskoro dospijeva');
    expect(mine[0].body).toContain('Doprinosi 10/2026');
    expect(mine[0].params).toMatchObject({ due: '20.11.2026' });
    expect(await stored('owner@a.test')).toEqual([]);
    // The SP has a login, so it is a recipient like a member (business 18.1).
    expect((await inbox(spUser)).map((n) => n.type)).toEqual(['obligation_due_soon']);
    // Another reminder day is another event.
    await service.emit(due('contrib_due:sp1:2026-11:2'));
    expect(await stored('acc@a.test')).toHaveLength(2);
  });

  it('closes the open reminders when the obligation is paid (AC-18.1)', async () => {
    expect(await service.resolve(firmA, 'contrib_due:sp1:2026-11:')).toBe(4);
    const rows = await stored('acc@a.test', 'DONE');
    expect(rows).toHaveLength(2);
    expect(await service.resolve(firmA, 'contrib_due:sp1:2026-11:')).toBe(0);
  });

  it('falls back to the owners when no accountant is assigned, and keeps SP users to their own SP', async () => {
    await service.emit({ firmId: firmA, spId: spA2, type: 'invoice_overdue', dedupeKey: 'inv-overdue:1', params: { number: '2026-001' } });
    expect((await inbox(owner)).map((n) => n.type)).toEqual(['invoice_overdue']);
    expect((await inbox(spUser)).some((n) => n.type === 'invoice_overdue')).toBe(false);
    expect((await inbox(other))).toEqual([]);
  });

  it('reaches an SP with a login in the app and by email, and an SP without one by email only', async () => {
    h.mail.outbox.length = 0;
    await service.emit({ firmId: firmA, spId: spA1, type: 'limit_exceeded', dedupeKey: 'limit:2026', params: { limit: '100000', date: '2026-03-01' } });
    // A (accountant), O (owner) and S (the SP user with a login): CRITICAL is always in-app.
    expect((await stored('acc@a.test')).some((n) => n.type === 'limit_exceeded')).toBe(true);
    expect((await stored('owner@a.test')).some((n) => n.type === 'limit_exceeded')).toBe(true);
    expect((await inbox(spUser)).map((n) => n.type)).toContain('limit_exceeded');
    expect(h.mail.outbox.map((m) => m.to).sort()).toEqual(['acc@a.test', 'owner@a.test', 'sp@a.test']);

    // spA2 has no login: its contact email gets the email, nothing in the app.
    await h.t.db.runCrossFirm('test fixture', (tx) => tx.update(schema.sp).set({ contactEmail: 'kontakt@sp2.test' }).where(sqlEq(schema.sp.id, spA2)));
    h.mail.outbox.length = 0;
    await service.emit({ firmId: firmA, spId: spA2, type: 'limit_exceeded', dedupeKey: 'limit:2026:sp2', params: { limit: '100000', date: '2026-03-01' } });
    expect(h.mail.outbox.map((m) => m.to)).toContain('kontakt@sp2.test');
    expect(h.mail.last('kontakt@sp2.test')?.subject).toBe('Limit je premašen');
  });
});

describe('preferences', () => {
  it('disabling the email stops the emails but not the in-app notification (AC-18.3)', async () => {
    const before = await owner.call('GET', '/firm/notifications/preferences');
    const row = before.body.items.find((i: any) => i.type === 'invoice_paid');
    expect(row).toMatchObject({ email: true, in_app: true, in_app_locked: false });
    const set = await accountant.call('PUT', '/firm/notifications/preferences', { items: [{ type: 'invoice_paid', email: false }] });
    expect(set.body.items.find((i: any) => i.type === 'invoice_paid')).toMatchObject({ email: false, in_app: true });
    h.mail.outbox.length = 0;
    await service.emit({ firmId: firmA, spId: spA1, type: 'invoice_paid', dedupeKey: 'paid:1', params: { number: '2026-007' } });
    expect(h.mail.outbox.filter((m) => m.to === 'acc@a.test')).toEqual([]);
    expect((await inbox(accountant)).some((n) => n.type === 'invoice_paid')).toBe(true);
  });

  it('keeps in-app on for critical types and can silence the in-app copy of others', async () => {
    const res = await accountant.call('PUT', '/firm/notifications/preferences', { items: [{ type: 'limit_exceeded', in_app: false }, { type: 'invoice_overdue', in_app: false }] });
    expect(res.body.items.find((i: any) => i.type === 'limit_exceeded')).toMatchObject({ in_app: true, in_app_locked: true });
    expect(res.body.items.find((i: any) => i.type === 'invoice_overdue')).toMatchObject({ in_app: false });
    await service.emit({ firmId: firmA, spId: spA1, type: 'invoice_overdue', dedupeKey: 'overdue:silenced', params: { number: '2026-009' } });
    expect((await inbox(accountant)).some((n) => n.params.number === '2026-009')).toBe(false);
  });
});

describe('the bell for firm members', () => {
  it('leaves out the types "Čeka vas" shows, in the list and the count, but not for an SP user', async () => {
    // The accountant has stored rows of hidden types (due soon, limit exceeded) and sees none of them in the bell.
    expect((await stored('acc@a.test')).some((n) => n.type === 'limit_exceeded')).toBe(true);
    const types = (await inbox(accountant)).map((n) => n.type);
    expect(types).not.toContain('limit_exceeded');
    expect(types).not.toContain('obligation_due_soon');
    expect(types).toContain('invoice_paid');
    const unread = (await accountant.call('GET', '/firm/notifications/unread')).body;
    expect(unread.critical).toBe(0);
    expect(unread.unread).toBe((await inbox(accountant)).filter((n) => n.status === 'UNREAD').length);
    // The SP user has no "Čeka vas": nothing is hidden.
    expect((await inbox(spUser)).map((n) => n.type)).toEqual(expect.arrayContaining(['limit_exceeded', 'obligation_due_soon']));
    expect((await spUser.call('GET', '/firm/notifications/unread')).body.critical).toBeGreaterThan(0);
  });
});

describe('inbox', () => {
  it('counts unread, marks read, done and dismissed, and only touches the caller\'s own rows', async () => {
    await service.emit({ firmId: firmA, type: 'salary_config_missing', dedupeKey: 'salary:2026', params: { year: '2026' } });
    const unread0 = (await owner.call('GET', '/firm/notifications/unread')).body;
    expect(unread0.unread).toBeGreaterThan(0);
    expect(unread0.critical).toBeGreaterThan(0);
    const [first] = await inbox(owner, { sort: [{ field: 'created_at', direction: 'asc' }] });
    const read = await owner.call('POST', '/firm/notifications/mark', { action: 'READ', ids: [first.id] });
    expect(read.body.unread).toBe(unread0.unread - 1);
    // Somebody else's id is silently ignored.
    const foreign = (await inbox(accountant))[0]!;
    await owner.call('POST', '/firm/notifications/mark', { action: 'DISMISS', ids: [foreign.id] });
    expect((await inbox(accountant)).some((n) => n.id === foreign.id)).toBe(true);
    const dismissed = await owner.call('POST', '/firm/notifications/mark', { action: 'DISMISS', ids: [first.id] });
    expect((await inbox(owner)).some((n) => n.id === first.id)).toBe(false);
    expect(dismissed.status).toBe(200);
    const all = await owner.call('POST', '/firm/notifications/mark', { action: 'READ' });
    expect(all.body.unread).toBe(0);
  });

  it('filters by severity and due date through the list compiler', async () => {
    const critical = await inbox(spUser, { filter: { and: [{ severity: { in: ['CRITICAL'] } }] } });
    expect(critical.length).toBeGreaterThan(0);
    expect(critical.every((n) => n.severity === 'CRITICAL')).toBe(true);
    const dated = await inbox(spUser, { filter: { and: [{ due_date: { gte: '2026-11-01' } }] } });
    expect(dated.every((n) => n.due_date !== null)).toBe(true);
  });
});

describe('digest', () => {
  it('sends one digest listing every SP with open review items (AC-18.2), once per day', async () => {
    await h.t.db.runCrossFirm('test fixture', async (tx) => {
      for (const [spId, count] of [[spA1, 2], [spA2, 1]] as const) {
        const uploadId = newId();
        await tx.insert(schema.statementUpload).values({ id: uploadId, firmId: firmA, spId, fileName: 'x.pdf', storageKey: `k/${uploadId}`, sizeBytes: 1, status: 'COMPLETED' });
        const statementId = newId();
        await tx.insert(schema.statement).values({
          id: statementId, firmId: firmA, spId, uploadId, fileName: 'x.pdf', accountNumber: '1', periodFrom: '2026-10-01', periodTo: '2026-10-31', currency: 'BAM',
          openingBalance: '0.00', closingBalance: '0.00', totalIn: '0.00', totalOut: '0.00',
        });
        for (let i = 0; i < count; i++) {
          await tx.insert(schema.statementLine).values({
            firmId: firmA, spId, statementId, rowIndex: i, postedAt: '2026-10-05', direction: 'IN', amount: '10.00', currency: 'BAM', fingerprint: `${spId}-${i}`, resolution: 'REVIEW',
          });
        }
      }
    });
    // Both SPs are the accountant's (assign the second one too); the digest is per accountant.
    await h.fixtures.assign(firmA, spA2, accId);
    h.mail.outbox.length = 0;
    expect(await service.runReviewDigest('2026-12-07')).toBe(1);
    const digest = h.mail.outbox.filter((m) => m.to === 'acc@a.test');
    expect(digest).toHaveLength(1);
    expect(digest[0]!.text).toContain('SP A1 (2)');
    expect(digest[0]!.text).toContain('SP A2 (1)');
    const row = (await stored('acc@a.test')).find((n) => n.type === 'review_items_waiting');
    expect(row.params).toMatchObject({ count: 3, sps: 2 });
    await service.runReviewDigest('2026-12-07');
    expect(h.mail.outbox.filter((m) => m.to === 'acc@a.test')).toHaveLength(1);
  });
});
