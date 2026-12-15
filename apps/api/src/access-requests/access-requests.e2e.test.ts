import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, schema } from '@sp/db';
import type { OutgoingEmail } from '../platform/email';
import { PASSWORD, startHarness, type Harness } from '../test/harness';
import { RegistrationService } from '../registration/registration.service';
import { AccessRequestsService } from './access-requests.service';

const OPERATOR = 'operator@example.test';
let h: Harness;
let ipSeq = 0;
const ip = () => `10.27.0.${++ipSeq}`;

beforeAll(async () => {
  h = await startHarness({
    env: {
      REGISTRATION_MODE: 'request',
      CAPTCHA_DRIVER: 'stub',
      RATE_LIMIT: 'on',
      RATE_LIMIT_AUTH_PER_MIN: '1000',
      RATE_LIMIT_GENERAL_PER_MIN: '10000',
      OPERATOR_EMAILS: OPERATOR,
    },
  });
});
afterAll(async () => {
  await h?.stop();
});

const requestBody = (email: string, over: Record<string, unknown> = {}) => ({
  first_name: 'Ana',
  last_name: 'Kovač',
  email,
  phone: '065 123 456',
  firm_name: `Biro ${email.split('@')[0]}`,
  city: 'Banja Luka',
  sp_count_band: '11-30',
  current_tool: 'Excel',
  contact_channel: 'VIBER',
  message: 'Zovite poslije 10',
  locale: 'ba',
  consent: true,
  captcha_token: 'pass',
  ...over,
});
const signUpBody = (
  email: string,
  accessToken: string | undefined,
  over: Record<string, unknown> = {},
) => ({
  first_name: 'Ana',
  last_name: 'Kovač',
  email,
  username: `u.${email.split('@')[0]!.replace(/[^a-z0-9]/g, '')}`,
  password: PASSWORD,
  accept_terms: true,
  captcha_token: 'pass',
  ...(accessToken ? { access_token: accessToken } : {}),
  ...over,
});

const mailsTo = (to: string, category?: string) =>
  h.mail.outbox.filter((m) => m.to === to && (!category || m.category === category));
const lastMail = (to: string, category: string): OutgoingEmail => {
  const m = mailsTo(to, category).at(-1);
  expect(m, `${category} mail to ${to}`).toBeTruthy();
  return m!;
};
/** The review link of the newest alert about this requester. */
const reviewTokenOf = (email: string): string => {
  const alert = [...mailsTo(OPERATOR, 'access_alert')]
    .reverse()
    .find((m) => m.text.includes(email));
  expect(alert, `alert about ${email}`).toBeTruthy();
  return decodeURIComponent(/\/access-review\?token=([^\s]+)/.exec(alert!.text)![1]!);
};
const signupTokenOf = (email: string): string =>
  decodeURIComponent(
    /\/signup\?access=([^\s]+)/.exec(lastMail(email, 'access_approved').text)![1]!,
  );
const rowsOf = (email: string) =>
  h.t.db.runCrossFirm('test', (tx) =>
    tx.select().from(schema.accessRequest).where(eq(schema.accessRequest.email, email)),
  );
const rowOf = async (email: string) => (await rowsOf(email)).at(-1);
const userRow = async (email: string) =>
  (
    await h.t.db.runCrossFirm('test', (tx) =>
      tx.select().from(schema.user).where(eq(schema.user.email, email)),
    )
  )[0];
const codeOf = (email: string) => /(\d{6})/.exec(lastMail(email, 'verification').subject)![1]!;

/** Submit, then approve from the review page: returns the client, the review token and the sign-up token. */
async function approved(email: string) {
  const c = h.client(ip());
  expect((await c.call('POST', '/access-requests', requestBody(email))).status).toBe(200);
  const review = reviewTokenOf(email);
  expect(
    (await c.call('POST', '/access-requests/review/decide', { token: review, action: 'APPROVE' }))
      .status,
  ).toBe(200);
  return { c, review, signup: signupTokenOf(email) };
}

/** Sign up through the link and enter the code: returns the signed-in client. */
async function registered(email: string) {
  const { review, signup } = await approved(email);
  const c = h.client(ip());
  expect((await c.call('POST', '/auth/sign-up', signUpBody(email, signup))).status).toBe(200);
  expect((await c.call('POST', '/auth/verify-email', { email, code: codeOf(email) })).status).toBe(
    200,
  );
  return { c, review, signup };
}

const expectLinkInvalid = async (token: string, email: string) => {
  const c = h.client(ip());
  const preview = await c.call('POST', '/access-requests/signup/preview', { token });
  expect(preview.status).toBe(404);
  expect(preview.body.error.code).toBe('ACCESS_LINK_INVALID');
  // The one-a-minute code cooldown runs before the link check; skip it the way a minute passing would.
  await h.app.get(RegistrationService)['security'].limiter.reset(`otp:cool:${email}`);
  const signUp = await c.call(
    'POST',
    '/auth/sign-up',
    signUpBody(email, token, { username: `x.${Math.random().toString(36).slice(2, 10)}` }),
  );
  expect(signUp.body.error.code).toBe('ACCESS_LINK_INVALID');
};

describe('access requests (business 27.13)', () => {
  it('AC-27.1 in request mode sign-up without a link is refused by the server', async () => {
    const c = h.client(ip());
    expect((await c.call('GET', '/public-config')).body).toEqual({ registration_mode: 'request' });
    const res = await c.call('POST', '/auth/sign-up', signUpBody('nolink@biro.test', undefined));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('REGISTRATION_CLOSED');
    expect(await userRow('nolink@biro.test')).toBeUndefined();
  });

  it('AC-27.2 a submit stores a PENDING request, alerts the operator with every field and confirms to the requester', async () => {
    const c = h.client(ip());
    const res = await c.call(
      'POST',
      '/access-requests',
      requestBody(' Ana.Two@Biro.TEST ', { firm_name: ' Biro ana.two ' }),
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });

    const row = await rowOf('ana.two@biro.test');
    expect(row).toMatchObject({
      status: 'PENDING',
      firstName: 'Ana',
      lastName: 'Kovač',
      phone: '065 123 456',
      firmName: 'Biro ana.two',
      city: 'Banja Luka',
      spCountBand: '11-30',
      currentTool: 'Excel',
      contactChannel: 'VIBER',
      message: 'Zovite poslije 10',
      locale: 'ba',
      consentVersion: expect.any(String),
      signupTokenHash: null,
    });
    expect(row!.consentAt).toBeTruthy();

    const alert = lastMail(OPERATOR, 'access_alert');
    expect(alert.subject).toBe('Novi zahtjev za pristup: Biro ana.two (Ana Kovač)');
    for (const v of [
      'ana.two@biro.test',
      '065 123 456',
      'Banja Luka',
      '11 do 30',
      'Excel',
      'Viber',
      'Zovite poslije 10',
      'http://localhost:5173/access-review?token=',
    ])
      expect(alert.text).toContain(v);
    expect(alert.text).not.toContain(row!.reviewTokenHash); // the link carries the token, never its hash

    const confirmation = lastMail('ana.two@biro.test', 'access_received');
    expect(confirmation.text).toContain('u roku od jednog radnog dana');
    expect(confirmation.replyTo).toBe(OPERATOR);
  });

  it('AC-27.3 opening the review link ten times changes nothing; Odobri approves and mails the same link that the page shows', async () => {
    const c = h.client(ip());
    await c.call('POST', '/access-requests', requestBody('three@biro.test'));
    const token = reviewTokenOf('three@biro.test');
    const before = await rowOf('three@biro.test');
    const mailCount = h.mail.outbox.length;
    for (let i = 0; i < 10; i++) {
      const preview = await c.call('POST', '/access-requests/review/preview', { token });
      expect(preview.status).toBe(200);
      expect(preview.body).toMatchObject({
        status: 'PENDING',
        email: 'three@biro.test',
        firm_name: 'Biro three',
        sp_count_band: '11-30',
        contact_channel: 'VIBER',
      });
      expect(Object.keys(preview.body).filter((k) => /token|hash|link/.test(k))).toEqual([]);
    }
    expect(await rowOf('three@biro.test')).toEqual(before);
    expect(h.mail.outbox.length).toBe(mailCount);

    const decided = await c.call('POST', '/access-requests/review/decide', {
      token,
      action: 'APPROVE',
      note: 'zvao 15.12., dogovoren termin u petak',
    });
    expect(decided.status).toBe(200);
    expect(decided.body).toMatchObject({
      status: 'APPROVED',
      operator_note: 'zvao 15.12., dogovoren termin u petak',
      signup_link: expect.stringMatching(/^http:\/\/localhost:5173\/signup\?access=/),
    });
    expect(decided.body.signup_expires_at).toBeTruthy();
    expect((await rowOf('three@biro.test'))!.status).toBe('APPROVED');
    expect(lastMail('three@biro.test', 'access_approved').text).toContain(decided.body.signup_link);
    // Approving twice is not a thing: the page offers "Novi link" instead.
    expect(
      (await c.call('POST', '/access-requests/review/decide', { token, action: 'APPROVE' })).body
        .error.code,
    ).toBe('INVALID_STATE');
    expect(
      (await c.call('POST', '/access-requests/review/preview', { token: 'not-a-token' })).body.error
        .code,
    ).toBe('ACCESS_LINK_INVALID');
  });

  it('AC-27.4 the sign-up link prefills the form, and the code step makes the request REGISTERED and tells the operator', async () => {
    const email = 'four@biro.test';
    const { signup } = await approved(email);
    const c = h.client(ip());
    const preview = await c.call('POST', '/access-requests/signup/preview', { token: signup });
    expect(preview.body).toEqual({
      first_name: 'Ana',
      last_name: 'Kovač',
      email,
      expires_at: expect.any(String),
    });

    expect(
      (
        await c.call(
          'POST',
          '/auth/sign-up',
          signUpBody(email, signup, { first_name: 'Ana Marija' }),
        )
      ).status,
    ).toBe(200);
    // Until the code is accepted the link keeps working (business R-27.23).
    expect((await rowOf(email))!.status).toBe('APPROVED');
    expect(
      (await c.call('POST', '/access-requests/signup/preview', { token: signup })).status,
    ).toBe(200);

    expect(
      (await c.call('POST', '/auth/verify-email', { email, code: codeOf(email) })).status,
    ).toBe(200);
    const row = await rowOf(email);
    expect(row).toMatchObject({
      status: 'REGISTERED',
      signupTokenHash: null,
      signupExpiresAt: null,
    });
    expect(row!.registeredAt).toBeTruthy();
    expect(lastMail(OPERATOR, 'access_alert').subject).toBe(
      'Ana Kovač (Biro four) je završio/la registraciju',
    );

    const me = await c.call('GET', '/me');
    expect(me.body).toMatchObject({
      user: { email, name: 'Ana Marija Kovač' },
      contexts: [],
      active: null,
    });
  });

  it('AC-27.4a the firm wizard gets the firm name, phone and city of the request, and nobody else does', async () => {
    const email = 'prefill@biro.test';
    const { c } = await registered(email);
    expect((await c.call('GET', '/me')).body.firm_prefill).toEqual({
      name: 'Biro prefill',
      phone: '065 123 456',
      city: 'Banja Luka',
    });

    const created = await c.call('POST', '/firm-create', {
      name: 'Biro Prefill d.o.o.',
      city: 'Doboj',
      municipality: 'Doboj',
      phone: '053 111 222',
      email,
    });
    expect(created.status).toBe(201);
    expect((await c.call('GET', '/me')).body.firm_prefill).toBeNull();

    // A user who signed up while registration was open has no request behind them.
    h.env.REGISTRATION_MODE = 'open';
    try {
      const open = h.client(ip());
      expect(
        (await open.call('POST', '/auth/sign-up', signUpBody('open@biro.test', undefined))).status,
      ).toBe(200);
      expect(
        (
          await open.call('POST', '/auth/verify-email', {
            email: 'open@biro.test',
            code: codeOf('open@biro.test'),
          })
        ).status,
      ).toBe(200);
      expect((await open.call('GET', '/me')).body).toMatchObject({
        contexts: [],
        firm_prefill: null,
      });
    } finally {
      h.env.REGISTRATION_MODE = 'request';
    }
  });

  it('AC-27.5 a sign-up link dies after registration, after Novi link, after Odbij and after 14 days, always with the same answer', async () => {
    const used = await registered('used@biro.test');
    await expectLinkInvalid(used.signup, 'used@biro.test');
    // A registered request is final.
    for (const action of ['APPROVE', 'NEW_LINK', 'DECLINE']) {
      expect(
        (
          await h
            .client(ip())
            .call('POST', '/access-requests/review/decide', { token: used.review, action })
        ).body.error.code,
      ).toBe('INVALID_STATE');
    }

    const replaced = await approved('newlink@biro.test');
    const next = await replaced.c.call('POST', '/access-requests/review/decide', {
      token: replaced.review,
      action: 'NEW_LINK',
    });
    expect(next.status).toBe(200);
    const fresh = decodeURIComponent(/access=([^\s]+)$/.exec(next.body.signup_link)![1]!);
    expect(signupTokenOf('newlink@biro.test')).toBe(fresh);
    await expectLinkInvalid(replaced.signup, 'newlink@biro.test');
    expect(
      (await h.client(ip()).call('POST', '/access-requests/signup/preview', { token: fresh }))
        .status,
    ).toBe(200);

    const declined = await approved('declined@biro.test');
    const d = await declined.c.call('POST', '/access-requests/review/decide', {
      token: declined.review,
      action: 'DECLINE',
    });
    expect(d.body).toMatchObject({
      status: 'DECLINED',
      signup_link: null,
      signup_expires_at: null,
    });
    await expectLinkInvalid(declined.signup, 'declined@biro.test');

    const expired = await approved('expired@biro.test');
    await h.t.db.runCrossFirm('test', (tx) =>
      tx
        .update(schema.accessRequest)
        .set({ signupExpiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.accessRequest.email, 'expired@biro.test')),
    );
    await expectLinkInvalid(expired.signup, 'expired@biro.test');
    expect((await rowOf('expired@biro.test'))!.status).toBe('APPROVED'); // no separate expired state
  });

  it('AC-27.6 signing up through a link with another email than the approved one is refused', async () => {
    const { signup } = await approved('six@biro.test');
    const res = await h
      .client(ip())
      .call('POST', '/auth/sign-up', signUpBody('someone.else@biro.test', signup));
    expect(res.status).toBe(400);
    expect(res.body.error.field_errors).toEqual({ email: 'signup.err_email_mismatch' });
    expect(await userRow('someone.else@biro.test')).toBeUndefined();
    expect((await rowOf('six@biro.test'))!.status).toBe('APPROVED');
  });

  it('AC-27.7 asking again while PENDING updates the request without a second alert; a verified account gets no request', async () => {
    const email = 'seven@biro.test';
    await h.client(ip()).call('POST', '/access-requests', requestBody(email));
    const alerts = mailsTo(OPERATOR, 'access_alert').length;
    const received = mailsTo(email, 'access_received').length;
    const again = await h
      .client(ip())
      .call(
        'POST',
        '/access-requests',
        requestBody(email, { phone: '066 999 888', firm_name: 'Biro Sedam' }),
      );
    expect(again.body).toEqual({ ok: true });
    expect(await rowsOf(email)).toHaveLength(1);
    expect(await rowOf(email)).toMatchObject({
      status: 'PENDING',
      phone: '066 999 888',
      firmName: 'Biro Sedam',
    });
    expect(mailsTo(OPERATOR, 'access_alert')).toHaveLength(alerts);
    expect(mailsTo(email, 'access_received')).toHaveLength(received);

    await h.fixtures.member(await h.fixtures.firm('Biro Postoji'), 'exists@biro.test', 'OWNER');
    const exists = await h
      .client(ip())
      .call('POST', '/access-requests', requestBody('exists@biro.test'));
    expect(exists.status).toBe(200);
    expect(exists.body).toEqual({ ok: true });
    expect(await rowsOf('exists@biro.test')).toHaveLength(0);
    expect(lastMail('exists@biro.test', 'access_exists').subject).toBe('Već imate nalog');

    // Approved and not used: a repeated request mails a fresh link and the old one stops working (business 27.4.1).
    const { signup } = await approved('again@biro.test');
    expect(
      (await h.client(ip()).call('POST', '/access-requests', requestBody('again@biro.test'))).body,
    ).toEqual({ ok: true });
    const fresh = signupTokenOf('again@biro.test');
    expect(fresh).not.toBe(signup);
    await expectLinkInvalid(signup, 'again@biro.test');
    expect(
      (await h.client(ip()).call('POST', '/access-requests/signup/preview', { token: fresh }))
        .status,
    ).toBe(200);
  });

  it('AC-27.8 Odbij sends nothing to the requester, and a declined request can be approved later', async () => {
    const email = 'eight@biro.test';
    const c = h.client(ip());
    await c.call('POST', '/access-requests', requestBody(email));
    const token = reviewTokenOf(email);
    const before = mailsTo(email).length;
    const declined = await c.call('POST', '/access-requests/review/decide', {
      token,
      action: 'DECLINE',
      note: 'nije računovođa',
    });
    expect(declined.body).toMatchObject({
      status: 'DECLINED',
      operator_note: 'nije računovođa',
      signup_link: null,
    });
    expect(mailsTo(email)).toHaveLength(before);

    const approvedNow = await c.call('POST', '/access-requests/review/decide', {
      token,
      action: 'APPROVE',
    });
    expect(approvedNow.body).toMatchObject({
      status: 'APPROVED',
      operator_note: 'nije računovođa',
    });
    expect(lastMail(email, 'access_approved').text).toContain(approvedNow.body.signup_link);

    // Declined, then asked again: a new request, and the alert says when the earlier one was declined.
    const other = 'eight.b@biro.test';
    await c.call('POST', '/access-requests', requestBody(other));
    await c.call('POST', '/access-requests/review/decide', {
      token: reviewTokenOf(other),
      action: 'DECLINE',
    });
    await h.client(ip()).call('POST', '/access-requests', requestBody(other));
    const rows = await rowsOf(other);
    expect(rows.map((r) => r.status).sort()).toEqual(['DECLINED', 'PENDING']);
    expect(rows.find((r) => r.status === 'PENDING')!.previousDeclinedAt).toBeTruthy();
    expect(lastMail(OPERATOR, 'access_alert').text).toContain(
      'Raniji zahtjev s ove adrese je odbijen',
    );
  });

  it('AC-27.9 with the alert email failing the request is still stored and its review link is in the log', async () => {
    const email = 'nine@biro.test';
    const logged: string[] = [];
    const errors: string[] = [];
    const logSpy = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation((m: unknown) => void logged.push(String(m)));
    const errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation((m: unknown) => void errors.push(String(m)));
    const deliver = vi.spyOn(h.mail, 'deliver').mockImplementation(async (m) => {
      if (m.to === OPERATOR) throw new Error('provider down');
      h.mail.outbox.push(m);
      return {};
    });
    try {
      const res = await h.client(ip()).call('POST', '/access-requests', requestBody(email));
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true });
    } finally {
      deliver.mockRestore();
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
    expect((await rowOf(email))!.status).toBe('PENDING');
    const line = logged
      .map((l) => {
        try {
          return JSON.parse(l) as Record<string, string>;
        } catch {
          return {};
        }
      })
      .find(
        (l) => l.event === 'access.requested' && l.email_domain === 'biro.test' && l.review_link,
      );
    expect(line?.review_link).toMatch(/^http:\/\/localhost:5173\/access-review\?token=/);
    expect(line).not.toHaveProperty('email');
    expect(errors.some((e) => e.includes('access.mail_failed'))).toBe(true);
    // The requester's confirmation still went out.
    expect(lastMail(email, 'access_received')).toBeTruthy();
  });

  it('AC-27.10 the sixth request from one IP within an hour is refused; a filled trap field stores nothing', async () => {
    const c = h.client('10.27.99.1');
    for (let i = 1; i <= 5; i++)
      expect(
        (await c.call('POST', '/access-requests', requestBody(`flood${i}@biro.test`))).status,
      ).toBe(200);
    const sixth = await c.call('POST', '/access-requests', requestBody('flood6@biro.test'));
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('RATE_LIMITED');
    expect(await rowsOf('flood6@biro.test')).toHaveLength(0);

    const mails = h.mail.outbox.length;
    const bot = await h
      .client(ip())
      .call(
        'POST',
        '/access-requests',
        requestBody('bot@biro.test', { website: 'http://spam.test' }),
      );
    expect(bot.status).toBe(200);
    expect(bot.body).toEqual({ ok: true });
    expect(await rowsOf('bot@biro.test')).toHaveLength(0);
    expect(h.mail.outbox.length).toBe(mails);

    // Validation and the captcha still apply.
    expect(
      (
        await h
          .client(ip())
          .call(
            'POST',
            '/access-requests',
            requestBody('v@biro.test', { phone: '1', consent: false }),
          )
      ).status,
    ).toBe(400);
    expect(
      (
        await h
          .client(ip())
          .call(
            'POST',
            '/access-requests',
            requestBody('v@biro.test', { captcha_token: undefined }),
          )
      ).body.error.code,
    ).toBe('CAPTCHA_REQUIRED');
  });

  it('AC-27.11 an invited team member and an invited SP user join while registration is by request', async () => {
    const firm = await h.fixtures.firm('Biro Pozivi');
    await h.fixtures.subscribe(firm);
    const sp = await h.fixtures.sp(firm, 'SP Pozivi');
    await h.fixtures.member(firm, 'boss@pozivi.test', 'OWNER');
    const owner = h.client(ip());
    await owner.signIn('boss@pozivi.test');
    const tokenOf = (email: string) =>
      decodeURIComponent(/token=([^\s]+)/.exec(lastMail(email, 'invitation').text)![1]!);

    expect(
      (
        await owner.call('POST', '/firm/team/invitations', {
          email: 'member@pozivi.test',
          role: 'ACCOUNTANT',
        })
      ).status,
    ).toBe(201);
    expect(
      (await owner.call('POST', `/sp/${sp}/user/invitation`, { email: 'spuser@pozivi.test' }))
        .status,
    ).toBeLessThan(300);

    for (const email of ['member@pozivi.test', 'spuser@pozivi.test']) {
      const anon = h.client(ip());
      expect(
        (
          await anon.call('POST', '/invitations/accept', {
            token: tokenOf(email),
            name: 'Pozvani Korisnik',
            password: PASSWORD,
          })
        ).status,
      ).toBe(200);
      const person = h.client(ip());
      expect((await person.signIn(email)).status).toBe(200);
      const me = await person.call('GET', '/me');
      expect(me.body.contexts).toHaveLength(1);
      expect(me.body.firm_prefill).toBeNull();
    }
  });
});

describe('access requests: retention, the command line and the change-email rule', () => {
  it('purges declined and unused approved requests after the retention period, never waiting or registered ones', async () => {
    const service = h.app.get(AccessRequestsService);
    const old = new Date(Date.now() - 13 * 31 * 24 * 3600_000);
    const age = (email: string, set: Record<string, unknown> = {}) =>
      h.t.db.runCrossFirm('test', (tx) =>
        tx
          .update(schema.accessRequest)
          .set({ updatedAt: old, ...set })
          .where(eq(schema.accessRequest.email, email)),
      );
    await h.client(ip()).call('POST', '/access-requests', requestBody('old.pending@biro.test'));
    await age('old.pending@biro.test');
    await age('declined@biro.test');
    await age('expired@biro.test');
    await age('used@biro.test');
    await service.purgeOld(h.t.db);
    expect(await rowsOf('old.pending@biro.test')).toHaveLength(1);
    expect(await rowsOf('declined@biro.test')).toHaveLength(0);
    expect(await rowsOf('expired@biro.test')).toHaveLength(0);
    expect(await rowsOf('used@biro.test')).toHaveLength(1);
  });

  it('approves, declines and deletes by email with the same rules as the review page', async () => {
    const service = h.app.get(AccessRequestsService);
    await h.client(ip()).call('POST', '/access-requests', requestBody('cli@biro.test'));
    const link = await service.approveByEmail(h.t.db, 'CLI@biro.test');
    expect(link).toMatch(/\/signup\?access=/);
    expect((await rowOf('cli@biro.test'))!.status).toBe('APPROVED');
    expect(lastMail('cli@biro.test', 'access_approved').text).toContain(link);
    await service.declineByEmail(h.t.db, 'cli@biro.test');
    expect((await rowOf('cli@biro.test'))!.status).toBe('DECLINED');
    expect((await service.list(h.t.db, 'DECLINED')).some((r) => r.email === 'cli@biro.test')).toBe(
      true,
    );
    expect(await service.deleteByEmail(h.t.db, 'cli@biro.test')).toBe(1);
    expect(await rowsOf('cli@biro.test')).toHaveLength(0);
  });

  it('does not let a sign-up through a link change its address on the code screen', async () => {
    const { signup } = await approved('locked@biro.test');
    const c = h.client(ip());
    await c.call('POST', '/auth/sign-up', signUpBody('locked@biro.test', signup));
    const res = await c.call('POST', '/auth/change-email', {
      email: 'locked@biro.test',
      password: PASSWORD,
      new_email: 'other@biro.test',
    });
    expect(res.body.error.code).toBe('INVALID_STATE');
  });
});
