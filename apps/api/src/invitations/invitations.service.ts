import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError, type InvitationPreview, type MemberRole } from '@sp/contracts';
import { and, eq, newId, schema, sql, type Database, type Tx } from '@sp/db';
import { invitationEmail, renderHtml } from '@sp/email';
import { translate } from '@sp/messages';
import { hashPassword } from '../platform/auth';
import { recordAudit } from '../platform/audit';
import type { EmailTransport } from '../platform/email';
import type { ScopedContext } from '../platform/operations';
import { EMAIL } from '../platform/tokens';
import { firmMailLogo } from '../platform/firm-logo';

export type InvitationRecord = typeof schema.invitation.$inferSelect;

type Target = { kind: 'MEMBER'; email: string; role: MemberRole } | { kind: 'SP_USER'; email: string; spId: string; spName: string };

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
const normalizeEmail = (email: string): string => email.trim().toLowerCase();
const DAY_MS = 86_400_000;

/** Postgres unique violation, however the driver wraps it. */
const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === '23505' || e?.cause?.code === '23505';
};

/**
 * Single-use invitation links for team members and SP owners (business 5.2, 5.2a; tech spec 04 §4.3).
 * The token is 256 random bits, shown once in the email; only its SHA-256 is stored. An invitation is the only
 * record until it is accepted: the user, the membership and the SP link are created at that moment.
 */
@Injectable()
export class InvitationsService {
  constructor(@Inject(EMAIL) private readonly email: EmailTransport) {}

  // ── Inviter side (inside the firm-scoped transaction) ────────────────────────────────────────

  async issue(ctx: ScopedContext, target: Target): Promise<InvitationRecord> {
    const token = randomBytes(32).toString('base64url');
    const email = normalizeEmail(target.email);
    let row: InvitationRecord | undefined;
    try {
      [row] = await ctx.tx
        .insert(schema.invitation)
        .values({
          firmId: ctx.firmId,
          spId: target.kind === 'SP_USER' ? target.spId : null,
          kind: target.kind,
          email,
          role: target.kind === 'MEMBER' ? target.role : null,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + ctx.env.INVITE_DAYS * DAY_MS),
          invitedBy: ctx.user.id,
          createdBy: ctx.user.id,
          updatedBy: ctx.user.id,
        })
        .returning();
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError(target.kind === 'MEMBER' ? 'ALREADY_MEMBER' : 'SP_USER_EXISTS');
      throw err;
    }
    await this.queueMail(ctx, row!, token, target.kind === 'SP_USER' ? target.spName : null);
    return row!;
  }

  /** A fresh token and a fresh validity period; the old link stops working. */
  async reissue(ctx: ScopedContext, inv: InvitationRecord, spName: string | null): Promise<InvitationRecord> {
    const token = randomBytes(32).toString('base64url');
    const [row] = await ctx.tx
      .update(schema.invitation)
      .set({
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + ctx.env.INVITE_DAYS * DAY_MS),
        version: sql`${schema.invitation.version} + 1`,
        updatedAt: new Date(),
        updatedBy: ctx.user.id,
      })
      .where(and(eq(schema.invitation.id, inv.id), eq(schema.invitation.status, 'PENDING')))
      .returning();
    if (!row) throw new AppError('INVALID_STATE');
    await this.queueMail(ctx, row, token, spName);
    return row;
  }

  async revoke(ctx: ScopedContext, inv: InvitationRecord): Promise<void> {
    const rows = await ctx.tx
      .update(schema.invitation)
      .set({ status: 'REVOKED', version: sql`${schema.invitation.version} + 1`, updatedAt: new Date(), updatedBy: ctx.user.id })
      .where(and(eq(schema.invitation.id, inv.id), eq(schema.invitation.status, 'PENDING')))
      .returning({ id: schema.invitation.id });
    if (rows.length === 0) throw new AppError('INVALID_STATE');
  }

  async findPending(tx: Tx, where: { id?: string; spId?: string; kind: 'MEMBER' | 'SP_USER' }): Promise<InvitationRecord | undefined> {
    const [row] = await tx
      .select()
      .from(schema.invitation)
      .where(and(
        eq(schema.invitation.kind, where.kind),
        eq(schema.invitation.status, 'PENDING'),
        where.id ? eq(schema.invitation.id, where.id) : undefined,
        where.spId ? eq(schema.invitation.spId, where.spId) : undefined,
      ))
      .limit(1);
    return row;
  }

  private async queueMail(ctx: ScopedContext, inv: InvitationRecord, token: string, spName: string | null): Promise<void> {
    const [firm] = await ctx.tx.select({ name: schema.firm.name }).from(schema.firm).where(eq(schema.firm.id, ctx.firmId));
    const link = `${ctx.env.WEB_ORIGINS[0]}/invite?token=${encodeURIComponent(token)}`;
    const params = {
      firm: firm?.name ?? '',
      inviter: ctx.user.name,
      role: inv.role ? translate('ba', `role.${inv.role as MemberRole}`) : '',
      sp: spName ?? '',
      link,
    };
    const kind = inv.kind === 'MEMBER' ? 'member' : 'sp';
    const d = inv.expiresAt;
    const expires = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
    const composed = invitationEmail({ kind, ...params, expires }, 'ba');
    // An SP is invited by its accountancy firm: the firm's logo when it has one; a team member gets Tabula's.
    const brand = kind === 'sp' ? await firmMailLogo(ctx.tx, ctx.firmId) : undefined;
    const html = await renderHtml(composed, 'ba', { logo: brand?.logo });
    const mail = { to: inv.email, subject: composed.subject, text: composed.text, html, category: 'invitation', ...(brand ? { attachments: [brand.attachment] } : {}) };
    ctx.afterCommit(() => this.email.send(mail));
  }

  // ── Invitee side (no firm yet: runs as the system role, scoped by the token) ───────────────────

  async preview(db: Database, token: string): Promise<InvitationPreview> {
    return db.runCrossFirm('invitation preview', async (tx) => {
      const inv = await this.lockPending(tx, token, false);
      const [firm] = await tx.select({ name: schema.firm.name }).from(schema.firm).where(eq(schema.firm.id, inv.firmId));
      const [inviter] = await tx.select({ name: schema.user.name }).from(schema.user).where(eq(schema.user.id, inv.invitedBy));
      const sp = inv.spId ? (await tx.select({ name: schema.sp.name }).from(schema.sp).where(eq(schema.sp.id, inv.spId)))[0] : undefined;
      const [existing] = await tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, inv.email));
      return {
        kind: inv.kind as 'MEMBER' | 'SP_USER',
        email: inv.email,
        firm_name: firm?.name ?? '',
        inviter_name: inviter?.name ?? '',
        sp_name: sp?.name ?? null,
        role: (inv.role as MemberRole | null) ?? null,
        account_exists: !!existing,
        expires_at: inv.expiresAt.toISOString(),
      };
    });
  }

  /** New person: creates the account (the link proves the mailbox) and attaches it. */
  async acceptNew(db: Database, requestId: string, input: { token: string; name: string; password: string }): Promise<void> {
    const passwordHash = await hashPassword(input.password);
    await db.runCrossFirm('invitation accept', async (tx) => {
      const inv = await this.lockPending(tx, input.token, true);
      const [existing] = await tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, inv.email));
      if (existing) throw new AppError('INVALID_STATE');
      const userId = newId();
      await tx.insert(schema.user).values({ id: userId, email: inv.email, name: input.name.trim(), emailVerified: true });
      await tx.insert(schema.account).values({ id: newId(), accountId: userId, providerId: 'credential', userId, password: passwordHash });
      await this.attach(tx, inv, userId, requestId);
    });
  }

  /** Existing account: the signed-in user's email must be the invited one. */
  async acceptSignedIn(db: Database, requestId: string, user: { id: string; email: string }, token: string): Promise<void> {
    await db.runCrossFirm('invitation accept (signed in)', async (tx) => {
      const inv = await this.lockPending(tx, token, true);
      if (inv.email !== normalizeEmail(user.email)) throw new AppError('INVITATION_EMAIL_MISMATCH');
      await this.attach(tx, inv, user.id, requestId);
    });
  }

  private async lockPending(tx: Tx, token: string, forUpdate: boolean): Promise<InvitationRecord> {
    const q = tx.select().from(schema.invitation).where(eq(schema.invitation.tokenHash, hashToken(token)));
    const [inv] = await (forUpdate ? q.for('update') : q);
    if (!inv || inv.status !== 'PENDING' || inv.expiresAt.getTime() <= Date.now()) throw new AppError('INVITATION_INVALID');
    return inv;
  }

  private async attach(tx: Tx, inv: InvitationRecord, userId: string, requestId: string): Promise<void> {
    if (inv.kind === 'MEMBER') {
      const [member] = await tx.select({ id: schema.firmMember.id }).from(schema.firmMember)
        .where(and(eq(schema.firmMember.firmId, inv.firmId), eq(schema.firmMember.userId, userId)));
      if (member) throw new AppError('ALREADY_MEMBER');
      await tx.insert(schema.firmMember).values({
        firmId: inv.firmId, userId, role: inv.role!, status: 'ACTIVE', createdBy: inv.invitedBy, updatedBy: userId,
      });
    } else {
      const [taken] = await tx.select({ id: schema.spUser.id }).from(schema.spUser)
        .where(sql`${schema.spUser.spId} = ${inv.spId} OR ${schema.spUser.userId} = ${userId}`);
      if (taken) throw new AppError('SP_USER_EXISTS');
      await tx.insert(schema.spUser).values({ firmId: inv.firmId, spId: inv.spId!, userId, status: 'ACTIVE', createdBy: inv.invitedBy, updatedBy: userId });
    }
    await tx.update(schema.invitation)
      .set({ status: 'ACCEPTED', acceptedAt: new Date(), acceptedBy: userId, version: sql`${schema.invitation.version} + 1`, updatedAt: new Date(), updatedBy: userId })
      .where(eq(schema.invitation.id, inv.id));
    await recordAudit(tx, { firmId: inv.firmId, actor: { type: inv.kind === 'MEMBER' ? 'member' : 'sp_user', id: userId }, requestId }, {
      action: inv.kind === 'MEMBER' ? 'member.joined' : 'sp_user.joined',
      entity: 'invitation', entityId: inv.id, spId: inv.spId,
      after: { email: inv.email, role: inv.role },
    });
  }
}
