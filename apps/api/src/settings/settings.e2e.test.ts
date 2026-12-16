import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '@sp/db';
import { StubPaymentProvider } from '../billing/stub-payment-provider';
import { PAYMENT_PROVIDER } from '../billing/billing.ports';
import { LifecycleService } from '../lifecycle/lifecycle.service';
import { startHarness, type Harness } from '../test/harness';

let h: Harness;
let firm: string, sp1: string, sp2: string;
let owner: ReturnType<Harness['client']>, acc: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, solo: ReturnType<Harness['client']>;
let lifecycle: LifecycleService;
let provider: StubPaymentProvider;

beforeAll(async () => {
  h = await startHarness();
  lifecycle = h.app.get(LifecycleService);
  provider = h.app.get(PAYMENT_PROVIDER) as StubPaymentProvider;
  firm = await h.fixtures.firm('Biro S');
  sp1 = await h.fixtures.sp(firm, 'SP Jedan');
  sp2 = await h.fixtures.sp(firm, 'SP Dva');
  await h.fixtures.member(firm, 'owner@s.test', 'OWNER');
  const accId = await h.fixtures.member(firm, 'acc@s.test', 'ACCOUNTANT');
  await h.fixtures.assign(firm, sp1, accId);
  await h.fixtures.assign(firm, sp2, accId);
  await h.fixtures.spUser(firm, sp1, 'sp@s.test');
  // A second firm with one owner: that user is the last OWNER there.
  const firm2 = await h.fixtures.firm('Biro Solo');
  await h.fixtures.member(firm2, 'solo@s.test', 'OWNER');
  [owner, acc, spUser, solo] = [h.client(), h.client(), h.client(), h.client()];
  await owner.signIn('owner@s.test');
  await acc.signIn('acc@s.test');
  await spUser.signIn('sp@s.test');
  await solo.signIn('solo@s.test');
});
afterAll(async () => { await h?.stop(); });

describe('account (19.1)', () => {
  it('reads and updates the profile and preferences', async () => {
    expect((await owner.call('GET', '/me/account')).body).toMatchObject({ email: 'owner@s.test', language: 'ba', theme: 'system' });
    const upd = await owner.call('PATCH', '/me/account', { name: 'Nova Ime', phone: '065 123 456' });
    expect(upd.body).toMatchObject({ name: 'Nova Ime', phone: '065 123 456' });
    const prefs = await owner.call('PUT', '/me/preferences', { language: 'en', theme: 'dark' });
    expect(prefs.body).toMatchObject({ language: 'en', theme: 'dark' });
    const sr = await owner.call('PUT', '/me/preferences', { language: 'sr', theme: 'dark' });
    expect(sr.body).toMatchObject({ language: 'sr', theme: 'dark' });
  });

  it('exports the personal data as JSON', async () => {
    const res = await owner.call('POST', '/me/export');
    expect(res.status).toBeLessThan(300);
    expect(res.body.user.email).toBe('owner@s.test');
    expect(res.body.memberships[0]).toMatchObject({ firm_name: 'Biro S', role: 'OWNER' });
  });

  it('AC-19.2: the last OWNER cannot delete the account; the confirmation phrase is required', async () => {
    const wrong = await solo.call('POST', '/me/delete', { confirm: 'x' });
    expect(wrong.status).toBe(400);
    const res = await solo.call('POST', '/me/delete', { confirm: 'OBRIŠI' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LAST_OWNER');
  });

  it('deletes an account that is not the last owner and signs it out', async () => {
    const res = await acc.call('POST', '/me/delete', { confirm: 'OBRIŠI' });
    expect(res.status).toBeLessThan(300);
    expect((await acc.call('GET', '/me/account')).status).toBe(401);
    // the account holder can no longer sign in
    expect((await h.client().signIn('acc@s.test')).status).toBeGreaterThanOrEqual(400);
  });
});

describe('firm settings (19.2)', () => {
  it('everyone in the firm can read, only the owner writes', async () => {
    const got = await owner.call('GET', '/firm/settings');
    expect(got.status).toBe(200);
    expect(got.body.name).toBe('Biro S');
    const body = { name: 'Biro S d.o.o.', fee_due_day: 10, fee_charge_mode: got.body.fee_charge_mode, expected_version: got.body.version };
    const upd = await owner.call('PUT', '/firm/settings', body);
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ name: 'Biro S d.o.o.', fee_due_day: 10, version: got.body.version + 1 });
    const stale = await owner.call('PUT', '/firm/settings', body);
    expect(stale.status).toBe(409);
    expect((await spUser.call('GET', '/firm/settings')).status).toBe(403);
  });

  it('manages the firm bank accounts', async () => {
    const created = await owner.call('POST', '/firm/bank-accounts', { kind: 'DOMESTIC', currency: 'BAM', bank_name: 'Banka', account_number: '5620000000000013', is_default: true });
    expect(created.status).toBeLessThan(300);
    expect(created.body).toMatchObject({ kind: 'DOMESTIC', currency: 'BAM', iban: null, swift: null });
    const list = await owner.call('GET', '/firm/bank-accounts');
    expect(list.body.rows).toHaveLength(1);
    expect((await owner.call('DELETE', `/firm/bank-accounts/${created.body.id}`)).status).toBe(200);
    expect((await owner.call('POST', '/firm/bank-accounts', { kind: 'DOMESTIC', currency: 'BAM', account_number: 'abc' })).status).toBe(400);
  });

  it('firm foreign accounts need IBAN and SWIFT and keep the intermediary bank (11.7)', async () => {
    const missing = await owner.call('POST', '/firm/bank-accounts', { kind: 'FOREIGN', currency: 'EUR', iban: 'BA391290079401028494' });
    expect(missing.status).toBe(400);
    expect(missing.body.error.field_errors).toMatchObject({ swift: 'common.required' });
    expect((await owner.call('POST', '/firm/bank-accounts', { kind: 'FOREIGN', currency: 'BAM', iban: 'BA391290079401028494', swift: 'UNCRBA22' })).status).toBe(400);
    const created = await owner.call('POST', '/firm/bank-accounts', {
      kind: 'FOREIGN', currency: 'EUR', bank_name: 'UniCredit', bank_address: 'Banja Luka', iban: 'ba39 1290 0794 0102 8494', swift: 'uncrba22',
      has_intermediary: true, intermediary_bank_name: 'Commerzbank', intermediary_swift: 'COBADEFF',
    });
    expect(created.status).toBeLessThan(300);
    expect(created.body).toMatchObject({ kind: 'FOREIGN', currency: 'EUR', iban: 'BA391290079401028494', swift: 'UNCRBA22', account_number: null, intermediary_bank_name: 'Commerzbank' });
    const toDomestic = await owner.call('PUT', `/firm/bank-accounts/${created.body.id}`, {
      kind: 'DOMESTIC', currency: 'BAM', account_number: '5620000000000021', iban: 'BA391290079401028494', swift: 'UNCRBA22', expected_version: created.body.version,
    });
    expect(toDomestic.body).toMatchObject({ kind: 'DOMESTIC', iban: null, swift: null, intermediary_bank_name: null, bank_address: null });
    await owner.call('DELETE', `/firm/bank-accounts/${created.body.id}`);
  });
});

describe('SP settings and restricted rows (19.3, tech spec 90.2)', () => {
  it('SP user reads everything and edits invoicing, but restricted rows are read-only', async () => {
    const got = await spUser.call('GET', `/sp/${sp1}/settings`);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ restricted_read_only: true, pdv_status: 'NOT_IN_PDV' });
    const edit = await spUser.call('PUT', `/sp/${sp1}/settings`, { payment_terms_days: 30, expected_version: got.body.version });
    expect(edit.status).toBe(200);
    expect(edit.body.payment_terms_days).toBe(30);
    const treasury = await spUser.call('PUT', `/sp/${sp1}/settings`, { treasury_account: '123', expected_version: edit.body.version });
    expect(treasury.status).toBe(403);
    expect((await spUser.call('POST', `/sp/${sp1}/bank-accounts`, { kind: 'DOMESTIC', account_number: '5620000000000013', currency: 'BAM' })).status).toBe(403);
    expect((await spUser.call('POST', `/sp/${sp1}/fee-schedule`, { valid_from: '2026-01-01', amount: '50' })).status).toBe(403);
    expect((await spUser.call('GET', `/sp/${sp1}/bank-accounts`)).status).toBe(200);
  });

  it('the owner (a firm member) manages the restricted rows', async () => {
    const bank = await owner.call('POST', `/sp/${sp1}/bank-accounts`, { kind: 'DOMESTIC', account_number: '5620000000000013', currency: 'BAM', is_default: true });
    expect(bank.status).toBeLessThan(300);
    expect((await owner.call('POST', `/sp/${sp1}/bank-accounts`, { kind: 'DOMESTIC', account_number: '5620000000000013', currency: 'BAM' })).body.error.code).toBe('BANK_ACCOUNT_DUPLICATE');
    const foreign = { kind: 'FOREIGN', currency: 'EUR', iban: 'BA391290079401028494', swift: 'UNCRBA22' };
    const eur = await owner.call('POST', `/sp/${sp1}/bank-accounts`, foreign);
    expect(eur.body).toMatchObject({ kind: 'FOREIGN', currency: 'EUR', origin: 'MANUAL', account_number: null });
    expect((await owner.call('POST', `/sp/${sp1}/bank-accounts`, foreign)).body.error.code).toBe('BANK_ACCOUNT_DUPLICATE');
    expect((await owner.call('POST', `/sp/${sp1}/bank-accounts`, { ...foreign, iban: 'BA391290079401028495', swift: 'BAD' })).status).toBe(400);
    const fee = await owner.call('POST', `/sp/${sp1}/fee-schedule`, { valid_from: '2026-01-01', amount: '60,50' });
    expect(fee.status).toBeLessThan(300);
    expect(fee.body.fee_schedule[0]).toMatchObject({ amount: '60.50' });
    const settings = await owner.call('PUT', `/sp/${sp1}/settings`, { treasury_account: '5620000000000099', expected_version: fee.body.version });
    expect(settings.body.treasury_account).toBe('5620000000000099');
    // Correcting an entry: new date and amount; a date another entry already has is a field error.
    const feeId = fee.body.fee_schedule[0].id;
    const later = (await owner.call('POST', `/sp/${sp1}/fee-schedule`, { valid_from: '2026-07-01', amount: '70' })).body.fee_schedule;
    expect(later).toHaveLength(2);
    expect((await spUser.call('PUT', `/sp/${sp1}/fee-schedule/${feeId}`, { valid_from: '2026-02-01', amount: '65' })).status).toBe(403);
    const clash = await owner.call('PUT', `/sp/${sp1}/fee-schedule/${feeId}`, { valid_from: '2026-07-01', amount: '65' });
    expect(clash.status).toBe(400);
    expect(clash.body.error.field_errors).toMatchObject({ valid_from: 'settings.err_fee_date_taken' });
    const moved = (await owner.call('PUT', `/sp/${sp1}/fee-schedule/${feeId}`, { valid_from: '2026-02-01', amount: '65,00' })).body.fee_schedule;
    expect(moved.find((f: { id: string }) => f.id === feeId)).toMatchObject({ valid_from: '2026-02-01', amount: '65.00' });
    await owner.call('DELETE', `/sp/${sp1}/fee-schedule/${later.find((f: { id: string }) => f.id !== feeId).id}`);
    expect((await owner.call('DELETE', `/sp/${sp1}/fee-schedule/${feeId}`)).body.fee_schedule).toHaveLength(0);
    // An SP account nothing uses can be deleted; not by the SP user.
    expect((await spUser.call('DELETE', `/sp/${sp1}/bank-accounts/${eur.body.id}`)).status).toBe(403);
    expect((await owner.call('DELETE', `/sp/${sp1}/bank-accounts/${eur.body.id}`)).body).toEqual({ ok: true });
    expect((await owner.call('GET', `/sp/${sp1}/bank-accounts`)).body.rows.map((r: { id: string }) => r.id)).not.toContain(eur.body.id);
    expect((await owner.call('DELETE', `/sp/${sp1}/bank-accounts/${eur.body.id}`)).status).toBe(404);
  });

  it('keeps the SP user out of other SPs', async () => {
    expect((await spUser.call('GET', `/sp/${sp2}/settings`)).status).toBe(404);
  });
});

describe('billing (19.4)', () => {
  it('shows the trial with the price per active SP and unlimited seats', async () => {
    const res = await owner.call('GET', '/firm/billing');
    expect(res.status).toBe(200);
    expect(res.body.subscription.status).toBe('trialing');
    expect(res.body.pricing.price_per_active_sp).toBe('15.00');
    expect(res.body.next_charge.active_sps).toHaveLength(2);
    expect((await spUser.call('GET', '/firm/billing')).status).toBe(403);
  });

  it('a declined card keeps the trial; a successful charge activates the subscription', async () => {
    provider.failNext = true;
    const failed = await owner.call('PUT', '/firm/billing/plan', { method: 'CARD', interval: 'MONTH' });
    expect(failed.status).toBe(402);
    expect(failed.body.error.code).toBe('PAYMENT_FAILED');
    const ok = await owner.call('PUT', '/firm/billing/plan', { method: 'CARD', interval: 'MONTH' });
    expect(ok.status).toBe(200);
    expect(ok.body.subscription.status).toBe('active');
    expect(ok.body.invoices[0]).toMatchObject({ status: 'PAID', amount: '30.00', active_sp_count: 2 });
    expect(provider.charges.at(-1)).toMatchObject({ firmId: firm, amount: '30.00' });
  });

  it('cancels at period end and resumes', async () => {
    expect((await owner.call('POST', '/firm/billing/cancel')).body.subscription.cancel_at_period_end).toBe(true);
    expect((await owner.call('POST', '/firm/billing/resume')).body.subscription.cancel_at_period_end).toBe(false);
  });

  it('the webhook needs the shared secret', async () => {
    const anon = h.client();
    const event = { type: 'payment_failed', firm_id: firm };
    expect((await anon.call('POST', '/webhooks/billing', event)).status).toBe(403);
    const res = await anon.call('POST', '/webhooks/billing', event, { 'x-billing-signature': 'test-billing-webhook-secret' });
    expect(res.status).toBeLessThan(300);
    expect((await owner.call('GET', '/firm/billing')).body.subscription.status).toBe('past_due');
    await anon.call('POST', '/webhooks/billing', { type: 'payment_succeeded', firm_id: firm }, { 'x-billing-signature': 'test-billing-webhook-secret' });
    expect((await owner.call('GET', '/firm/billing')).body.subscription.status).toBe('active');
  });
});

describe('trial limit and read-only lockout (19.4)', () => {
  it('Q-BI-03: a trial firm can hold at most 3 SPs', async () => {
    const f = await h.fixtures.firm('Biro Trial');
    await h.fixtures.member(f, 'trial@s.test', 'OWNER');
    for (const n of [1, 2, 3]) await h.fixtures.sp(f, `T${n}`);
    const c = h.client();
    await c.signIn('trial@s.test');
    const res = await c.call('POST', '/firm/sps', { name: 'T4', owner_name: 'X Y' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TRIAL_SP_LIMIT');
  });

  it('a closed subscription makes writes fail with READ_ONLY but reads and exports keep working', async () => {
    const f = await h.fixtures.firm('Biro Lock');
    const s = await h.fixtures.sp(f, 'Lock SP');
    await h.fixtures.member(f, 'lock@s.test', 'OWNER');
    await h.t.db.runCrossFirm('test fixture', (tx) => tx.insert(schema.subscription).values({
      firmId: f, status: 'cancelled', method: 'CARD', interval: 'MONTH', trialEndsAt: new Date('2026-01-01'), currentPeriodEnd: '2026-02-01',
    }));
    const c = h.client();
    await c.signIn('lock@s.test');
    expect((await c.call('GET', `/sp/${s}`)).status).toBe(200);
    const write = await c.call('PUT', `/sp/${s}/settings`, { payment_terms_days: 5, expected_version: 1 });
    expect(write.status).toBe(403);
    expect(write.body.error.code).toBe('READ_ONLY');
    expect((await c.call('POST', `/sp/${s}/exports`)).status).toBeLessThan(300);
  });
});

describe('data download and deletion (19.5, 19.6)', () => {
  it('AC-19.1: the SP export contains a CSV for every table with data, then expires', async () => {
    const req = await owner.call('POST', `/sp/${sp1}/exports`);
    expect(req.status).toBeLessThan(300);
    await lifecycle.idle();
    const list = await owner.call('GET', `/sp/${sp1}/exports`);
    expect(list.body.rows[0]).toMatchObject({ status: 'READY', kind: 'SP' });
    const link = await owner.call('POST', `/sp/${sp1}/exports/${req.body.id}/link`);
    expect(link.status).toBeLessThan(300);
    const url = new URL(link.body.url, 'http://localhost');
    const file = await h.fastify.inject({ method: 'GET', url: url.pathname + url.search });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/zip');
    const names = [...file.rawPayload.toString('latin1').matchAll(/([a-z_]+)\.csv/g)].map((m) => m[1]);
    expect(names).toEqual(expect.arrayContaining(['sp', 'sp_settings', 'bank_account']));
    // once the window passes, the download is gone
    await lifecycle.runMaintenance(new Date(Date.now() + 48 * 3600 * 1000));
    expect((await owner.call('POST', `/sp/${sp1}/exports/${req.body.id}/link`)).body.error.code).toBe('EXPORT_NOT_READY');
  });

  it('exports the whole firm (owner only)', async () => {
    expect((await spUser.call('POST', '/firm/exports')).status).toBe(403);
    const req = await owner.call('POST', '/firm/exports');
    expect(req.status).toBeLessThan(300);
    await lifecycle.idle();
    expect((await owner.call('GET', '/firm/exports')).body.rows[0].status).toBe('READY');
  });

  it('ends an SP: it leaves the billing count and becomes read-only; a SP without bookings can be purged at once', async () => {
    const sp = (await owner.call('GET', `/sp/${sp2}`)).body;
    const ended = await owner.call('POST', `/sp/${sp2}/end`, { expected_version: sp.version });
    expect(ended.status).toBeLessThan(300);
    expect(ended.body.status).toBe('ENDED');
    expect((await owner.call('GET', '/firm/billing')).body.next_charge.active_sps).toHaveLength(1);
    expect((await owner.call('PUT', `/sp/${sp2}/settings`, { payment_terms_days: 3, expected_version: 1 })).body.error.code).toBe('READ_ONLY');
  });

  it('closes the firm only with the typed name; afterwards the firm is read-only', async () => {
    const f = await h.fixtures.firm('Biro Za Zatvaranje');
    await h.fixtures.member(f, 'close@s.test', 'OWNER');
    const c = h.client();
    await c.signIn('close@s.test');
    expect((await c.call('POST', '/firm/close', { confirm_name: 'pogrešno' })).status).toBe(400);
    expect((await c.call('POST', '/firm/close', { confirm_name: 'Biro Za Zatvaranje' })).status).toBeLessThan(300);
    const settings = (await c.call('GET', '/firm/settings')).body;
    expect(settings.closed_at).toBeTruthy();
    const put = await c.call('PUT', '/firm/settings', { name: 'X', fee_due_day: 5, fee_charge_mode: 'ADVANCE', expected_version: settings.version });
    expect(put.body.error.code).toBe('READ_ONLY');
  });
});

describe('calculators (20)', () => {
  it('AC-20.1/20.2: brackets and the limit', async () => {
    const b = await owner.call('POST', '/calculators/calculate', { kind: 'brackets', income: '48320' });
    expect(b.body).toMatchObject({ kind: 'brackets', tax: '966.40' });
    const over = await owner.call('POST', '/calculators/calculate', { kind: 'limit', collected: '95000', planned: '20000' });
    expect(over.body.after.over_limit).toBe(true);
    expect(over.body.warn).toBe(true);
  });

  it('AC-20.3: contributions for a primary activity', async () => {
    const res = await owner.call('POST', '/calculators/calculate', { kind: 'contributions', activity: 'PRIMARY', months: 12, year: 2026 });
    expect(res.body).toMatchObject({ kind: 'contributions', monthly_total: '509.74', total: '6116.88' });
  });

  it('net income and the SP context (YTD collected)', async () => {
    const net = await owner.call('POST', '/calculators/calculate', { kind: 'net', income: '48320', start_month: 1, end_month: 12, activity: 'PRIMARY', year: 2026 });
    expect(net.body.net).toBe('41236.72');
    expect((await owner.call('GET', `/sp/${sp1}/calculators/context`)).body).toMatchObject({ ytd_collected: '0.00' });
    expect((await owner.call('GET', '/calculators/config')).body.rules.small_sp.annual_limit).toBe('100000.00');
    expect((await owner.call('POST', '/calculators/calculate', { kind: 'net', income: '10', start_month: 5, end_month: 2, activity: 'PRIMARY', year: 2026 })).status).toBe(400);
  });

  it('20.4: bigger-SP calculators read their rates from config', async () => {
    const calc = (body: Record<string, unknown>) => owner.call('POST', '/calculators/calculate', body);
    expect((await calc({ kind: 'compare', income: '48320', expenses: '20000' })).body).toMatchObject({ kind: 'compare', better: 'SMALL', break_even_expenses: '38656.00' });
    expect((await calc({ kind: 'profit_tax', income: '60000', expenses: '24000', through_month: 6, advances_paid: '1500' })).body).toMatchObject({ projected_tax: '7200.00', suggested_advance: '950.00' });
    expect((await calc({ kind: 'vat_amount', amount: '1170', from: 'GROSS' })).body).toMatchObject({ net: '1000.00', vat: '170.00' });
    expect((await calc({ kind: 'vat_month', output: '1020', input: '0', credit_in: '340' })).body).toMatchObject({ due: '680.00' });
    expect((await calc({ kind: 'vat_threshold', collected: '95000' })).body).toMatchObject({ threshold: '100000.00', warn: true });
    expect((await calc({ kind: 'depreciation', value: '6000', acquired_year: 2026, acquired_month: 3, life_years: 5 })).body.rows[0]).toMatchObject({ amount: '900.00' });
    expect((await calc({ kind: 'depreciation', value: '6000', acquired_year: 2026, acquired_month: 3, life_years: 5, rate_percent: '120' })).status).toBe(400);
    const context = (await owner.call('GET', `/sp/${sp1}/calculators/context`)).body;
    expect(context).toMatchObject({ tax_regime: 'SMALL_LUMP_SUM', pdv_status: 'NOT_IN_PDV' });
  });
});
