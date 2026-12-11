import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@sp/db';
import { isValidJmbg } from '@sp/contracts';
import { PASSWORD, startHarness, type Harness } from '../test/harness';

let h: Harness;
let firmA: string, firmB: string;
let spA1: string, spA2: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, otherAccountant: ReturnType<Harness['client']>;
let accountantId: string, otherAccountantId: string;

const jmbg = (() => {
  const head = '010199017000';
  for (let c = 0; c < 10; c++) if (isValidJmbg(head + c)) return head + c;
  throw new Error('no valid JMBG');
})();

const tokenOf = (email: string): string => {
  const mail = h.mail.last(email);
  expect(mail, `mail to ${email}`).toBeTruthy();
  return decodeURIComponent(/token=([^\s]+)/.exec(mail!.text)![1]!);
};

beforeAll(async () => {
  h = await startHarness();
  firmA = await h.fixtures.firm('Biro A');
  firmB = await h.fixtures.firm('Biro B');
  await h.fixtures.subscribe(firmA);
  spA1 = await h.fixtures.sp(firmA, 'SP A1');
  spA2 = await h.fixtures.sp(firmA, 'SP A2');
  await h.fixtures.member(firmA, 'owner@a.test', 'OWNER');
  accountantId = await h.fixtures.member(firmA, 'acc@a.test', 'ACCOUNTANT');
  otherAccountantId = await h.fixtures.member(firmA, 'acc2@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firmA, spA1, accountantId);
  await h.fixtures.member(firmB, 'ownerb@b.test', 'OWNER');
  [owner, accountant, otherAccountant] = [h.client(), h.client(), h.client()];
  await owner.signIn('owner@a.test');
  await accountant.signIn('acc@a.test');
  await otherAccountant.signIn('acc2@a.test');
});
afterAll(async () => { await h?.stop(); });

const team = async () => (await owner.call('GET', '/firm/team')).body.rows as Array<Record<string, any>>;
const memberRow = async (email: string) => (await team()).find((r) => r.email === email)!;

describe('team', () => {
  it('is for owners only', async () => {
    expect((await accountant.call('GET', '/firm/team')).status).toBe(403);
    expect((await accountant.call('POST', '/firm/team/invitations', { email: 'x@a.test', role: 'ACCOUNTANT' })).status).toBe(403);
    expect((await owner.call('GET', '/firm/team')).body.rows.length).toBe(3);
  });

  it('invites by email, then the invitee accepts with a new account and lands in the firm', async () => {
    const res = await owner.call('POST', '/firm/team/invitations', { email: 'New.Person@A.test', role: 'ACCOUNTANT' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ kind: 'INVITATION', status: 'INVITED', email: 'new.person@a.test', role: 'ACCOUNTANT' });
    const token = tokenOf('new.person@a.test');

    const anon = h.client();
    const preview = await anon.call('POST', '/invitations/preview', { token });
    expect(preview.body).toMatchObject({ kind: 'MEMBER', firm_name: 'Biro A', inviter_name: 'owner', role: 'ACCOUNTANT', account_exists: false });

    const bad = await anon.call('POST', '/invitations/accept', { token, name: 'New Person', password: 'short' });
    expect(bad.status).toBe(400);

    expect((await anon.call('POST', '/invitations/accept', { token, name: 'New Person', password: PASSWORD })).status).toBe(200);
    expect((await anon.call('POST', '/invitations/accept', { token, name: 'New Person', password: PASSWORD })).body.error.code).toBe('INVITATION_INVALID');

    const person = h.client();
    expect((await person.call('POST', '/auth/sign-in', { email: 'new.person@a.test', password: PASSWORD })).status).toBe(200);
    const me = await person.call('GET', '/me');
    expect(me.body.contexts).toEqual([{ firm_id: firmA, firm_name: 'Biro A', role: 'ACCOUNTANT', sp_id: null }]);
    expect(await memberRow('new.person@a.test')).toMatchObject({ kind: 'MEMBER', status: 'ACTIVE', name: 'New Person' });
  });

  it('refuses an email that is already a member or already invited', async () => {
    expect((await owner.call('POST', '/firm/team/invitations', { email: 'acc@a.test', role: 'ACCOUNTANT' })).body.error.code).toBe('ALREADY_MEMBER');
    await owner.call('POST', '/firm/team/invitations', { email: 'twice@a.test', role: 'OWNER' });
    expect((await owner.call('POST', '/firm/team/invitations', { email: 'twice@a.test', role: 'OWNER' })).body.error.code).toBe('ALREADY_MEMBER');
  });

  it('resending replaces the link; revoking or expiry kills it', async () => {
    const inv = await owner.call('POST', '/firm/team/invitations', { email: 'resend@a.test', role: 'ACCOUNTANT' });
    const first = tokenOf('resend@a.test');
    expect((await owner.call('POST', `/firm/team/invitations/${inv.body.id}/resend`)).status).toBe(200);
    const second = tokenOf('resend@a.test');
    expect(second).not.toBe(first);
    const anon = h.client();
    expect((await anon.call('POST', '/invitations/preview', { token: first })).body.error.code).toBe('INVITATION_INVALID');
    expect((await anon.call('POST', '/invitations/preview', { token: second })).status).toBe(200);

    expect((await owner.call('POST', `/firm/team/invitations/${inv.body.id}/revoke`)).status).toBe(200);
    expect((await anon.call('POST', '/invitations/preview', { token: second })).body.error.code).toBe('INVITATION_INVALID');

    const exp = await owner.call('POST', '/firm/team/invitations', { email: 'late@a.test', role: 'ACCOUNTANT' });
    await h.t.db.runCrossFirm('test expire', (tx) => tx.update(schema.invitation).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.invitation.id, exp.body.id)));
    expect((await anon.call('POST', '/invitations/preview', { token: tokenOf('late@a.test') })).body.error.code).toBe('INVITATION_INVALID');
  });

  it('an existing user accepts while signed in, and only with the invited email', async () => {
    await owner.call('POST', '/firm/team/invitations', { email: 'ownerb@b.test', role: 'ACCOUNTANT' });
    const token = tokenOf('ownerb@b.test');
    const preview = await h.client().call('POST', '/invitations/preview', { token });
    expect(preview.body.account_exists).toBe(true);
    expect((await h.client().call('POST', '/invitations/accept', { token, name: 'X', password: PASSWORD })).body.error.code).toBe('INVALID_STATE');

    expect((await accountant.call('POST', '/invitations/accept-signed-in', { token })).body.error.code).toBe('INVITATION_EMAIL_MISMATCH');
    const b = h.client();
    await b.signIn('ownerb@b.test');
    expect((await b.call('POST', '/invitations/accept-signed-in', { token })).status).toBe(200);
    const me = await b.call('GET', '/me');
    expect(me.body.contexts.map((c: any) => c.firm_id).sort()).toEqual([firmA, firmB].sort());
    // Two firms and no choice: the API refuses to guess.
    expect((await b.call('POST', '/firm/sps/query', { first: 10 })).body.error.code).toBe('CONTEXT_REQUIRED');
    expect((await b.call('POST', '/firm/sps/query', { first: 10 }, { 'x-firm-id': firmB })).status).toBe(200);
  });

  it('keeps at least one active owner (R-1.4.1)', async () => {
    const me = await memberRow('owner@a.test');
    expect((await owner.call('PATCH', `/firm/team/members/${me.id}`, { expected_version: me.version, role: 'ACCOUNTANT' })).body.error.code).toBe('LAST_OWNER');
    expect((await owner.call('POST', `/firm/team/members/${me.id}/disable`, { expected_version: me.version })).body.error.code).toBe('LAST_OWNER');
    expect((await owner.call('DELETE', `/firm/team/members/${me.id}`)).body.error.code).toBe('LAST_OWNER');

    // With a second owner, owners can be demoted and promoted freely.
    await owner.call('POST', '/firm/team/invitations', { email: 'owner2@a.test', role: 'OWNER' });
    await h.client().call('POST', '/invitations/accept', { token: tokenOf('owner2@a.test'), name: 'Second Owner', password: PASSWORD });
    const o2 = await memberRow('owner2@a.test');
    const demoted = await owner.call('PATCH', `/firm/team/members/${o2.id}`, { expected_version: o2.version, role: 'ACCOUNTANT' });
    expect(demoted.body.role).toBe('ACCOUNTANT');
    expect((await owner.call('PATCH', `/firm/team/members/${o2.id}`, { expected_version: demoted.body.version, role: 'OWNER' })).body.role).toBe('OWNER');
  });

  it('rejects a stale version', async () => {
    const row = await memberRow('new.person@a.test');
    const second = h.client();
    await second.signIn('owner2@a.test');
    expect((await second.call('PATCH', `/firm/team/members/${row.id}`, { expected_version: row.version, role: 'OWNER' })).status).toBe(200);
    expect((await owner.call('PATCH', `/firm/team/members/${row.id}`, { expected_version: row.version, role: 'ACCOUNTANT' })).body.error.code).toBe('VERSION_CONFLICT');
  });

  it('disabling a member unassigns their SPs and ends their access; enabling restores access', async () => {
    const o2 = h.client();
    await o2.signIn('owner2@a.test');
    const acc = await (async () => (await o2.call('GET', '/firm/team')).body.rows.find((r: any) => r.email === 'acc@a.test'))();
    expect(acc.assigned_count).toBe(1);
    const res = await o2.call('POST', `/firm/team/members/${acc.id}/disable`, { expected_version: acc.version });
    expect(res.body).toMatchObject({ status: 'DISABLED', assigned_count: 0 });
    expect((await accountant.call('POST', '/firm/sps/query', { first: 10 })).status).toBe(403);
    const unassigned = await o2.call('POST', '/firm/sps/query', { first: 50, filter: { and: [{ unassigned: { eq: true } }] } });
    expect(unassigned.body.items.map((r: any) => r.name)).toContain('SP A1');

    const back = await o2.call('POST', `/firm/team/members/${acc.id}/enable`, { expected_version: res.body.version });
    expect(back.body.status).toBe('ACTIVE');
    const assign = await o2.call('POST', `/firm/team/members/${acc.id}/assignments`, { assign: [spA1, spA2], unassign: [] });
    expect(assign.body.assigned_count).toBe(2);
    expect((await o2.call('POST', `/firm/team/members/${acc.id}/assignments`, { assign: [], unassign: [spA2] })).body.assigned_count).toBe(1);
    expect((await o2.call('POST', `/firm/team/members/${acc.id}/assignments`, { assign: [firmB], unassign: [] })).body.error.code).toBe('NOT_FOUND');
  });

  it('removes only a member who never acted', async () => {
    await owner.call('POST', '/firm/team/invitations', { email: 'ghost@a.test', role: 'ACCOUNTANT' });
    await h.client().call('POST', '/invitations/accept', { token: tokenOf('ghost@a.test'), name: 'Ghost', password: PASSWORD });
    const o2 = h.client();
    await o2.signIn('owner2@a.test');
    const rows = (await o2.call('GET', '/firm/team')).body.rows;
    const ghost = rows.find((r: any) => r.email === 'ghost@a.test');
    expect((await o2.call('DELETE', `/firm/team/members/${ghost.id}`)).status).toBe(200);
    // The first owner invited people, so the audit trail needs them: disable, never remove.
    const first = rows.find((r: any) => r.email === 'owner@a.test');
    expect((await o2.call('DELETE', `/firm/team/members/${first.id}`)).body.error.code).toBe('INVALID_STATE');
  });
});

const sp = (c: typeof owner, body: Record<string, unknown>) => c.call('POST', '/firm/sps', body);
const complete = (jib: string) => ({
  name: 'Obrt Test', jib, activity_code: '62.01', activity_type: 'PRIMARY', registration_date: '2026-03-15', municipality: 'Banja Luka',
  address: 'Ulica 1', city: 'Banja Luka', tax_regime: 'SMALL_LUMP_SUM', pdv_status: 'NOT_IN_PDV', owner_name: 'Marko Marković', jmbg,
  contact_email: 'Marko@Test.ba', monthly_fee: '120,5',
});

describe('SP onboarding', () => {
  let spId: string;

  it('starts as a draft, assigned to its creator, with the JMBG masked', async () => {
    const res = await sp(accountant, { name: 'U pripremi' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'DRAFT', jmbg_masked: null });
    expect(res.body.assignees.map((a: any) => a.name)).toEqual(['acc']);
    spId = res.body.id;
    expect(res.body.missing).toContain('jib');
  });

  it('autosaves partial data and masks the JMBG', async () => {
    const res = await accountant.call('PATCH', `/sp/${spId}`, { expected_version: 1, ...complete('4400000000011') });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ jib: '4400000000011', jmbg_masked: `•••••••••${jmbg.slice(-4)}`, contact_email: 'marko@test.ba', monthly_fee: '120.50', missing: [] });
    expect(JSON.stringify(res.body)).not.toContain(jmbg);
    expect((await accountant.call('PATCH', `/sp/${spId}`, { expected_version: 1, phone: '1' })).body.error.code).toBe('VERSION_CONFLICT');
  });

  it('refuses a small SP in PDV, a PDV SP without number, bad JMBG and future dates with message keys (R-26.1.1)', async () => {
    const res = await accountant.call('PATCH', `/sp/${spId}`, {
      expected_version: 2, tax_regime: 'SMALL_LUMP_SUM', pdv_status: 'IN_PDV', jmbg: '1234567890123', registration_date: '2999-01-01',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.field_errors).toMatchObject({
      pdv_status: 'sp_form.err_pdv_small', pdv_number: 'customer_form.err_pdv', jmbg: 'sp_form.err_jmbg', registration_date: 'sp_form.err_date_future',
    });
  });

  it('gives a bigger SP four books and a small SP one (R-26.2.1)', async () => {
    const big = await sp(accountant, { name: 'Veći obrt', tax_regime: 'STANDARD', pdv_status: 'IN_PDV', pdv_number: '400000000011', pdv_from: '2026-05-01', registration_date: '2026-03-15' });
    expect(big.status).toBe(201);
    expect(big.body).toMatchObject({ tax_regime: 'STANDARD', small_entrepreneur: false, pdv_status: 'IN_PDV', pdv_number: '400000000011', pdv_from: '2026-05-01', books: ['KPR', 'KR', 'KPO', 'KSS'] });
    const history = await accountant.call('GET', `/sp/${big.body.id}/category`);
    expect(history.body.items.map((p: any) => [p.tax_regime, p.pdv_status, p.valid_from, p.valid_to])).toEqual([
      ['STANDARD', 'NOT_IN_PDV', '2026-03-15', '2026-04-30'], ['STANDARD', 'IN_PDV', '2026-05-01', null],
    ]);
    expect((await accountant.call('GET', `/sp/${spId}`)).body.books).toEqual(['KPR']);
    await accountant.call('DELETE', `/sp/${big.body.id}`);
  });

  it('refuses a JIB that exists in the firm (AC-5.3) and names the SP only to those who may open it', async () => {
    const own = await sp(accountant, { name: 'Duplikat', jib: '4400000000011' });
    expect(own.body.error).toMatchObject({ code: 'SP_JIB_DUPLICATE', params: { id: spId, name: 'Obrt Test' } });
    const stranger = await sp(otherAccountant, { name: 'Duplikat', jib: '4400000000011' });
    expect(stranger.body.error.code).toBe('SP_JIB_DUPLICATE');
    expect(stranger.body.error.params).toBeUndefined();
  });

  it('shows an accountant only their SPs; an owner all of them', async () => {
    const names = async (c: typeof owner) => (await c.call('POST', '/firm/sps/query', { first: 50 })).body.items.map((r: any) => r.name);
    expect(await names(accountant)).toEqual(['Obrt Test', 'SP A1']);
    expect(await names(otherAccountant)).toEqual([]);
    expect((await names(owner)).sort()).toEqual(['Obrt Test', 'SP A1', 'SP A2']);
    expect((await otherAccountant.call('GET', `/sp/${spId}`)).status).toBe(403);
  });

  it('does not activate an incomplete draft, and activates a complete one', async () => {
    const draft = await sp(accountant, { name: 'Pola' });
    const fail = await accountant.call('POST', `/sp/${draft.body.id}/activate`, { expected_version: 1 });
    expect(fail.body.error).toMatchObject({ code: 'SP_INCOMPLETE' });
    expect(fail.body.error.params.missing).toContain('jmbg');
    const ok = await accountant.call('POST', `/sp/${spId}/activate`, { expected_version: 2 });
    expect(ok.body.status).toBe('ACTIVE');
    expect((await accountant.call('POST', `/sp/${spId}/activate`, { expected_version: 3 })).body.error.code).toBe('INVALID_STATE');
    // Drafts can be dropped, active SPs cannot.
    expect((await accountant.call('DELETE', `/sp/${draft.body.id}`)).status).toBe(200);
    expect((await accountant.call('DELETE', `/sp/${spId}`)).body.error.code).toBe('INVALID_STATE');
  });

  it('changes the category of an active SP only with a date, keeping the history (R-26.1.2)', async () => {
    const before = (await accountant.call('GET', `/sp/${spId}`)).body;
    // A plain edit may not flip the flags once the SP is active.
    const plain = await accountant.call('PATCH', `/sp/${spId}`, { expected_version: before.version, tax_regime: 'STANDARD' });
    expect(plain.body.error.code).toBe('INVALID_STATE');
    const early = await accountant.call('POST', `/sp/${spId}/category`, { tax_regime: 'STANDARD', pdv_status: 'NOT_IN_PDV', valid_from: '2020-01-01', expected_version: before.version });
    expect(early.status).toBe(400);
    const small = await accountant.call('POST', `/sp/${spId}/category`, { tax_regime: 'SMALL_LUMP_SUM', pdv_status: 'IN_PDV', pdv_number: '400000000011', valid_from: '2026-07-01', expected_version: before.version });
    expect(small.body.error.field_errors).toMatchObject({ pdv_status: 'sp_form.err_pdv_small' });
    const ok = await accountant.call('POST', `/sp/${spId}/category`, { tax_regime: 'STANDARD', pdv_status: 'IN_PDV', pdv_number: '400000000011', valid_from: '2026-07-01', expected_version: before.version });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ tax_regime: 'STANDARD', pdv_status: 'IN_PDV', pdv_from: '2026-07-01', books: ['KPR', 'KR', 'KPO', 'KSS'] });
    const history = (await accountant.call('GET', `/sp/${spId}/category`)).body.items;
    expect(history.map((p: any) => [p.tax_regime, p.pdv_status, p.valid_from, p.valid_to])).toEqual([
      ['SMALL_LUMP_SUM', 'NOT_IN_PDV', '2026-03-15', '2026-06-30'], ['STANDARD', 'IN_PDV', '2026-07-01', null],
    ]);
    const settings = (await accountant.call('GET', `/sp/${spId}/settings`)).body;
    expect(settings).toMatchObject({ tax_regime: 'STANDARD', pdv_status: 'IN_PDV' });
  });
});

describe('SP user', () => {
  it('is invited by the owner or an assigned accountant, never by an unassigned one', async () => {
    expect((await otherAccountant.call('POST', `/sp/${spA1}/user/invitation`, { email: 'sp1@a.test' })).status).toBe(403);
    const res = await accountant.call('POST', `/sp/${spA1}/user/invitation`, { email: 'SP1@a.test' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ state: 'INVITED', email: 'sp1@a.test' });
    expect(res.body.expires_at).toBeTruthy();
    const mail = h.mail.last('sp1@a.test')!;
    expect(mail.subject).toContain('Biro A');
    expect(mail.text).toContain('acc');
    expect((await owner.call('POST', `/sp/${spA1}/user/invitation`, { email: 'other@a.test' })).body.error.code).toBe('SP_USER_EXISTS');
    const list = (await owner.call('POST', '/firm/sps/query', { first: 50 })).body.items;
    expect(list.find((r: any) => r.id === spA1).user).toMatchObject({ state: 'INVITED' });
    expect(list.find((r: any) => r.id === spA2).user).toMatchObject({ state: 'NOT_INVITED' });
  });

  it('resends and revokes', async () => {
    const before = tokenOf('sp1@a.test');
    expect((await accountant.call('POST', `/sp/${spA1}/user/invitation/resend`)).body.state).toBe('INVITED');
    expect(tokenOf('sp1@a.test')).not.toBe(before);
    expect((await owner.call('POST', `/sp/${spA2}/user/invitation`, { email: 'sp2@a.test' })).body.state).toBe('INVITED');
    expect((await owner.call('POST', `/sp/${spA2}/user/invitation/revoke`)).body.state).toBe('NOT_INVITED');
    expect((await owner.call('POST', `/sp/${spA2}/user/invitation/revoke`)).body.error.code).toBe('INVALID_STATE');
  });

  let sp1: ReturnType<Harness['client']>;

  it('accepting gives the SP a workspace of their own SP only (AC-5.5, AC-5.6)', async () => {
    const anon = h.client();
    const preview = await anon.call('POST', '/invitations/preview', { token: tokenOf('sp1@a.test') });
    expect(preview.body).toMatchObject({ kind: 'SP_USER', sp_name: 'SP A1', firm_name: 'Biro A', inviter_name: 'acc' });
    expect((await anon.call('POST', '/invitations/accept', { token: tokenOf('sp1@a.test'), name: 'Preduzetnik Jedan', password: PASSWORD })).status).toBe(200);

    sp1 = h.client();
    await sp1.signIn('sp1@a.test');
    expect((await sp1.call('GET', '/me')).body.contexts).toEqual([{ firm_id: firmA, firm_name: 'Biro A', role: 'SP_USER', sp_id: spA1 }]);
    expect((await sp1.call('GET', `/sp/${spA1}`)).body.user.state).toBe('ACTIVE');
    expect((await sp1.call('GET', `/sp/${spA2}`)).status).toBe(404);
    expect((await sp1.call('POST', '/firm/sps/query', { first: 50 })).body.items.map((r: any) => r.name)).toEqual(['SP A1']);

    // No team, no invitations, no editing of SP data.
    expect((await sp1.call('GET', '/firm/team')).status).toBe(403);
    expect((await sp1.call('POST', `/sp/${spA1}/user/invitation`, { email: 'x@a.test' })).status).toBe(403);
    expect((await sp1.call('PATCH', `/sp/${spA1}`, { expected_version: 1, monthly_fee: '1.00' })).status).toBe(403);
    expect((await sp1.call('POST', '/firm/sps', { name: 'Nope' })).status).toBe(403);
  });

  it('disabling ends the SP user’s sessions at once and keeps their audit trail (AC-5.7)', async () => {
    expect((await sp1.call('GET', '/me')).status).toBe(200);
    const res = await accountant.call('POST', `/sp/${spA1}/user/disable`);
    expect(res.body.state).toBe('DISABLED');
    expect((await sp1.call('GET', '/me')).status).toBe(401);
    expect((await h.client().call('POST', '/auth/sign-in', { email: 'sp1@a.test', password: PASSWORD })).status).toBe(200);
    // A new session finds no context: the account no longer opens any workspace.
    const again = h.client();
    await again.signIn('sp1@a.test');
    expect((await again.call('GET', `/sp/${spA1}`)).status).toBe(403);
    expect((await accountant.call('POST', `/sp/${spA1}/user/disable`)).body.error.code).toBe('INVALID_STATE');

    expect((await accountant.call('POST', `/sp/${spA1}/user/enable`)).body.state).toBe('ACTIVE');
    expect((await again.call('GET', `/sp/${spA1}`)).status).toBe(200);

    const audit = await h.t.db.runCrossFirm('test read', (tx) =>
      tx.select({ action: schema.auditEvent.action }).from(schema.auditEvent).where(eq(schema.auditEvent.firmId, firmA)));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['sp_user.invited', 'sp_user.joined', 'sp_user.disabled', 'sp_user.enabled', 'member.invited', 'member.joined']));
  });
});
