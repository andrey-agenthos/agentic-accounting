import { Inject, Injectable, Logger } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import {
  AppError, OTP_LENGTH, OTP_TTL_MINUTES, TERMS_VERSION, UsernameSchema,
  type FirmCreateInput, type SignUpInput,
} from '@sp/contracts';
import { and, eq, lt, newId, schema, sql, type Database } from '@sp/db';
import { renderVerificationHtml, verificationCodeEmail } from '@sp/email';
import { AccessRequestsService } from '../access-requests/access-requests.service';
import { BillingService } from '../billing/billing.service';
import { loadContexts } from '../platform/access';
import { recordAudit } from '../platform/audit';
import { hashPassword, type AuthInstance } from '../platform/auth';
import { deliverMail, type EmailTransport } from '../platform/email';
import type { PublicContext, ScopedContext, UserContext } from '../platform/operations';
import { AUTH, EMAIL } from '../platform/tokens';
import type { SecurityServices } from '../security/security';
import { SECURITY } from '../security/tokens';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A new code can be asked for after this long, at most `RESENDS_PER_HOUR` sends an hour (business 05 §5.1.2). */
export const RESEND_COOLDOWN_SECONDS = 60;
const RESENDS_PER_HOUR = 5;
const UNVERIFIED_TTL_MS = 24 * HOUR;

const fieldError = (field: string, key: string) => new AppError('VALIDATION_FAILED', undefined, { [field]: key });
const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export type CodeSent = { email: string; resend_in_seconds: number; expires_in_minutes: number };

/** What `auth.me` adds for a user who is not in a firm yet, and for an owner who has not finished the wizard. */
export type OnboardingState = {
  pending_invitations: Array<{ kind: 'MEMBER' | 'SP_USER'; firm_name: string }>;
  onboarding_pending: boolean;
  /** Wizard step 1 defaults from the access request (tech spec 15 §15.5.4). */
  firm_prefill: { name: string; phone: string; city: string | null } | null;
};

/**
 * Self-service sign-up, email verification by a 6-digit code and firm creation (business 05 §5.1, tech spec 04 §4.8).
 * Better Auth stores and checks the codes (hashed, 10 minutes, 5 attempts); sending goes through our transport so a
 * delivery failure is reported to the user instead of being lost in a background task.
 */
@Injectable()
export class RegistrationService {
  private readonly log = new Logger('Registration');

  constructor(
    @Inject(AUTH) private readonly auth: AuthInstance,
    @Inject(EMAIL) private readonly email: EmailTransport,
    @Inject(SECURITY) private readonly security: SecurityServices,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(AccessRequestsService) private readonly access: AccessRequestsService,
  ) {}

  // ── Sign-up ─────────────────────────────────────────────────────────────────────────────────

  async signUp(ctx: PublicContext, input: SignUpInput): Promise<CodeSent> {
    const email = input.email;
    // While registration is by request, only an approved requester's personal link opens sign-up (business R-27.25).
    if (ctx.env.REGISTRATION_MODE === 'request' && !input.access_token) throw new AppError('REGISTRATION_CLOSED');
    await this.security.gate.check('always', input.captcha_token, ctx.ip);
    await this.guardSignUp(ctx, email);
    const passwordHash = await hashPassword(input.password);
    const name = `${input.first_name} ${input.last_name}`.trim();

    await ctx.db.runCrossFirm('sign up', async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`signup:${email}`}, 0))`);
      if (input.access_token) await this.access.requireSignupAccess(tx, input.access_token, email);
      const [existing] = await tx.select({ id: schema.user.id, verified: schema.user.emailVerified }).from(schema.user).where(eq(schema.user.email, email));
      // An unverified account with this address is replaced: new password, new code (tech spec 04 §4.8).
      if (existing?.verified) throw fieldError('email', 'signup.err_email_taken');
      if (existing) await this.removeUnverified(tx, existing.id, email);
      const [taken] = await tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.username, input.username));
      if (taken) throw fieldError('username', 'signup.err_username_taken');
      const id = newId();
      await tx.insert(schema.user).values({
        id, email, name, emailVerified: false, username: input.username, termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION,
      });
      await tx.insert(schema.account).values({ id: newId(), accountId: id, providerId: 'credential', userId: id, password: passwordHash });
    });

    await this.issueCode(email, name);
    this.log.log(JSON.stringify({ event: 'auth.signed_up', email_domain: email.split('@')[1], ip: ctx.ip, request_id: ctx.requestId }));
    return this.sent(email);
  }

  // ── Verify ──────────────────────────────────────────────────────────────────────────────────

  async verify(ctx: PublicContext, input: { email: string; code: string }): Promise<void> {
    const { limiter } = this.security;
    // The code space is 10^6, so guesses are limited per address and per client on top of the 5 attempts per code.
    if (!(await limiter.hit(`otp:verify:${input.email}`, 20, 15 * MINUTE)).allowed) throw new AppError('RATE_LIMITED');
    if (ctx.ip && !(await limiter.hit(`otp:verify:ip:${ctx.ip}`, 60, 15 * MINUTE)).allowed) throw new AppError('RATE_LIMITED');

    let res: Response;
    try {
      res = await this.auth.api.verifyEmailOTP({ body: { email: input.email, otp: input.code }, headers: ctx.headers, asResponse: true });
    } catch (err) {
      throw this.codeError(err);
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      this.log.warn(JSON.stringify({ event: 'auth.code_rejected', reason: body.code, ip: ctx.ip, request_id: ctx.requestId }));
      throw this.codeError({ body });
    }
    ctx.setCookies(res.headers.getSetCookie());
    this.log.log(JSON.stringify({ event: 'auth.email_verified', ip: ctx.ip, request_id: ctx.requestId }));
    // The approved access request of this address is now used (business R-27.23); a failure here never fails verification.
    try {
      await this.access.markRegistered(ctx.db, input.email);
    } catch (err) {
      this.log.error(JSON.stringify({ event: 'access.mark_registered_failed', error: err instanceof Error ? err.message : String(err), request_id: ctx.requestId }));
    }
  }

  private codeError(err: unknown): AppError {
    const code = String((err as { body?: { code?: string } })?.body?.code ?? '');
    if (code.includes('EXPIRED')) return new AppError('CODE_EXPIRED');
    if (code.includes('TOO_MANY')) return new AppError('CODE_ATTEMPTS_EXCEEDED');
    return new AppError('CODE_INVALID');
  }

  // ── Resend and change email ─────────────────────────────────────────────────────────────────

  async resend(ctx: PublicContext, input: { email: string; captcha_token?: string | undefined }): Promise<CodeSent> {
    await this.security.gate.check('always', input.captcha_token, ctx.ip);
    await this.takeSend(input.email);
    const [row] = await ctx.db.runCrossFirm('resend code', (tx) =>
      tx.select({ name: schema.user.name, verified: schema.user.emailVerified }).from(schema.user).where(eq(schema.user.email, input.email)));
    // The answer is the same whether or not an unverified account exists: the form must not reveal who has one.
    if (row && !row.verified) await this.issueCode(input.email, row.name);
    return this.sent(input.email);
  }

  /** The person mistyped the address: the account password proves it is theirs, then a code goes to the new address. */
  async changeEmail(ctx: PublicContext, input: { email: string; password: string; new_email: string }): Promise<CodeSent> {
    const { limiter } = this.security;
    if (!(await limiter.hit(`otp:change:${input.email}`, 5, 15 * MINUTE)).allowed) throw new AppError('RATE_LIMITED');
    const name = await ctx.db.runCrossFirm('change email', async (tx) => {
      // A sign-up through a personal link keeps the approved address (business R-27.22).
      if (await this.access.hasApprovedRequest(tx, input.email)) throw new AppError('INVALID_STATE');
      const [u] = await tx.select({ id: schema.user.id, name: schema.user.name, verified: schema.user.emailVerified }).from(schema.user).where(eq(schema.user.email, input.email));
      const [acc] = u ? await tx.select({ password: schema.account.password }).from(schema.account).where(and(eq(schema.account.userId, u.id), eq(schema.account.providerId, 'credential'))) : [];
      const ok = !!u && !u.verified && !!acc?.password && (await verify(acc.password, input.password).catch(() => false));
      if (!ok || !u) throw new AppError('INVALID_CREDENTIALS');
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`signup:${input.new_email}`}, 0))`);
      const [other] = await tx.select({ id: schema.user.id, verified: schema.user.emailVerified }).from(schema.user).where(eq(schema.user.email, input.new_email));
      if (other?.verified) throw fieldError('new_email', 'signup.err_email_taken');
      if (other && other.id !== u.id) await this.removeUnverified(tx, other.id, input.new_email);
      await tx.update(schema.user).set({ email: input.new_email, updatedAt: new Date() }).where(eq(schema.user.id, u.id));
      await tx.delete(schema.verification).where(sql`${schema.verification.identifier} LIKE ${`%${input.email}`}`);
      return u.name;
    });
    await this.takeSend(input.new_email);
    await this.issueCode(input.new_email, name);
    this.log.log(JSON.stringify({ event: 'auth.email_changed', ip: ctx.ip, request_id: ctx.requestId }));
    return this.sent(input.new_email);
  }

  /** Called by sign-in when the password was right but the email is not verified yet: a fresh code, if the limits allow one. */
  async resendForSignIn(db: Database, email: string): Promise<void> {
    try {
      await this.takeSend(email);
    } catch {
      return;
    }
    const [row] = await db.runCrossFirm('sign in unverified', (tx) =>
      tx.select({ name: schema.user.name }).from(schema.user).where(eq(schema.user.email, email)));
    if (row) await this.issueCode(email, row.name);
  }

  async usernameAvailable(ctx: PublicContext, raw: string): Promise<boolean> {
    if (ctx.ip && !(await this.security.limiter.hit(`username:ip:${ctx.ip}`, 60, MINUTE)).allowed) throw new AppError('RATE_LIMITED');
    const parsed = UsernameSchema.safeParse(raw);
    if (!parsed.success) return false;
    const [row] = await ctx.db.runCrossFirm('username available', (tx) => tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.username, parsed.data)));
    return !row;
  }

  /** The user for a sign-in identifier: an address, or a username resolved to its address. */
  async emailOfIdentifier(db: Database, identifier: string): Promise<string> {
    const id = identifier.trim().toLowerCase();
    if (id.includes('@')) return id;
    const [row] = await db.runCrossFirm('sign in by username', (tx) => tx.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.username, id)));
    return row?.email ?? id;
  }

  // ── Codes ───────────────────────────────────────────────────────────────────────────────────

  private sent(email: string): CodeSent {
    return { email, resend_in_seconds: RESEND_COOLDOWN_SECONDS, expires_in_minutes: OTP_TTL_MINUTES };
  }

  /** One send per minute and 5 an hour per address; both counters are shared by sign-up, resend and change-email. */
  private async takeSend(email: string): Promise<void> {
    const { limiter } = this.security;
    // The cooldown first: a request it turns away does not use up one of the five hourly sends.
    if (!(await limiter.hit(`otp:cool:${email}`, 1, RESEND_COOLDOWN_SECONDS * 1000)).allowed) throw new AppError('RATE_LIMITED');
    if (!(await limiter.hit(`otp:hour:${email}`, RESENDS_PER_HOUR, HOUR)).allowed) throw new AppError('RATE_LIMITED');
  }

  private async guardSignUp(ctx: PublicContext, email: string): Promise<void> {
    const { limiter } = this.security;
    if (ctx.ip && !(await limiter.hit(`signup:ip:${ctx.ip}`, 10, HOUR)).allowed) throw new AppError('RATE_LIMITED');
    await this.takeSend(email);
  }

  /** Issues a fresh code (only the newest works) and mails it. */
  private async issueCode(email: string, name: string): Promise<void> {
    const code = await this.auth.api.createVerificationOTP({ body: { email, type: 'email-verification' } });
    if (typeof code !== 'string' || code.length !== OTP_LENGTH) throw new AppError('EMAIL_FAILED');
    const input = { name: firstNameOf(name), code, minutes: OTP_TTL_MINUTES };
    const composed = verificationCodeEmail(input, 'ba');
    try {
      const html = await renderVerificationHtml(input, 'ba');
      await deliverMail(this.email, { to: email, subject: composed.subject, text: composed.text, html, category: 'verification' });
    } catch (err) {
      this.log.error(`verification email failed: ${err instanceof Error ? err.message : String(err)}`);
      throw new AppError('EMAIL_FAILED');
    }
  }

  private async removeUnverified(tx: Parameters<Parameters<Database['runCrossFirm']>[1]>[0], userId: string, email: string): Promise<void> {
    await tx.delete(schema.verification).where(sql`${schema.verification.identifier} LIKE ${`%${email}`}`);
    await tx.delete(schema.user).where(and(eq(schema.user.id, userId), eq(schema.user.emailVerified, false)));
  }

  /** Accounts that never verified and are older than 24 h are deleted; their address and username become free again. */
  async cleanupUnverified(db: Database, now: Date = new Date()): Promise<number> {
    return db.runCrossFirm('cleanup unverified accounts', async (tx) => {
      const cutoff = new Date(now.getTime() - UNVERIFIED_TTL_MS);
      const stale = await tx.select({ id: schema.user.id, email: schema.user.email }).from(schema.user).where(and(
        eq(schema.user.emailVerified, false), lt(schema.user.createdAt, cutoff),
        sql`NOT EXISTS (SELECT 1 FROM ${schema.firmMember} m WHERE m.user_id = ${schema.user.id})`,
        sql`NOT EXISTS (SELECT 1 FROM ${schema.spUser} s WHERE s.user_id = ${schema.user.id})`,
      ));
      for (const u of stale) await this.removeUnverified(tx, u.id, u.email);
      await tx.delete(schema.verification).where(lt(schema.verification.expiresAt, cutoff));
      return stale.length;
    });
  }

  // ── Firm creation (wizard step 1) ───────────────────────────────────────────────────────────

  /** Creates the firm, the OWNER membership, the firm settings and the trial in one transaction (business 05 §5.1.3). */
  async createFirm(ctx: UserContext, input: FirmCreateInput): Promise<{ firm_id: string }> {
    const contexts = await loadContexts(ctx.db, ctx.user.id);
    const pendingOwned = await this.ownsUnfinishedFirm(ctx.db, ctx.user.id, contexts.map((c) => c.firm_id));
    // Step 1 is saved once; going back to it edits the firm through the firm settings.
    if (pendingOwned) throw new AppError('INVALID_STATE');
    return ctx.db.runCrossFirm('firm create', async (tx) => {
      const firmId = newId();
      const actor = ctx.user.id;
      await tx.insert(schema.firm).values({ id: firmId, name: input.name.trim(), createdBy: actor, updatedBy: actor });
      await tx.insert(schema.firmMember).values({ firmId, userId: actor, role: 'OWNER', status: 'ACTIVE', createdBy: actor, updatedBy: actor });
      await tx.insert(schema.firmSettings).values({
        firmId, jib: null, address: input.address || null, city: input.city || null, municipality: input.municipality,
        email: input.email, phone: input.phone, marketingConsent: input.marketing_consent ?? false, createdBy: actor, updatedBy: actor,
      });
      await this.billing.ensure(tx, firmId, actor);
      await recordAudit(tx, { firmId, actor: { type: 'member', id: actor }, requestId: ctx.requestId }, {
        action: 'firm.created', entity: 'firm', entityId: firmId, after: { name: input.name.trim() },
      });
      return { firm_id: firmId };
    });
  }

  private async ownsUnfinishedFirm(db: Database, userId: string, firmIds: string[]): Promise<boolean> {
    if (firmIds.length === 0) return false;
    const rows = await db.runCrossFirm('onboarding state', (tx) => tx
      .select({ firmId: schema.firmSettings.firmId })
      .from(schema.firmSettings)
      .innerJoin(schema.firmMember, and(eq(schema.firmMember.firmId, schema.firmSettings.firmId), eq(schema.firmMember.userId, userId), eq(schema.firmMember.role, 'OWNER')))
      .where(sql`${schema.firmSettings.onboardingCompletedAt} IS NULL`));
    return rows.length > 0;
  }

  async finishOnboarding(ctx: ScopedContext): Promise<void> {
    await ctx.tx.update(schema.firmSettings)
      .set({ onboardingCompletedAt: new Date(), version: sql`${schema.firmSettings.version} + 1`, updatedAt: new Date(), updatedBy: ctx.actor.id })
      .where(and(eq(schema.firmSettings.firmId, ctx.firmId), sql`${schema.firmSettings.onboardingCompletedAt} IS NULL`));
    await recordAudit(ctx.tx, ctx, { action: 'firm.onboarding_finished', entity: 'firm', entityId: ctx.firmId });
  }

  /** `auth.me`: invitations waiting for this address, and whether the active firm's owner still has the wizard to finish. */
  async onboardingState(db: Database, user: { id: string; email: string }, activeFirmId: string | null, activeRole: string | null, hasContext: boolean): Promise<OnboardingState> {
    return db.runCrossFirm('me onboarding state', async (tx) => {
      const invites = await tx
        .select({ kind: schema.invitation.kind, firm_name: schema.firm.name })
        .from(schema.invitation)
        .innerJoin(schema.firm, eq(schema.firm.id, schema.invitation.firmId))
        .where(and(eq(schema.invitation.email, user.email.toLowerCase()), eq(schema.invitation.status, 'PENDING'), sql`${schema.invitation.expiresAt} > now()`));
      let pending = false;
      if (activeFirmId && activeRole === 'OWNER') {
        // Only the person who created the firm gets the wizard; a second OWNER invited later does not.
        const [s] = await tx.select({ done: schema.firmSettings.onboardingCompletedAt, by: schema.firmSettings.createdBy }).from(schema.firmSettings).where(eq(schema.firmSettings.firmId, activeFirmId));
        pending = !!s && s.done === null && s.by === user.id;
      }
      // Only a user with no context at all gets the access request's firm data as wizard defaults (business R-27.23a).
      const prefill = hasContext ? null : await this.access.prefillFor(tx, user.email);
      return { pending_invitations: invites.map((i) => ({ kind: i.kind as 'MEMBER' | 'SP_USER', firm_name: i.firm_name })), onboarding_pending: pending, firm_prefill: prefill };
    });
  }
}
