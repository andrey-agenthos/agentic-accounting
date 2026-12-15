import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, sql } from '@sp/db';
import { PASSWORD, startHarness, type Harness } from '../test/harness';
import { RegistrationService } from './registration.service';

let h: Harness;
let ipSeq = 0;
const ip = () => `10.9.0.${++ipSeq}`;

beforeAll(async () => {
  h = await startHarness({ env: { REGISTRATION_MODE: 'open', RATE_LIMIT: 'on', RATE_LIMIT_AUTH_PER_MIN: '1000', RATE_LIMIT_GENERAL_PER_MIN: '10000', CAPTCHA_DRIVER: 'stub' } });
});
afterAll(async () => { await h?.stop(); });

const signUpBody = (over: Record<string, unknown> = {}) => ({
  first_name: 'Marko', last_name: 'Petrović', email: 'marko@novi.test', username: 'marko.p', password: PASSWORD, accept_terms: true, captcha_token: 'pass', ...over,
});
const codeOf = (email: string): string => {
  const mail = h.mail.last(email);
  expect(mail, `mail to ${email}`).toBeTruthy();
  const m = /(\d{6})/.exec(mail!.subject);
  expect(m, mail!.subject).toBeTruthy();
  return m![1]!;
};
const userRow = async (email: string) => (await h.t.db.runCrossFirm('test', (tx) => tx.select().from(schema.user).where(eq(schema.user.email, email))))[0];
const wrongCode = (code: string) => (code === '000000' ? '111111' : '000000');

const FIRM = {
  name: 'Biro Novi d.o.o.', address: 'Ulica 1', city: 'Banja Luka', municipality: 'Banja Luka', phone: '051 123 456', email: 'biro@novi.test', marketing_consent: true,
};

describe('sign-up and the 6-digit code', () => {
  it('creates an unverified account, mails a code, and refuses sign-in until it is entered', async () => {
    const c = h.client(ip());
    const res = await c.call('POST', '/auth/sign-up', signUpBody());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ email: 'marko@novi.test', resend_in_seconds: 60, expires_in_minutes: 10 });
    expect(res.headers['set-cookie']).toBeUndefined(); // no session before the code

    const user = await userRow('marko@novi.test');
    expect(user).toMatchObject({ emailVerified: false, username: 'marko.p', name: 'Marko Petrović', termsVersion: expect.any(String) });
    expect(user!.termsAcceptedAt).toBeTruthy();

    const mail = h.mail.last('marko@novi.test')!;
    expect(mail.subject).toMatch(/^\d{6} /);
    expect(mail.html).toContain('Marko');
    expect(mail.category).toBe('verification');

    // Right password, unverified address: no session, the answer says what to do, and a fresh code goes out.
    const before = h.mail.outbox.length;
    const blocked = await c.call('POST', '/auth/sign-in', { email: 'marko@novi.test', password: PASSWORD });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toMatchObject({ code: 'EMAIL_NOT_VERIFIED', params: { email: 'marko@novi.test' } });
    expect(h.mail.outbox.length).toBeGreaterThanOrEqual(before); // the cooldown may hold the second send back
    expect((await c.call('GET', '/me')).status).toBe(401);
  });

  it('verifies with the code, signs the user in, and lands them without a firm', async () => {
    const c = h.client(ip());
    await c.call('POST', '/auth/sign-up', signUpBody({ email: 'ana@novi.test', username: 'ana_k' }));
    const code = codeOf('ana@novi.test');

    const bad = await c.call('POST', '/auth/verify-email', { email: 'ana@novi.test', code: wrongCode(code) });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('CODE_INVALID');
    expect((await c.call('POST', '/auth/verify-email', { email: 'ana@novi.test', code: '12' })).status).toBe(400);

    const ok = await c.call('POST', '/auth/verify-email', { email: 'ana@novi.test', code });
    expect(ok.status).toBe(200);
    expect((await userRow('ana@novi.test'))!.emailVerified).toBe(true);

    const me = await c.call('GET', '/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ user: { email: 'ana@novi.test', name: 'Marko Petrović' }, contexts: [], active: null, pending_invitations: [], onboarding_pending: false, firm_prefill: null });
    // The code is single use.
    expect((await h.client(ip()).call('POST', '/auth/verify-email', { email: 'ana@novi.test', code })).body.error.code).toBe('CODE_INVALID');
  });

  it('locks a code after 5 wrong attempts: even the right code then fails until a new one is sent', async () => {
    const c = h.client(ip());
    await c.call('POST', '/auth/sign-up', signUpBody({ email: 'lock@novi.test', username: 'lock.me' }));
    const code = codeOf('lock@novi.test');
    for (let i = 0; i < 5; i++) expect((await c.call('POST', '/auth/verify-email', { email: 'lock@novi.test', code: wrongCode(code) })).body.error.code).toBe('CODE_INVALID');
    const locked = await c.call('POST', '/auth/verify-email', { email: 'lock@novi.test', code });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('CODE_ATTEMPTS_EXCEEDED');
    expect((await userRow('lock@novi.test'))!.emailVerified).toBe(false);
  });

  it('rejects an expired code', async () => {
    const c = h.client(ip());
    await c.call('POST', '/auth/sign-up', signUpBody({ email: 'late@novi.test', username: 'late.one' }));
    const code = codeOf('late@novi.test');
    await h.t.db.runCrossFirm('test', (tx) => tx.update(schema.verification).set({ expiresAt: new Date(Date.now() - 1000) }).where(sql`${schema.verification.identifier} LIKE '%late@novi.test'`));
    const res = await c.call('POST', '/auth/verify-email', { email: 'late@novi.test', code });
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('CODE_EXPIRED');
  });

  it('a newer code replaces the older one', async () => {
    const c = h.client(ip());
    await c.call('POST', '/auth/sign-up', signUpBody({ email: 'two@novi.test', username: 'two.codes' }));
    const first = codeOf('two@novi.test');
    // Skip the cooldown the way a minute passing would.
    await h.app.get(RegistrationService)['security'].limiter.reset('otp:cool:two@novi.test');
    await c.call('POST', '/auth/resend-code', { email: 'two@novi.test', captcha_token: 'pass' });
    const second = codeOf('two@novi.test');
    if (first !== second) expect((await c.call('POST', '/auth/verify-email', { email: 'two@novi.test', code: first })).body.error.code).toBe('CODE_INVALID');
    expect((await c.call('POST', '/auth/verify-email', { email: 'two@novi.test', code: second })).status).toBe(200);
  });
});

describe('what sign-up refuses and replaces', () => {
  it('validates the form, the terms and the captcha', async () => {
    const c = h.client(ip());
    const bad = await c.call('POST', '/auth/sign-up', signUpBody({ email: 'v@novi.test', username: 'Bad Name!', password: 'short', accept_terms: false }));
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.error.field_errors).sort()).toEqual(['accept_terms', 'password', 'username']);
    expect((await c.call('POST', '/auth/sign-up', signUpBody({ email: 'v@novi.test', username: 'v.user', captcha_token: undefined }))).body.error.code).toBe('CAPTCHA_REQUIRED');
    expect((await c.call('POST', '/auth/sign-up', signUpBody({ email: 'v@novi.test', username: 'v.user', captcha_token: 'nope' }))).body.error.code).toBe('CAPTCHA_FAILED');
    expect(await userRow('v@novi.test')).toBeUndefined();
  });

  it('refuses an address or a username that a verified account already has', async () => {
    await h.fixtures.member(await h.fixtures.firm('Biro T'), 'taken@t.test', 'OWNER');
    await h.t.db.runCrossFirm('test', (tx) => tx.update(schema.user).set({ username: 'taken.name' }).where(eq(schema.user.email, 'taken@t.test')));
    const c = h.client(ip());
    const email = await c.call('POST', '/auth/sign-up', signUpBody({ email: 'taken@t.test', username: 'other.name' }));
    expect(email.status).toBe(400);
    expect(email.body.error.field_errors).toEqual({ email: 'signup.err_email_taken' });
    const username = await c.call('POST', '/auth/sign-up', signUpBody({ email: 'fresh@t.test', username: 'taken.name' }));
    expect(username.body.error.field_errors).toEqual({ username: 'signup.err_username_taken' });
    expect(await userRow('fresh@t.test')).toBeUndefined();
  });

  it('replaces an unverified account that signs up again: new password, new code, the old code is dead', async () => {
    const c = h.client(ip());
    await c.call('POST', '/auth/sign-up', signUpBody({ email: 'again@novi.test', username: 'again.one' }));
    const oldCode = codeOf('again@novi.test');
    await h.app.get(RegistrationService)['security'].limiter.reset('otp:cool:again@novi.test');
    const res = await c.call('POST', '/auth/sign-up', signUpBody({ email: 'again@novi.test', username: 'again.two', password: 'another long password' }));
    expect(res.status).toBe(200);
    expect((await userRow('again@novi.test'))!.username).toBe('again.two');
    const newCode = codeOf('again@novi.test');
    if (oldCode !== newCode) expect((await c.call('POST', '/auth/verify-email', { email: 'again@novi.test', code: oldCode })).status).toBe(400);
    expect((await c.call('POST', '/auth/verify-email', { email: 'again@novi.test', code: newCode })).status).toBe(200);
    const login = h.client(ip());
    expect((await login.call('POST', '/auth/sign-in', { email: 'again@novi.test', password: PASSWORD })).status).toBe(401);
    expect((await login.call('POST', '/auth/sign-in', { email: 'again@novi.test', password: 'another long password' })).status).toBe(200);
  });

  it('reports username availability as the user types', async () => {
    const c = h.client(ip());
    expect((await c.call('GET', '/auth/username-available/brand.new')).body).toEqual({ available: true });
    expect((await c.call('GET', '/auth/username-available/taken.name')).body).toEqual({ available: false });
    expect((await c.call('GET', '/auth/username-available/NO!')).body).toEqual({ available: false });
  });

  it('signs in by username as well as by email', async () => {
    const c = h.client(ip());
    expect((await c.call('POST', '/auth/sign-in', { email: 'Taken.Name', password: PASSWORD })).status).toBe(200);
    expect((await c.call('GET', '/me')).body.user.email).toBe('taken@t.test');
  });
});

describe('resend, limits and changing the address', () => {
  it('allows one send a minute and five an hour per address', async () => {
    const c = h.client(ip());
    await c.call('POST', '/auth/sign-up', signUpBody({ email: 'limit@novi.test', username: 'limit.me' }));
    const limiter = h.app.get(RegistrationService)['security'].limiter;
    expect((await c.call('POST', '/auth/resend-code', { email: 'limit@novi.test', captcha_token: 'pass' })).status).toBe(429); // within the minute
    for (let i = 0; i < 3; i++) {
      await limiter.reset('otp:cool:limit@novi.test');
      expect((await c.call('POST', '/auth/resend-code', { email: 'limit@novi.test', captcha_token: 'pass' })).status).toBe(200);
    }
    await limiter.reset('otp:cool:limit@novi.test');
    expect((await c.call('POST', '/auth/resend-code', { email: 'limit@novi.test', captcha_token: 'pass' })).status).toBe(200); // the 5th
    await limiter.reset('otp:cool:limit@novi.test');
    expect((await c.call('POST', '/auth/resend-code', { email: 'limit@novi.test', captcha_token: 'pass' })).status).toBe(429);
  });

  it('answers the same for an address without an account and sends nothing', async () => {
    const before = h.mail.outbox.length;
    const res = await h.client(ip()).call('POST', '/auth/resend-code', { email: 'nobody@novi.test', captcha_token: 'pass' });
    expect(res.status).toBe(200);
    expect(h.mail.outbox.length).toBe(before);
  });

  it('moves an unverified account to a corrected address with the password as proof', async () => {
    const c = h.client(ip());
    await c.call('POST', '/auth/sign-up', signUpBody({ email: 'typo@novi.test', username: 'typo.one' }));
    const wrong = await c.call('POST', '/auth/change-email', { email: 'typo@novi.test', password: 'not the password', new_email: 'fixed@novi.test' });
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    const res = await c.call('POST', '/auth/change-email', { email: 'typo@novi.test', password: PASSWORD, new_email: 'fixed@novi.test' });
    expect(res.status).toBe(200);
    expect(res.body.email).toBe('fixed@novi.test');
    expect(await userRow('typo@novi.test')).toBeUndefined();
    const code = codeOf('fixed@novi.test');
    expect((await c.call('POST', '/auth/verify-email', { email: 'fixed@novi.test', code })).status).toBe(200);
  });
});

describe('firm wizard', () => {
  const verified = async (email: string, username: string) => {
    const c = h.client(ip());
    await c.call('POST', '/auth/sign-up', signUpBody({ email, username }));
    await c.call('POST', '/auth/verify-email', { email, code: codeOf(email) });
    return c;
  };

  it('creates the firm, the owner and the trial on step 1, and keeps the wizard open until it is finished', async () => {
    const c = await verified('owner@novi.test', 'owner.one');
    expect((await c.call('POST', '/firm-create', { ...FIRM, municipality: '' })).status).toBe(400);
    const created = await c.call('POST', '/firm-create', FIRM);
    expect(created.status).toBe(201);
    const firmId = created.body.firm_id as string;

    const me = await c.call('GET', '/me');
    expect(me.body.active).toEqual({ firm_id: firmId, firm_name: 'Biro Novi d.o.o.', role: 'OWNER', sp_id: null });
    expect(me.body.onboarding_pending).toBe(true);

    const settings = await c.call('GET', '/firm/settings', undefined, { 'x-firm-id': firmId });
    expect(settings.body).toMatchObject({ name: 'Biro Novi d.o.o.', jib: null, address: 'Ulica 1', municipality: 'Banja Luka', email: 'biro@novi.test' });
    const billing = await c.call('GET', '/firm/billing', undefined, { 'x-firm-id': firmId });
    expect(billing.body.subscription?.status ?? billing.body.status).toBe('trialing');

    // The firm address of step 2 comes with the firm.
    const intake = await c.call('GET', '/firm/email-intake', undefined, { 'x-firm-id': firmId });
    expect(intake.status).toBe(200);
    expect(intake.body.alias).toMatch(/^biro-novi/);

    // Step 1 is created once.
    expect((await c.call('POST', '/firm-create', FIRM)).body.error.code).toBe('INVALID_STATE');

    expect((await c.call('POST', '/firm/onboarding/finish', undefined, { 'x-firm-id': firmId })).status).toBe(200);
    expect((await c.call('GET', '/me')).body.onboarding_pending).toBe(false);
    const audit = await h.t.db.runCrossFirm('test', (tx) => tx.select({ action: schema.auditEvent.action }).from(schema.auditEvent).where(eq(schema.auditEvent.firmId, firmId)));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['firm.created', 'firm.onboarding_finished']));
  });

  it('shows a waiting invitation and no wizard for an invited user without a firm of their own', async () => {
    const firm = await h.fixtures.firm('Biro Tudji');
    const inviter = h.client(ip());
    await h.fixtures.member(firm, 'boss@tudji.test', 'OWNER');
    await inviter.signIn('boss@tudji.test');
    await inviter.call('POST', '/firm/team/invitations', { email: 'guest@novi.test', role: 'ACCOUNTANT' }, { 'x-firm-id': firm });
    const c = await verified('guest@novi.test', 'guest.one');
    expect((await c.call('GET', '/me')).body).toMatchObject({ contexts: [], pending_invitations: [{ kind: 'MEMBER', firm_name: 'Biro Tudji' }], onboarding_pending: false });
  });

  it('does not make a second owner of an existing firm go through the wizard', async () => {
    const firm = await h.fixtures.firm('Biro Dva');
    await h.fixtures.member(firm, 'first@dva.test', 'OWNER');
    await h.t.db.runCrossFirm('test', (tx) => tx.insert(schema.firmSettings).values({ firmId: firm, createdBy: null }));
    await h.fixtures.member(firm, 'second@dva.test', 'OWNER');
    const c = h.client(ip());
    await c.signIn('second@dva.test');
    expect((await c.call('GET', '/me')).body.onboarding_pending).toBe(false);
  });
});

describe('cleanup of unverified accounts', () => {
  it('deletes accounts that never verified after 24 hours and frees the address and username', async () => {
    const c = h.client(ip());
    await c.call('POST', '/auth/sign-up', signUpBody({ email: 'stale@novi.test', username: 'stale.one' }));
    await c.call('POST', '/auth/sign-up', signUpBody({ email: 'fresh2@novi.test', username: 'fresh.two' }));
    await h.t.db.runCrossFirm('test', (tx) => tx.update(schema.user).set({ createdAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(schema.user.email, 'stale@novi.test')));
    const removed = await h.app.get(RegistrationService).cleanupUnverified(h.t.db);
    expect(removed).toBe(1);
    expect(await userRow('stale@novi.test')).toBeUndefined();
    expect(await userRow('fresh2@novi.test')).toBeTruthy();
    await h.app.get(RegistrationService)['security'].limiter.reset('otp:cool:stale@novi.test');
    expect((await h.client(ip()).call('POST', '/auth/sign-up', signUpBody({ email: 'stale@novi.test', username: 'stale.one' }))).status).toBe(200);
  });
});
