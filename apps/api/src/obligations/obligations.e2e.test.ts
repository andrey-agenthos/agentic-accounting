import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, newId, schema, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { InProcessJobs, cronMatches } from './jobs';
import { addDays, currentMonth, monthEnd, previousMonth, todayIso } from './months';
import { EmailRunService } from './email-run.service';
import { ObligationsService } from './obligations.service';
import { JOBS } from './ports';

let h: Harness;
let jobs: InProcessJobs;
let firmA: string, firmB: string, spA1: string, spA2: string, spA3: string, spB1: string, accId: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;
const M = previousMonth();
const THIS = currentMonth();
const today = todayIso();
let entrySeq = 0;

const income = (spId: string, firmId: string, postedAt: string, total: string) =>
  h.t.db.runCrossFirm('test fixture', (tx) => tx.insert(schema.incomeEntry).values({
    firmId, spId, year: Number(postedAt.slice(0, 4)), entryNumber: ++entrySeq, postedAt, description: 'Prihod', services: total, total, source: 'MANUAL',
  }));
const expense = (spId: string, firmId: string, date: string, amount: string) =>
  h.t.db.runCrossFirm('test fixture', (tx) => tx.insert(schema.expense).values({ firmId, spId, date, title: 'Trošak', amount, currency: 'BAM', amountBam: amount, source: 'MANUAL' }));
const statement = (spId: string, firmId: string, periodTo: string, lines: ('REVIEW' | 'AUTO')[] = []) =>
  h.t.db.runCrossFirm('test fixture', async (tx) => {
    const uploadId = newId();
    await tx.insert(schema.statementUpload).values({ id: uploadId, firmId, spId, fileName: 'x.pdf', storageKey: `k/${uploadId}`, sizeBytes: 1, status: 'COMPLETED' });
    const statementId = newId();
    await tx.insert(schema.statement).values({
      id: statementId, firmId, spId, uploadId, fileName: 'x.pdf', accountNumber: '1', periodFrom: `${periodTo.slice(0, 7)}-01`, periodTo, currency: 'BAM',
      openingBalance: '0.00', closingBalance: '0.00', totalIn: '0.00', totalOut: '0.00',
    });
    for (const [i, resolution] of lines.entries()) {
      await tx.insert(schema.statementLine).values({ firmId, spId, statementId, rowIndex: i, postedAt: periodTo, direction: 'IN', amount: '10.00', currency: 'BAM', fingerprint: `${statementId}-${i}`, resolution });
    }
  });

/** What the taxes slice needs before it calculates anything for an SP (business 05 step 1). */
const TAX_DATA = { registrationDate: '2020-01-01', activityType: 'PRIMARY', jib: '4400000000001', address: 'Ulica 1', city: 'Banja Luka', phone: '051123456' } as const;

const rows = async (c: typeof owner, month = M, body: Record<string, unknown> = {}) => (await c.call('POST', '/firm/overview/query', { first: 100, month, ...body })).body;
const rowOf = async (spId: string, month = M) => (await rows(owner, month)).items.find((r: { id: string }) => r.id === spId);
/** What is stored for a user's in-app inbox. The bell hides the types "Čeka vas" shows from firm members (tech 13.5), so these are read from the table. */
const stored = async (email: string) => (await h.t.db.runCrossFirm('test read', async (tx) => (await tx.execute(sql`
  SELECT n.type, n.params FROM notification n JOIN "user" u ON u.id = n.recipient_user_id
  WHERE u.email = ${email} AND n.channel = 'IN_APP' ORDER BY n.created_at`)).rows)) as { type: string; params: Record<string, string> }[];
const generate = (c: typeof owner = owner, month = M) => c.call('POST', '/firm/obligations/generate', { month });
const start = (body: Record<string, unknown> = {}, c: typeof owner = owner) => c.call('POST', '/firm/email-run', { month: M, ...body });
const status = async () => (await owner.call('POST', '/firm/email-run/status', { month: M })).body;
const oblOf = async (spId: string, month = M) => (await owner.call('POST', `/sp/${spId}/obligations/query`, { month })).body.items as { id: string; kind: string; amount: string; status: string; version: number; remaining: string }[];

beforeAll(async () => {
  h = await startHarness();
  jobs = h.app.get(JOBS, { strict: false }) as InProcessJobs;
  firmA = await h.fixtures.firm('Biro A');
  firmB = await h.fixtures.firm('Biro B');
  [spA1, spA2, spA3] = [await h.fixtures.sp(firmA, 'SP A1'), await h.fixtures.sp(firmA, 'SP A2'), await h.fixtures.sp(firmA, 'SP A3')];
  spB1 = await h.fixtures.sp(firmB, 'SP B1');
  await h.fixtures.member(firmA, 'owner@a.test', 'OWNER');
  accId = await h.fixtures.member(firmA, 'acc@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firmA, spA1, accId);
  await h.fixtures.member(firmB, 'other@b.test', 'OWNER');
  await h.fixtures.spUser(firmA, spA1, 'sp@a.test');
  [owner, accountant, spUser, other] = [h.client(), h.client(), h.client(), h.client()];
  await owner.signIn('owner@a.test');
  await accountant.signIn('acc@a.test');
  await spUser.signIn('sp@a.test');
  await other.signIn('other@b.test');
  await h.t.db.runCrossFirm('test fixture', async (tx) => {
    await tx.update(schema.sp).set({ contactEmail: 'sp1@x.test', jmbg: '0101990100001', municipality: 'Banja Luka', monthlyFee: '50.00', ownerName: 'Petar Petrović', ...TAX_DATA }).where(eq(schema.sp.id, spA1));
    await tx.update(schema.sp).set({ monthlyFee: '30.00' }).where(eq(schema.sp.id, spA2));
  });
  await income(spA1, firmA, `${M}-10`, '1000.00');
  await expense(spA1, firmA, `${M}-12`, '200.00');
  await statement(spA1, firmA, monthEnd(M));
  await statement(spA2, firmA, monthEnd(M), ['REVIEW']);
});
afterAll(async () => { await h?.stop(); });

describe('access', () => {
  it('needs a session; an SP user has no firm-level overview; another firm sees nothing of ours', async () => {
    expect((await h.client().call('POST', '/firm/overview/query', { first: 1, month: M })).status).toBe(401);
    expect((await spUser.call('POST', '/firm/overview/query', { first: 1, month: M })).status).toBe(403);
    expect((await rows(other)).items.map((r: { id: string }) => r.id)).toEqual([spB1]);
    expect((await other.call('POST', `/sp/${spA1}/dashboard`, {})).status).toBe(404);
  });
  it('an accountant sees assigned SPs only (AC-6.3); an owner sees all', async () => {
    expect((await rows(accountant)).items.map((r: { id: string }) => r.id)).toEqual([spA1]);
    expect((await rows(owner)).items.map((r: { id: string }) => r.id).sort()).toEqual([spA1, spA2, spA3].sort());
    expect((await accountant.call('POST', `/sp/${spA2}/obligations/query`, {})).status).toBe(403);
  });
  it('rejects a malformed month', async () => {
    expect((await owner.call('POST', '/firm/overview/query', { first: 1, month: '2026-13' })).status).toBe(400);
  });
});

describe('obligations generation and the overview', () => {
  it('creates tax, contribution and fee charges once per SP, month and kind (idempotent)', async () => {
    const first = await generate();
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ created: 4, updated: 0, sps: 3 }); // A1: tax, contributions, fee; A2: fee; A3 has no data and no fee
    expect((await generate()).body).toMatchObject({ created: 0, updated: 0 });
    const list = await oblOf(spA1);
    // Real figures of the taxes slice (business 02, 15): 1000.00 income falls in the first bracket, 600 * 1000 / 30000 = 20.00;
    // PRIMARY contributions of 2026 are 304.20 + 167.72 + 9.87 + 27.95 = 509.74.
    expect(list.map((o) => [o.kind, o.amount]).sort()).toEqual([['CONTRIBUTIONS', '509.74'], ['INCOME_TAX', '20.00'], ['SERVICE_FEE', '50.00']]);
  });

  it('answers every column from the same sources, and the footer equals the sum of the rows (AC-6.2)', async () => {
    const r = await rowOf(spA1);
    expect(r).toMatchObject({
      income: '1000.00', expenses: '200.00', difference: '800.00', income_tax: '20.00', service_fee: '50.00', contributions: '509.74',
      total_due: '579.74', arrears: '0.00', statements_ok: true, statements_through: monthEnd(M), review_count: 0, readiness: 'READY', state: 'ready', email_status: 'NOT_SENT',
      limit_ytd: expect.any(String), income_tax_status: 'OPEN',
    });
    const a2 = await rowOf(spA2);
    expect(a2).toMatchObject({ review_count: 1, state: 'blocked', total_due: '30.00', readiness: 'NO_EMAIL' });
    // Business 6.2.1: every reason is listed, not only the first; no contact blocks, the open line too (unless allowed).
    expect(a2.issues.map((i: { code: string }) => i.code)).toEqual(expect.arrayContaining(['missing_data', 'open_lines']));
    expect(a2.issues.find((i: { code: string }) => i.code === 'missing_data')?.params.missing).toContain('contact');
    // Counts are tasks (rows), not units (business 28.5).
    expect(a2.open_count).toBe(a2.issues.length);
    expect(await rowOf(spA3)).toMatchObject({ total_due: '0.00', state: 'blocked', readiness: 'NOTHING_TO_PAY' });
    expect((await rowOf(spA3)).issues[0]).toMatchObject({ code: 'missing_statement', step: 'prepare', severity: 'danger' });
    const all = await rows(owner, M, { aggregates: { total_due: 'sum', income: 'sum' }, include_total: true });
    expect(all.total).toBe(3);
    expect(all.aggregates.total_due.BAM).toBe('609.74');
    const filtered = await rows(owner, M, { filter: { and: [{ readiness: { in: ['READY'] } }] }, aggregates: { total_due: 'sum' } });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.aggregates.total_due.BAM).toBe('579.74');
  });

  it('adds earlier unpaid charges to the total as arrears', async () => {
    await generate(owner, addMonthsOf(M, -1));
    const r = await rowOf(spA2);
    expect(r.arrears).toBe('30.00');
    expect(r.total_due).toBe('60.00');
    // The earlier month is not touched by "month M" figures.
    expect(r.service_fee).toBe('30.00');
  });

  it('recalculates open charges when the book changes, and never touches a paid one', async () => {
    // Income tax follows the income, not the expenses: 2000.00 -> 40.00 (the unpaid contributions do not move).
    await expense(spA1, firmA, `${M}-13`, '100.00');
    expect((await generate()).body).toMatchObject({ created: 0, updated: 0 });
    await income(spA1, firmA, `${M}-13`, '1000.00');
    expect((await generate()).body).toMatchObject({ created: 0, updated: 1 });
    expect((await oblOf(spA1)).find((o) => o.kind === 'INCOME_TAX')!.amount).toBe('40.00');
    await income(spA1, firmA, `${M}-14`, '1000.00'); // 3000.00 -> 60.00; paid below, so it must stay
    const tax = (await oblOf(spA1)).find((o) => o.kind === 'INCOME_TAX')!;
    expect((await owner.call('POST', `/sp/${spA1}/obligations/${tax.id}/pay`, { paid_on: today, expected_version: tax.version })).body.status).toBe('PAID');
    expect((await generate()).body.updated).toBe(0);
    expect((await oblOf(spA1)).find((o) => o.kind === 'INCOME_TAX')!.amount).toBe('40.00');
  });
});

describe('payment and waiving', () => {
  it('marks a charge paid partly and then fully, with optimistic concurrency', async () => {
    const fee = (await oblOf(spA1)).find((o) => o.kind === 'SERVICE_FEE')!;
    const part = await accountant.call('POST', `/sp/${spA1}/obligations/${fee.id}/pay`, { paid_on: today, amount: '20.00', expected_version: fee.version });
    expect(part.body).toMatchObject({ status: 'PAID_PARTLY', paid_amount: '20.00', remaining: '30.00', paid_via: 'MANUAL' });
    expect((await accountant.call('POST', `/sp/${spA1}/obligations/${fee.id}/pay`, { paid_on: today, expected_version: fee.version })).status).toBe(409);
    expect((await accountant.call('POST', `/sp/${spA1}/obligations/${fee.id}/pay`, { paid_on: today, amount: '99.00', expected_version: part.body.version })).status).toBe(400);
    const full = await accountant.call('POST', `/sp/${spA1}/obligations/${fee.id}/pay`, { paid_on: today, expected_version: part.body.version });
    expect(full.body).toMatchObject({ status: 'PAID', remaining: '0.00' });
    expect((await accountant.call('POST', `/sp/${spA1}/obligations/${fee.id}/pay`, { paid_on: today, expected_version: full.body.version })).status).toBe(409);
    const r = await rowOf(spA1);
    // What remains: this month's contributions and last month's fee and contributions (arrears 50.00 + 509.74).
    expect(r).toMatchObject({ service_fee_status: 'PAID', income_tax_status: 'PAID', total_due: '1069.48', arrears: '559.74', readiness: 'READY' });
  });

  it('undoes a manual payment back to OPEN, and refuses an open or waived charge', async () => {
    const tax = (await oblOf(spA1)).find((o) => o.kind === 'CONTRIBUTIONS' && o.status === 'OPEN')!;
    expect((await accountant.call('POST', `/sp/${spA1}/obligations/${tax.id}/unpay`, { expected_version: tax.version })).status).toBe(409);
    const paid = await accountant.call('POST', `/sp/${spA1}/obligations/${tax.id}/pay`, { paid_on: today, expected_version: tax.version });
    expect(paid.body.status).toBe('PAID');
    expect((await accountant.call('POST', `/sp/${spA1}/obligations/${tax.id}/unpay`, { expected_version: tax.version })).status).toBe(409);
    const back = await accountant.call('POST', `/sp/${spA1}/obligations/${tax.id}/unpay`, { expected_version: paid.body.version });
    expect(back.body).toMatchObject({ status: 'OPEN', paid_amount: '0.00', remaining: tax.amount, paid_on: null, paid_via: null });
    expect((await spUser.call('POST', `/sp/${spA1}/obligations/${tax.id}/unpay`, { expected_version: back.body.version })).status).toBe(403);
  });

  it('only an owner waives, with a reason; an SP user cannot change anything', async () => {
    const fee = (await oblOf(spA2)).find((o) => o.kind === 'SERVICE_FEE')!;
    expect((await accountant.call('POST', `/sp/${spA2}/obligations/${fee.id}/waive`, { reason: 'x', expected_version: fee.version })).status).toBe(403);
    expect((await owner.call('POST', `/sp/${spA2}/obligations/${fee.id}/waive`, { reason: '', expected_version: fee.version })).status).toBe(400);
    const w = await owner.call('POST', `/sp/${spA2}/obligations/${fee.id}/waive`, { reason: 'Prvi mjesec besplatno', expected_version: fee.version });
    expect(w.body).toMatchObject({ status: 'WAIVED', waived_reason: 'Prvi mjesec besplatno', remaining: '0.00' });
    expect((await rowOf(spA2)).total_due).toBe('30.00');
    const mine = (await oblOf(spA1)).find((o) => o.kind === 'INCOME_TAX')!;
    expect((await spUser.call('POST', `/sp/${spA1}/obligations/${mine.id}/pay`, { paid_on: today, expected_version: mine.version })).status).toBe(403);
    expect((await spUser.call('POST', `/sp/${spA1}/obligations/query`, {})).status).toBe(200);
  });
});

describe('service fee schedule', () => {
  it('keeps dated history and charges the fee valid for the month (business 8.1)', async () => {
    const m3 = addMonthsOf(M, -3);
    expect((await accountant.call('PUT', `/sp/${spA3}/fee-schedule`, { amount: '40.00', valid_from_month: m3 })).status).toBe(403);
    await owner.call('PUT', `/sp/${spA3}/fee-schedule`, { amount: '40.00', valid_from_month: m3 });
    const res = await owner.call('PUT', `/sp/${spA3}/fee-schedule`, { amount: '55.00', valid_from_month: M });
    expect(res.body.items.map((i: { amount: string; valid_from_month: string; valid_to_month: string | null }) => [i.amount, i.valid_from_month, i.valid_to_month])).toEqual([
      ['55.00', M, null], ['40.00', m3, addMonthsOf(M, -1)],
    ]);
    await generate(owner, addMonthsOf(M, -2));
    await generate();
    expect((await oblOf(spA3, addMonthsOf(M, -2)))[0]).toMatchObject({ kind: 'SERVICE_FEE', amount: '40.00' });
    expect((await oblOf(spA3))[0]).toMatchObject({ kind: 'SERVICE_FEE', amount: '55.00' });
    const report = await owner.call('POST', '/firm/fees/report', { month: M });
    expect(report.body.items.map((i: { sp_name: string }) => i.sp_name)).toContain('SP A3');
    expect(Number(report.body.charged)).toBeGreaterThan(0);
    expect((await accountant.call('POST', '/firm/fees/report', { month: M })).body.items.every((i: { sp_name: string }) => i.sp_name === 'SP A1')).toBe(true);
  });
});

describe('the email run', () => {
  it('previews the exact email and lists readiness reasons', async () => {
    const fresh = await h.fixtures.sp(firmA, 'SP A4');
    await h.t.db.runCrossFirm('test fixture', (tx) => tx.update(schema.sp).set({ contactEmail: 'sp4@x.test', jmbg: '1', municipality: 'Doboj', monthlyFee: '25.00', ownerName: 'Ana Anić', ...TAX_DATA, jib: '4400000000004' }).where(eq(schema.sp.id, fresh)));
    await statement(fresh, firmA, monthEnd(M));
    await income(fresh, firmA, `${M}-05`, '500.00');
    await generate();
    const ready = await owner.call('POST', '/firm/email-run/readiness', { first: 100, month: M });
    const byId = new Map<string, { readiness: string }>(ready.body.items.map((r: { id: string; readiness: string }) => [r.id, r]));
    expect(byId.get(fresh)!.readiness).toBe('READY');
    expect(byId.get(spA2)!.readiness).toBe('NO_EMAIL');
    const p = await owner.call('POST', `/sp/${fresh}/email-run/preview`, { month: M });
    expect(p.status).toBe(200);
    expect(p.body.to).toEqual(['sp4@x.test']);
    expect(p.body.total).toBe('544.74'); // tax 10.00 (500.00 income) + contributions 509.74 + fee 25.00
    expect(p.body.subject).toContain('544,74 KM');
    expect(p.body.text).toContain('Ana');
    expect(p.body.text).toContain('Porez na dohodak');
    expect(p.body.text).toContain('Naknada biroa');
    expect(p.body.text).toContain('Doprinosi');
    expect(p.body.lines).toHaveLength(3);
    // The obligations are a table (one row each, a total row), as in the HTML email.
    const tbl = p.body.blocks.find((b: { table?: unknown }) => 'table' in b).table;
    expect(tbl.rows).toHaveLength(3);
    expect(tbl.foot.at(-1)).toBe('544,74 KM');
    // No slips without the SP's tax data: the preview names what is missing instead of attaching an incomplete file.
    expect(p.body.attachments).toEqual([]);
    expect(p.body.attachments_missing.length).toBeGreaterThan(0);
    expect((await other.call('POST', `/sp/${fresh}/email-run/preview`, { month: M })).status).toBe(404);
    (globalThis as { __fresh?: string }).__fresh = fresh;
  });

  it('sends to every ready SP, skips the others, and shows the result (AC-8.1, AC-8.2)', async () => {
    const fresh = (globalThis as { __fresh?: string }).__fresh!;
    expect((await spUser.call('POST', '/firm/email-run', { month: M })).status).toBe(403);
    // The firm's logo heads the email it sends to its SPs (sent inline as cid:firm-logo).
    const png = readFileSync(new URL('../../../web/public/brand/tabula-logo-email.png', import.meta.url));
    const fs0 = (await owner.call('GET', '/firm/settings')).body;
    const put = await owner.call('PUT', '/firm/settings', {
      name: fs0.name, fee_due_day: fs0.fee_due_day, fee_charge_mode: fs0.fee_charge_mode, expected_version: fs0.version,
      logo: `data:image/png;base64,${png.toString('base64')}`,
    });
    expect(put.status).toBe(200);
    expect(put.body.logo).toMatch(/^data:image\/png;base64,/);
    h.mail.outbox.length = 0;
    const res = await start();
    expect(res.status).toBe(200);
    // SP A1 (tax and last month's fee) and SP A4 are ready; SP A2 has no email and SP A3 owes nothing.
    expect(res.body.queued).toBe(2);
    expect(res.body.skipped).toBeGreaterThanOrEqual(2);
    await jobs.idle();
    expect(h.mail.outbox.map((m) => m.to).sort()).toEqual(['sp1@x.test', 'sp4@x.test']);
    expect(h.mail.outbox.find((m) => m.to === 'sp4@x.test')!.text).toMatch(/Ukupno za uplatu\s+544,74 KM/);
    expect(h.mail.outbox.find((m) => m.to === 'sp4@x.test')!.html).toContain('<tfoot');
    expect(h.mail.outbox.find((m) => m.to === 'sp4@x.test')!.html).toContain('src="cid:firm-logo"');
    expect(h.mail.outbox.find((m) => m.to === 'sp4@x.test')!.attachments?.[0]).toMatchObject({ contentId: 'firm-logo', contentType: 'image/png' });
    const s = await status();
    expect(s).toMatchObject({ queued: 0, sent: 2, failed: 0 });
    expect(s.items.find((i: { sp_id: string }) => i.sp_id === fresh)).toMatchObject({ status: 'SENT', attempts: 1 });
    const sent = await rowOf(fresh);
    // Notified is not the end of a month (business 6.2.1): it waits for payment, or is late.
    expect(sent).toMatchObject({ email_status: 'SENT', readiness: 'ALREADY_SENT', state: sent.late_count > 0 ? 'late' : 'notified' });
    // AC-8.4: nothing goes out twice without "pošalji ponovo".
    h.mail.outbox.length = 0;
    expect((await start()).body.queued).toBe(0);
    await jobs.idle();
    expect(h.mail.outbox).toHaveLength(0);
    // AC-8.3: the amounts of the email, the overview and the preview are one source.
    const row = await rowOf(fresh);
    expect(row.total_due).toBe('544.74');
  });

  it('resends on request, and a corrected email follows a change after sending (business 8.4)', async () => {
    const fresh = (globalThis as { __fresh?: string }).__fresh!;
    h.mail.outbox.length = 0;
    expect((await start({ sp_ids: [fresh], resend: true })).body.queued).toBe(1);
    await jobs.idle();
    expect(h.mail.outbox).toHaveLength(1);
    await income(fresh, firmA, `${M}-20`, '500.00'); // 1000.00 income -> tax 20.00 instead of 10.00
    await generate();
    const changed = await rowOf(fresh);
    expect(changed).toMatchObject({ changed_after_send: true, readiness: 'READY', state: 'ready' });
    const notices = await owner.call('POST', '/firm/notifications/query', { first: 50 });
    expect(notices.body.items.some((n: { type: string }) => n.type === 'obligation_changed_after_email')).toBe(true);
    h.mail.outbox.length = 0;
    expect((await start()).body.queued).toBe(1);
    await jobs.idle();
    expect(h.mail.outbox[0]!.subject).toContain('Ispravka obaveza');
    expect((await rowOf(fresh)).changed_after_send).toBe(false);
  });

  it('retries a failing transport with backoff, then marks the email failed, notifies and retries on request', async () => {
    const fresh = (globalThis as { __fresh?: string }).__fresh!;
    const original = h.mail.send.bind(h.mail);
    let failures = 1;
    h.mail.send = async (m) => { if (failures > 0) { failures--; throw new Error('provider down'); } return original(m); };
    h.mail.outbox.length = 0;
    await start({ sp_ids: [fresh], resend: true });
    await jobs.idle();
    expect(h.mail.outbox).toHaveLength(1);
    expect((await status()).items.find((i: { sp_id: string }) => i.sp_id === fresh)).toMatchObject({ status: 'SENT', attempts: 2 });

    failures = 1000;
    await start({ sp_ids: [fresh], resend: true });
    await jobs.idle();
    const failed = await status();
    expect(failed).toMatchObject({ failed: 1, sent: 1 });
    expect(failed.items.find((i: { sp_id: string }) => i.sp_id === fresh)).toMatchObject({ status: 'FAILED', attempts: 8, last_error: 'provider down' });
    expect(await rowOf(fresh)).toMatchObject({ email_status: 'FAILED' });
    expect((await stored('owner@a.test')).some((n) => n.type === 'obligations_email_failed' && n.params.sp === 'SP A4')).toBe(true);

    failures = 0;
    h.mail.outbox.length = 0;
    expect((await owner.call('POST', '/firm/email-run/retry', { month: M })).body.queued).toBe(1);
    await jobs.idle();
    expect(h.mail.outbox).toHaveLength(1);
    expect(await status()).toMatchObject({ sent: 2, failed: 0 });
    h.mail.send = original;
  });

  it('attaches the month\'s slips and forms once the SP data is complete (business 8.3)', async () => {
    const fresh = (globalThis as { __fresh?: string }).__fresh!;
    await h.t.db.runCrossFirm('test fixture', async (tx) => {
      await tx.update(schema.sp).set({ jib: '4400000000004', jmbg: '0101990710008', address: 'Ulica 1', city: 'Banja Luka', municipality: '014 Banja Luka' }).where(eq(schema.sp.id, fresh));
      await tx.insert(schema.spSettings).values({ firmId: firmA, spId: fresh, treasuryAccount: '555-000-08053684-17' })
        .onConflictDoUpdate({ target: schema.spSettings.spId, set: { treasuryAccount: '555-000-08053684-17' } });
    });
    const p = await owner.call('POST', `/sp/${fresh}/email-run/preview`, { month: M });
    expect(p.body.attachments_missing).toEqual([]);
    // Slips, the 1002 (contributions) as PDF and XML, the 1007 (income tax) as PDF.
    const names = [`Uplatnice_SP_A4_${M}.pdf`, `Obrazac_1002_${M}.pdf`, `Obrazac_1002_${M}.xml`, `Obrazac_1007_${M}.pdf`];
    expect(p.body.attachments.map((a: { filename: string }) => a.filename)).toEqual(names);
    for (const a of p.body.attachments as { content_type: string; data_base64: string }[]) {
      const head = Buffer.from(a.data_base64, 'base64').subarray(0, 5).toString();
      expect(head).toBe(a.content_type === 'application/xml' ? '<?xml' : '%PDF-');
    }
    // A preview is not a filed form: nothing is recorded as generated.
    expect(await h.t.db.runCrossFirm('test fixture', (tx) => tx.select().from(schema.generatedDocument).where(eq(schema.generatedDocument.spId, fresh)))).toHaveLength(0);
    // The email itself carries the same file.
    h.mail.outbox.length = 0;
    expect((await start({ sp_ids: [fresh], resend: true })).body.queued).toBe(1);
    await jobs.idle();
    expect(h.mail.outbox[0]!.attachments?.filter((a) => !a.contentId).map((a) => a.filename)).toEqual(names);
  });
});

describe('jobs', () => {
  it('matches cron in the firm time zone', () => {
    expect(cronMatches('0 1 1 * *', 'Europe/Sarajevo', new Date('2026-12-01T00:00:00Z'))).toBe(true);
    expect(cronMatches('0 1 1 * *', 'Europe/Sarajevo', new Date('2026-12-01T01:00:00Z'))).toBe(false);
    expect(cronMatches('* * * * *', 'Europe/Sarajevo', new Date())).toBe(true);
  });

  it('runs the monthly job for every firm and notifies the owner once', async () => {
    const svc = h.app.get(ObligationsService, { strict: false });
    const next = addMonthsOf(M, -4);
    expect(await svc.runMonthly(next)).toBeGreaterThan(0);
    expect(await svc.runMonthly(next)).toBe(0);
    const notices = await owner.call('POST', '/firm/notifications/query', { first: 50 });
    expect(notices.body.items.filter((n: { type: string; params: { month: string } }) => n.type === 'obligations_ready' && n.params.month === next)).toHaveLength(1);
    const otherRows = await other.call('POST', '/firm/overview/query', { first: 10, month: next });
    expect(otherRows.body.items).toHaveLength(1);
  });

  it('reminds about late charges once', async () => {
    const svc = h.app.get(ObligationsService, { strict: false });
    const sent = await svc.runReminders(addDays(today, 60));
    expect(sent).toBeGreaterThan(0);
    const notices = await stored('acc@a.test');
    expect(notices.some((n) => n.type === 'obligation_late')).toBe(true);
    await svc.runReminders(addDays(today, 60));
    expect(await stored('acc@a.test')).toHaveLength(notices.length);
  });

  it('flags SPs whose email has not gone out', async () => {
    const run = h.app.get(EmailRunService, { strict: false });
    expect(await run.runNotSentReminder(M)).toBeGreaterThanOrEqual(1);
  });
});

describe('the SP dashboard', () => {
  it('shows the month difference in the hero and the year against the limit (AC-7.1, AC-7.2)', async () => {
    const sp = await h.fixtures.sp(firmA, 'SP Dash');
    await income(sp, firmA, `${THIS}-02`, '4200.00');
    await expense(sp, firmA, `${THIS}-03`, '1150.00');
    await income(sp, firmA, `${today.slice(0, 4)}-01-15`, '28800.00');
    const d = (await owner.call('POST', `/sp/${sp}/dashboard`, {})).body;
    expect(d.hero).toEqual({ income: expect.any(String), expenses: '1150.00', difference: expect.any(String) });
    if (THIS.endsWith('-01')) expect(d.hero.income).toBe('4200.00');
    expect(d.limit.limit).toBe('100000.00');
    expect(d.limit.ytd).toBe('33000.00');
    expect(d.limit).toMatchObject({ percent: 33, remaining: '67000.00', state: 'SAFE' });
    expect(d.monthly).toHaveLength(12);
    expect(d.monthly.at(-1)).toMatchObject({ month: THIS, expenses: '1150.00' });
    expect(d.by_customer[0]).toMatchObject({ name: null, total: '33000.00' });
    expect(d.year).toMatchObject({ income: '33000.00', expenses: '1150.00', difference: '31850.00' });
    const past = await owner.call('POST', `/sp/${sp}/dashboard`, { month: '2999-01' });
    expect(past.body.month).toBe(THIS);
  });

  it('lists what needs attention, with the review items first-class (AC-7.3)', async () => {
    const d = (await owner.call('POST', `/sp/${spA2}/dashboard`, {})).body;
    const kinds = d.attention.map((a: { kind: string }) => a.kind);
    expect(kinds).toContain('REVIEW_OPEN');
    expect(kinds).toContain('OBLIGATION_LATE');
    expect(kinds.indexOf('OBLIGATION_LATE')).toBeLessThan(kinds.indexOf('REVIEW_OPEN'));
    expect(d.attention.find((a: { kind: string }) => a.kind === 'REVIEW_OPEN').count).toBe(1);
  });

  it('answers an SP with no data with empty states (AC-7.4) and reads obligations of the last month', async () => {
    const empty = await h.fixtures.sp(firmA, 'SP Prazno');
    const d = (await owner.call('POST', `/sp/${empty}/dashboard`, {})).body;
    expect(d.hero).toMatchObject({ income: '0.00', expenses: '0.00', difference: '0.00' });
    expect(d.receivables).toMatchObject({ total: '0.00', count: 0, top: [] });
    expect(d.attention.map((a: { kind: string }) => a.kind)).toContain('STATEMENT_MISSING');
    expect(d.by_customer).toEqual([]);
    const own = (await spUser.call('POST', `/sp/${spA1}/dashboard`, {})).body;
    expect(own.obligations.month).toBe(M);
    expect(own.obligations.items.length).toBeGreaterThan(0);
    expect((await spUser.call('POST', `/sp/${spA2}/dashboard`, {})).status).toBe(404);
  });

  it('ages unpaid invoices and counts the overdue ones', async () => {
    const cust = (await owner.call('POST', `/sp/${spA1}/customers`, { name: 'Acme d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000001', address: 'Ulica 1', city: 'Banja Luka' })).body.id;
    const inv = await owner.call('POST', `/sp/${spA1}/invoices`, {
      customer_id: cust, issued_at: addDays(today, -20), due_at: addDays(today, -10), issue: true, income_column: 'services', lines: [{ description: 'Usluga', quantity: '1', unit_price: '300.00' }],
    });
    expect(inv.status).toBe(201);
    const d = (await owner.call('POST', `/sp/${spA1}/dashboard`, {})).body;
    expect(d.receivables).toMatchObject({ total: '300.00', count: 1, late_1_30: '300.00', in_time: '0.00', oldest_days: 10 });
    expect(d.receivables.top[0]).toMatchObject({ customer: 'Acme d.o.o.', amount: '300.00', days_late: 10 });
    expect(d.attention.find((a: { kind: string }) => a.kind === 'INVOICES_OVERDUE')).toMatchObject({ count: 1, amount: '300.00' });
  });
});

function addMonthsOf(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}
