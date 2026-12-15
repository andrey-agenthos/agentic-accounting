import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AppError,
  TERMS_VERSION,
  type AccessDecideInput,
  type AccessDecisionResult,
  type AccessRequestInput,
  type AccessRequestStatus,
  type AccessReview,
  type AccessSignupPreview,
  type ContactChannel,
  type SpCountBand,
} from '@sp/contracts';
import { and, desc, eq, inArray, lt, schema, sql, type Database, type Tx } from '@sp/db';
import { formatDateTime } from '@sp/domain';
import {
  accessAlreadyRegisteredEmail,
  accessApprovedEmail,
  accessRegisteredAlertEmail,
  accessRequestAlertEmail,
  accessRequestReceivedEmail,
  renderHtml,
  type Composed,
} from '@sp/email';
import { translate, type Locale, type MessageKey } from '@sp/messages';
import type { Env } from '../env';
import { hashToken } from '../invitations/invitations.service';
import { deliverMail, type EmailTransport } from '../platform/email';
import type { PublicContext } from '../platform/operations';
import { EMAIL, ENV } from '../platform/tokens';
import type { SecurityServices } from '../security/security';
import { SECURITY } from '../security/tokens';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Business `access.requests_per_ip_hour` and `access.requests_per_email_day`. */
const REQUESTS_PER_IP_HOUR = 5;
const REQUESTS_PER_EMAIL_DAY = 3;
/** Opening a review or sign-up link: generous for a person, tight for guessing. */
const LINK_LOOKUPS_PER_WINDOW = 30;
const LINK_WINDOW_MS = 15 * MINUTE;

export type AccessRequestRow = typeof schema.accessRequest.$inferSelect;
type Mail = {
  to: string;
  composed: Composed;
  locale: Locale;
  category: string;
  replyTo?: string | undefined;
};

const newToken = (): string => randomBytes(32).toString('base64url');
const fieldError = (field: string, key: string) =>
  new AppError('VALIDATION_FAILED', undefined, { [field]: key });
const domainOf = (email: string) => email.split('@')[1];
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
/** "dd.mm.yyyy" in Europe/Sarajevo. */
const localDate = (d: Date): string => formatDateTime(d.toISOString()).slice(0, 10);
const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === '23505' || e?.cause?.code === '23505';
};

/**
 * Gated registration (business 27, tech spec 15 §15.6). One platform-level table reached only through the system
 * role; the review link is the operator's credential and the sign-up link the requester's. Mail goes out after the
 * transaction commits and a failure never fails the request.
 */
@Injectable()
export class AccessRequestsService {
  private readonly log = new Logger('AccessRequests');

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(EMAIL) private readonly email: EmailTransport,
    @Inject(SECURITY) private readonly security: SecurityServices,
  ) {}

  // ── Requester form ──────────────────────────────────────────────────────────────────────────

  async submit(ctx: PublicContext, input: AccessRequestInput): Promise<{ ok: true }> {
    const { limiter } = this.security;
    await this.security.gate.check('always', input.captcha_token, ctx.ip);
    if (ctx.ip && !(await limiter.hit(`access:ip:${ctx.ip}`, REQUESTS_PER_IP_HOUR, HOUR)).allowed)
      throw new AppError('RATE_LIMITED');
    if (!(await limiter.hit(`access:email:${input.email}`, REQUESTS_PER_EMAIL_DAY, DAY)).allowed)
      throw new AppError('RATE_LIMITED');
    // The trap field: a bot filled it in. The answer is the same as for a person, and nothing is stored.
    if (input.website) return { ok: true };

    const email = input.email;
    const fields = {
      firstName: input.first_name,
      lastName: input.last_name,
      phone: input.phone,
      firmName: input.firm_name,
      city: input.city || null,
      spCountBand: input.sp_count_band,
      currentTool: input.current_tool || null,
      contactChannel: input.contact_channel,
      message: input.message || null,
      locale: input.locale,
      consentAt: new Date(),
      consentVersion: TERMS_VERSION,
    };
    type Outcome =
      | { kind: 'exists' }
      | { kind: 'updated'; row: AccessRequestRow }
      | { kind: 'reissued'; row: AccessRequestRow; token: string }
      | { kind: 'created'; row: AccessRequestRow; token: string };

    const outcome = await ctx.db.runCrossFirm(
      'access request submit',
      async (tx): Promise<Outcome> => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`access:${email}`}, 0))`,
        );
        const [user] = await tx
          .select({ id: schema.user.id })
          .from(schema.user)
          .where(and(eq(schema.user.email, email), eq(schema.user.emailVerified, true)));
        if (user) return { kind: 'exists' };
        const [open] = await this.openRequest(tx, email);
        if (open?.status === 'PENDING') {
          const [row] = await tx
            .update(schema.accessRequest)
            .set({ ...fields, updatedAt: new Date() })
            .where(eq(schema.accessRequest.id, open.id))
            .returning();
          return { kind: 'updated', row: row! };
        }
        if (open?.status === 'APPROVED') {
          const token = newToken();
          const [row] = await tx
            .update(schema.accessRequest)
            .set({ ...this.signupLinkFields(token), updatedAt: new Date() })
            .where(eq(schema.accessRequest.id, open.id))
            .returning();
          return { kind: 'reissued', row: row!, token };
        }
        const [declined] = await tx
          .select({ decidedAt: schema.accessRequest.decidedAt })
          .from(schema.accessRequest)
          .where(
            and(eq(schema.accessRequest.email, email), eq(schema.accessRequest.status, 'DECLINED')),
          )
          .orderBy(desc(schema.accessRequest.decidedAt))
          .limit(1);
        const token = newToken();
        const [row] = await tx
          .insert(schema.accessRequest)
          .values({
            ...fields,
            email,
            status: 'PENDING',
            reviewTokenHash: hashToken(token),
            reviewExpiresAt: new Date(Date.now() + this.env.ACCESS_REVIEW_LINK_DAYS * DAY),
            previousDeclinedAt: declined?.decidedAt ?? null,
          })
          .returning();
        return { kind: 'created', row: row!, token };
      },
    );

    switch (outcome.kind) {
      case 'exists':
        await this.send({
          to: email,
          composed: accessAlreadyRegisteredEmail({ link: `${this.webOrigin()}/` }, input.locale),
          locale: input.locale,
          category: 'access_exists',
          replyTo: this.replyTo(),
        });
        break;
      case 'updated':
        this.event('access.updated', outcome.row, ctx);
        break;
      case 'reissued':
        this.event('access.link_reissued', outcome.row, ctx);
        await this.sendApproval(outcome.row, outcome.token);
        break;
      case 'created': {
        const link = this.reviewLink(outcome.token);
        // Written to the log with the review link, so no request is lost while real email is not configured (business R-27.13).
        this.event('access.requested', outcome.row, ctx, { review_link: link });
        await this.alertOperators((locale) =>
          accessRequestAlertEmail(this.alertInput(outcome.row, link, locale), locale),
        );
        const r = outcome.row;
        await this.send({
          to: email,
          composed: accessRequestReceivedEmail(
            { name: r.firstName, firm: r.firmName },
            r.locale as Locale,
          ),
          locale: r.locale as Locale,
          category: 'access_received',
          replyTo: this.replyTo(),
        });
        break;
      }
    }
    return { ok: true };
  }

  // ── Operator review ─────────────────────────────────────────────────────────────────────────

  /** Opening the link changes nothing (business R-27.16). */
  async reviewPreview(ctx: PublicContext, token: string): Promise<AccessReview> {
    await this.limitLinks(ctx, 'review');
    const row = await ctx.db.runCrossFirm('access review preview', (tx) =>
      this.byReviewToken(tx, token, false),
    );
    return toReview(row);
  }

  async decide(ctx: PublicContext, input: AccessDecideInput): Promise<AccessDecisionResult> {
    await this.limitLinks(ctx, 'review');
    const result = await ctx.db.runCrossFirm('access review decide', async (tx) => {
      const row = await this.byReviewToken(tx, input.token, true);
      return this.applyDecision(tx, row, input.action, input.note);
    });
    return this.afterDecision(ctx, result);
  }

  // ── Sign-up link ────────────────────────────────────────────────────────────────────────────

  async signupPreview(ctx: PublicContext, token: string): Promise<AccessSignupPreview> {
    await this.limitLinks(ctx, 'signup');
    const row = await ctx.db.runCrossFirm('access signup preview', (tx) =>
      this.bySignupToken(tx, token),
    );
    return {
      first_name: row.firstName,
      last_name: row.lastName,
      email: row.email,
      expires_at: row.signupExpiresAt!.toISOString(),
    };
  }

  /** Inside the sign-up transaction: the link must be valid and belong to the address that signs up. */
  async requireSignupAccess(tx: Tx, token: string, email: string): Promise<void> {
    const row = await this.bySignupToken(tx, token);
    if (row.email !== email) throw fieldError('email', 'signup.err_email_mismatch');
  }

  /** The approved request of this address becomes `REGISTERED` when its email code is accepted (business R-27.23). */
  async markRegistered(db: Database, email: string): Promise<void> {
    const [row] = await db.runCrossFirm('access mark registered', (tx) =>
      tx
        .update(schema.accessRequest)
        .set({
          status: 'REGISTERED',
          registeredAt: new Date(),
          signupTokenHash: null,
          signupExpiresAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(schema.accessRequest.email, email.toLowerCase()),
            eq(schema.accessRequest.status, 'APPROVED'),
          ),
        )
        .returning(),
    );
    if (!row) return;
    this.event('access.registered', row);
    await this.alertOperators((locale) =>
      accessRegisteredAlertEmail(
        {
          firstName: row.firstName,
          lastName: row.lastName,
          firm: row.firmName,
          email: row.email,
          phone: row.phone,
        },
        locale,
      ),
    );
  }

  /** A sign-up link was used: the address may not be changed on the code screen (business R-27.22). */
  async hasApprovedRequest(tx: Tx, email: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: schema.accessRequest.id })
      .from(schema.accessRequest)
      .where(
        and(
          eq(schema.accessRequest.email, email.toLowerCase()),
          eq(schema.accessRequest.status, 'APPROVED'),
        ),
      );
    return !!row;
  }

  /** Firm wizard step 1 defaults from the newest registered request of this address (business R-27.23a). */
  async prefillFor(
    tx: Tx,
    email: string,
  ): Promise<{ name: string; phone: string; city: string | null } | null> {
    const [row] = await tx
      .select({
        name: schema.accessRequest.firmName,
        phone: schema.accessRequest.phone,
        city: schema.accessRequest.city,
      })
      .from(schema.accessRequest)
      .where(
        and(
          eq(schema.accessRequest.email, email.toLowerCase()),
          eq(schema.accessRequest.status, 'REGISTERED'),
        ),
      )
      .orderBy(desc(schema.accessRequest.registeredAt))
      .limit(1);
    return row ?? null;
  }

  // ── Retention and the command line ──────────────────────────────────────────────────────────

  /** Declined requests, and approved ones whose link expired unused, are deleted after `ACCESS_RETENTION_MONTHS` (business R-27.26). */
  async purgeOld(db: Database, now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now);
    cutoff.setMonth(cutoff.getMonth() - this.env.ACCESS_RETENTION_MONTHS);
    const rows = await db.runCrossFirm('access purge old', (tx) =>
      tx
        .delete(schema.accessRequest)
        .where(
          and(
            lt(schema.accessRequest.updatedAt, cutoff),
            sql`(${schema.accessRequest.status} = 'DECLINED' OR (${schema.accessRequest.status} = 'APPROVED' AND ${schema.accessRequest.signupExpiresAt} < ${now}))`,
          ),
        )
        .returning({ id: schema.accessRequest.id }),
    );
    return rows.length;
  }

  async list(db: Database, status?: AccessRequestStatus): Promise<AccessRequestRow[]> {
    return db.runCrossFirm('access list', (tx) =>
      tx
        .select()
        .from(schema.accessRequest)
        .where(status ? eq(schema.accessRequest.status, status) : undefined)
        .orderBy(desc(schema.accessRequest.createdAt)),
    );
  }

  /**
   * The command-line approval (business R-27.19): the open request, or the newest declined one, of this address.
   * An already approved request gets a new link. Returns the sign-up link.
   */
  async approveByEmail(db: Database, email: string): Promise<string> {
    const result = await db.runCrossFirm('access approve by email', async (tx) => {
      const row = await this.lockLatestDecidable(tx, email.toLowerCase(), [
        'PENDING',
        'APPROVED',
        'DECLINED',
      ]);
      return this.applyDecision(
        tx,
        row,
        row.status === 'APPROVED' ? 'NEW_LINK' : 'APPROVE',
        undefined,
      );
    });
    return (await this.afterDecision(undefined, result)).signup_link!;
  }

  async declineByEmail(db: Database, email: string): Promise<void> {
    const result = await db.runCrossFirm('access decline by email', async (tx) => {
      const row = await this.lockLatestDecidable(tx, email.toLowerCase(), ['PENDING', 'APPROVED']);
      return this.applyDecision(tx, row, 'DECLINE', undefined);
    });
    await this.afterDecision(undefined, result);
  }

  /** The requester asked to be forgotten (business R-27.27): every request of the address. */
  async deleteByEmail(db: Database, email: string): Promise<number> {
    const rows = await db.runCrossFirm('access delete by email', (tx) =>
      tx
        .delete(schema.accessRequest)
        .where(eq(schema.accessRequest.email, email.toLowerCase()))
        .returning({ id: schema.accessRequest.id }),
    );
    return rows.length;
  }

  // ── Decisions ───────────────────────────────────────────────────────────────────────────────

  /** The state table of tech spec 15 §15.6. Runs inside the transaction that locked the row. */
  private async applyDecision(
    tx: Tx,
    row: AccessRequestRow,
    action: AccessDecideInput['action'],
    note: string | undefined,
  ): Promise<{ row: AccessRequestRow; action: AccessDecideInput['action']; token: string | null }> {
    const allowed: Record<AccessDecideInput['action'], string[]> = {
      APPROVE: ['PENDING', 'DECLINED'],
      NEW_LINK: ['APPROVED'],
      DECLINE: ['PENDING', 'APPROVED'],
    };
    if (!allowed[action].includes(row.status)) throw new AppError('INVALID_STATE');
    const now = new Date();
    const noteField = note !== undefined ? { operatorNote: note || null } : {};
    let token: string | null = null;
    let set: Partial<AccessRequestRow>;
    if (action === 'DECLINE') {
      set = { status: 'DECLINED', signupTokenHash: null, signupExpiresAt: null, decidedAt: now };
    } else {
      if (action === 'APPROVE') {
        // Approving an old declined row while the address has another open request would make two open requests.
        const [other] = await this.openRequest(tx, row.email);
        if (other && other.id !== row.id) throw new AppError('INVALID_STATE');
      }
      token = newToken();
      set = {
        ...this.signupLinkFields(token),
        ...(action === 'APPROVE' ? { status: 'APPROVED', decidedAt: now } : {}),
      };
    }
    try {
      const [updated] = await tx
        .update(schema.accessRequest)
        .set({ ...set, ...noteField, updatedAt: now })
        .where(eq(schema.accessRequest.id, row.id))
        .returning();
      return { row: updated!, action, token };
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError('INVALID_STATE');
      throw err;
    }
  }

  /** After commit: the approval mail, the log line and the answer of `decide`. */
  private async afterDecision(
    ctx: PublicContext | undefined,
    r: { row: AccessRequestRow; action: AccessDecideInput['action']; token: string | null },
  ): Promise<AccessDecisionResult> {
    const event =
      r.action === 'APPROVE'
        ? 'access.approved'
        : r.action === 'NEW_LINK'
          ? 'access.link_reissued'
          : 'access.declined';
    this.event(event, r.row, ctx);
    // A declined requester gets nothing; the operator tells them personally (business R-27.17).
    if (r.token) await this.sendApproval(r.row, r.token);
    return { ...toReview(r.row), signup_link: r.token ? this.signupLink(r.token) : null };
  }

  // ── Lookups ─────────────────────────────────────────────────────────────────────────────────

  private openRequest(tx: Tx, email: string) {
    return tx
      .select()
      .from(schema.accessRequest)
      .where(
        and(
          eq(schema.accessRequest.email, email),
          inArray(schema.accessRequest.status, ['PENDING', 'APPROVED']),
        ),
      )
      .limit(1);
  }

  private async byReviewToken(tx: Tx, token: string, lock: boolean): Promise<AccessRequestRow> {
    const q = tx
      .select()
      .from(schema.accessRequest)
      .where(
        and(
          eq(schema.accessRequest.reviewTokenHash, hashToken(token)),
          sql`${schema.accessRequest.reviewExpiresAt} > now()`,
        ),
      );
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new AppError('ACCESS_LINK_INVALID');
    return row;
  }

  /** One answer for a wrong, expired, used or revoked link (business R-27.24). */
  private async bySignupToken(tx: Tx, token: string): Promise<AccessRequestRow> {
    const [row] = await tx
      .select()
      .from(schema.accessRequest)
      .where(
        and(
          eq(schema.accessRequest.signupTokenHash, hashToken(token)),
          eq(schema.accessRequest.status, 'APPROVED'),
          sql`${schema.accessRequest.signupExpiresAt} > now()`,
        ),
      );
    if (!row) throw new AppError('ACCESS_LINK_INVALID');
    return row;
  }

  private async lockLatestDecidable(
    tx: Tx,
    email: string,
    statuses: AccessRequestStatus[],
  ): Promise<AccessRequestRow> {
    // The open request first (PENDING, APPROVED sort before DECLINED), then the newest.
    const [row] = await tx
      .select()
      .from(schema.accessRequest)
      .where(
        and(eq(schema.accessRequest.email, email), inArray(schema.accessRequest.status, statuses)),
      )
      .orderBy(
        sql`CASE WHEN ${schema.accessRequest.status} = 'DECLINED' THEN 1 ELSE 0 END`,
        desc(schema.accessRequest.createdAt),
      )
      .limit(1)
      .for('update');
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  private async limitLinks(ctx: PublicContext, kind: 'review' | 'signup'): Promise<void> {
    if (
      ctx.ip &&
      !(
        await this.security.limiter.hit(
          `access:${kind}:ip:${ctx.ip}`,
          LINK_LOOKUPS_PER_WINDOW,
          LINK_WINDOW_MS,
        )
      ).allowed
    )
      throw new AppError('RATE_LIMITED');
  }

  // ── Links and mail ──────────────────────────────────────────────────────────────────────────

  private signupLinkFields(token: string) {
    return {
      signupTokenHash: hashToken(token),
      signupExpiresAt: new Date(Date.now() + this.env.INVITE_DAYS * DAY),
    };
  }

  private webOrigin(): string {
    return this.env.WEB_ORIGINS[0] ?? '';
  }

  private reviewLink(token: string): string {
    return `${this.webOrigin()}/access-review?token=${encodeURIComponent(token)}`;
  }

  private signupLink(token: string): string {
    return `${this.webOrigin()}/signup?access=${encodeURIComponent(token)}`;
  }

  private replyTo(): string | undefined {
    return this.env.OPERATOR_EMAILS[0];
  }

  private alertInput(r: AccessRequestRow, link: string, locale: Locale) {
    const tr = (key: string) => translate(locale, key as MessageKey);
    return {
      firstName: r.firstName,
      lastName: r.lastName,
      email: r.email,
      phone: r.phone,
      firm: r.firmName,
      city: r.city ?? '',
      band: tr(`access_request.band.${r.spCountBand as SpCountBand}`),
      tool: r.currentTool ?? '',
      channel: tr(`access_request.channel.${r.contactChannel as ContactChannel}`),
      message: r.message ?? '',
      time: formatDateTime(r.createdAt.toISOString()),
      link,
      previousDeclined: r.previousDeclinedAt ? localDate(r.previousDeclinedAt) : null,
    };
  }

  private async sendApproval(row: AccessRequestRow, token: string): Promise<void> {
    const locale = row.locale as Locale;
    const composed = accessApprovedEmail(
      {
        name: row.firstName,
        link: this.signupLink(token),
        expires: localDate(row.signupExpiresAt!),
      },
      locale,
    );
    await this.send({
      to: row.email,
      composed,
      locale,
      category: 'access_approved',
      replyTo: this.replyTo(),
    });
  }

  /**
   * The one channel that reaches the operator (business 27.5): email to every `OPERATOR_EMAILS` address, in Bosnian.
   * A second channel (Telegram, Slack) is added here without changing the flow.
   */
  private async alertOperators(compose: (locale: Locale) => Composed): Promise<void> {
    if (this.env.OPERATOR_EMAILS.length === 0) return;
    const composed = compose('ba');
    for (const to of this.env.OPERATOR_EMAILS)
      await this.send({ to, composed, locale: 'ba', category: 'access_alert' });
  }

  /** After commit; a failure is logged and swallowed (business R-27.13). */
  private async send(m: Mail): Promise<void> {
    try {
      const html = await renderHtml(m.composed, m.locale);
      await deliverMail(this.email, {
        to: m.to,
        subject: m.composed.subject,
        text: m.composed.text,
        html,
        category: m.category,
        ...(m.replyTo ? { replyTo: m.replyTo } : {}),
      });
    } catch (err) {
      this.log.error(
        JSON.stringify({
          event: 'access.mail_failed',
          category: m.category,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  private event(
    event: string,
    row: AccessRequestRow,
    ctx?: PublicContext,
    extra: Record<string, string> = {},
  ): void {
    this.log.log(
      JSON.stringify({
        event,
        access_request_id: row.id,
        email_domain: domainOf(row.email),
        ip: ctx?.ip,
        request_id: ctx?.requestId,
        ...extra,
      }),
    );
  }
}

export function toReview(r: AccessRequestRow): AccessReview {
  return {
    id: r.id,
    status: r.status as AccessRequestStatus,
    created_at: r.createdAt.toISOString(),
    first_name: r.firstName,
    last_name: r.lastName,
    email: r.email,
    phone: r.phone,
    firm_name: r.firmName,
    city: r.city,
    sp_count_band: r.spCountBand as SpCountBand,
    current_tool: r.currentTool,
    contact_channel: r.contactChannel as ContactChannel,
    message: r.message,
    operator_note: r.operatorNote,
    decided_at: iso(r.decidedAt),
    registered_at: iso(r.registeredAt),
    previous_declined_at: iso(r.previousDeclinedAt),
    signup_expires_at: iso(r.signupExpiresAt),
  };
}
