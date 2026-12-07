import { Inject, Injectable } from '@nestjs/common';
import { AppError, type Account, type PersonalExport } from '@sp/contracts';
import { and, asc, desc, eq, inArray, schema, sql, type Database, type Tx } from '@sp/db';
import { loadContexts } from '../platform/access';
import { recordAudit } from '../platform/audit';
import type { UserContext } from '../platform/operations';
import { DATABASE } from '../platform/tokens';
import { CONFIG } from '../config/config.module';
import { sarajevoToday } from '../config/today';
import type { ConfigReader } from '@sp/db';

type Prefs = { language: Account['language']; theme: Account['theme'] };

/** "My account" (business 19.1): profile, preferences, personal data download and account deletion. */
@Injectable()
export class AccountService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: ConfigReader,
  ) {}

  async get(ctx: UserContext): Promise<Account> {
    return this.db.runAsUser(ctx.user.id, (tx) => this.load(tx, ctx.user.id));
  }

  private async load(tx: Tx, userId: string): Promise<Account> {
    const [u] = await tx.select().from(schema.user).where(eq(schema.user.id, userId));
    if (!u) throw new AppError('UNAUTHENTICATED');
    const [s] = await tx.select().from(schema.userSettings).where(eq(schema.userSettings.userId, userId));
    return {
      id: u.id, name: u.name, email: u.email, phone: s?.phone ?? null,
      language: (s?.language as Prefs['language'] | undefined) ?? 'ba', theme: (s?.theme as Prefs['theme'] | undefined) ?? 'system',
    };
  }

  async update(ctx: UserContext, input: { name?: string | undefined; phone?: string | null | undefined }): Promise<Account> {
    return this.db.runAsUser(ctx.user.id, async (tx) => {
      if (input.name !== undefined) await tx.update(schema.user).set({ name: input.name.trim(), updatedAt: new Date() }).where(eq(schema.user.id, ctx.user.id));
      if (input.phone !== undefined) {
        const phone = input.phone === null || input.phone.trim() === '' ? null : input.phone.trim();
        await tx.insert(schema.userSettings).values({ userId: ctx.user.id, phone }).onConflictDoUpdate({ target: schema.userSettings.userId, set: { phone, updatedAt: new Date() } });
      }
      return this.load(tx, ctx.user.id);
    });
  }

  async setPreferences(ctx: UserContext, prefs: Prefs): Promise<Account> {
    return this.db.runAsUser(ctx.user.id, async (tx) => {
      await tx.insert(schema.userSettings).values({ userId: ctx.user.id, ...prefs }).onConflictDoUpdate({ target: schema.userSettings.userId, set: { ...prefs, updatedAt: new Date() } });
      return this.load(tx, ctx.user.id);
    });
  }

  /** Everything the platform holds about the user, as JSON (business 19.1 "Moji podaci"). */
  async exportPersonal(ctx: UserContext): Promise<PersonalExport> {
    const contexts = await loadContexts(this.db, ctx.user.id);
    const base = await this.db.runAsUser(ctx.user.id, async (tx) => {
      const account = await this.load(tx, ctx.user.id);
      const [u] = await tx.select({ createdAt: schema.user.createdAt }).from(schema.user).where(eq(schema.user.id, ctx.user.id));
      return { account, createdAt: u!.createdAt };
    });
    const audit: PersonalExport['audit_events'] = [];
    const sp_access: PersonalExport['sp_access'] = [];
    const firmIds = [...new Set(contexts.map((c) => c.firm_id))];
    for (const firmId of firmIds) {
      const own = contexts.find((c) => c.firm_id === firmId)!;
      await this.db.runInScope({ firmId, actor: { type: 'member', id: ctx.user.id }, ...(own.role === 'SP_USER' && own.sp_id ? { spId: own.sp_id } : {}) }, async (tx) => {
        const rows = await tx
          .select({ at: schema.auditEvent.at, action: schema.auditEvent.action, entity: schema.auditEvent.entity, entityId: schema.auditEvent.entityId })
          .from(schema.auditEvent)
          .where(eq(schema.auditEvent.actorId, ctx.user.id))
          .orderBy(desc(schema.auditEvent.at))
          .limit(500);
        audit.push(...rows.map((r) => ({ at: r.at.toISOString(), action: r.action, entity: r.entity, entity_id: r.entityId })));
        for (const c of contexts.filter((x) => x.firm_id === firmId && x.sp_id)) {
          const [s] = await tx.select({ name: schema.sp.name }).from(schema.sp).where(eq(schema.sp.id, c.sp_id!));
          if (s) sp_access.push({ firm_name: c.firm_name, sp_name: s.name });
        }
        await recordAudit(tx, { firmId, actor: { type: own.role === 'SP_USER' ? 'sp_user' : 'member', id: ctx.user.id }, requestId: ctx.requestId }, { action: 'account.exported', entity: 'user', entityId: ctx.user.id });
      });
    }
    const memberships = await this.db.runAsUser(ctx.user.id, async (tx) =>
      tx.select({ firm_name: schema.firm.name, role: schema.firmMember.role, status: schema.firmMember.status })
        .from(schema.firmMember).innerJoin(schema.firm, eq(schema.firm.id, schema.firmMember.firmId)).orderBy(asc(schema.firm.name)));
    return {
      generated_at: new Date().toISOString(),
      user: { id: base.account.id, name: base.account.name, email: base.account.email, phone: base.account.phone, created_at: base.createdAt.toISOString() },
      preferences: { language: base.account.language, theme: base.account.theme },
      memberships,
      sp_access,
      audit_events: audit.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 1000),
    };
  }

  /**
   * Deletes the account (business 19.1, 19.6): blocked for the last OWNER of a firm (AC-19.2); memberships end, the
   * credentials and sessions are removed, and the personal data in the user row is anonymized after
   * `retention.member_anonymize_days`. The member's actions stay in the audit log.
   */
  async deleteAccount(ctx: UserContext): Promise<void> {
    const contexts = await loadContexts(this.db, ctx.user.id);
    const memberCtx = contexts.filter((c) => c.role !== 'SP_USER');
    for (const c of memberCtx.filter((x) => x.role === 'OWNER')) {
      const others = await this.db.runInScope({ firmId: c.firm_id, actor: { type: 'member', id: ctx.user.id } }, async (tx) =>
        tx.select({ id: schema.firmMember.id }).from(schema.firmMember)
          .where(and(eq(schema.firmMember.role, 'OWNER'), eq(schema.firmMember.status, 'ACTIVE'), sql`${schema.firmMember.userId} <> ${ctx.user.id}`)));
      if (others.length === 0) throw new AppError('LAST_OWNER', { firm: c.firm_name });
    }
    for (const c of memberCtx) {
      await this.db.runInScope({ firmId: c.firm_id, actor: { type: 'member', id: ctx.user.id } }, async (tx) => {
        await tx.update(schema.firmMember).set({ status: 'DISABLED', updatedAt: new Date() }).where(eq(schema.firmMember.userId, ctx.user.id));
        // R-1.4.3: their SPs become "Nedodijeljeni".
        await tx.delete(schema.spAssignment).where(eq(schema.spAssignment.userId, ctx.user.id));
        await recordAudit(tx, { firmId: c.firm_id, actor: { type: 'member', id: ctx.user.id }, requestId: ctx.requestId }, { action: 'account.deleted', entity: 'user', entityId: ctx.user.id });
      });
    }
    for (const c of contexts.filter((x) => x.role === 'SP_USER' && x.sp_id)) {
      await this.db.runInScope({ firmId: c.firm_id, spId: c.sp_id!, actor: { type: 'sp_user', id: ctx.user.id } }, async (tx) => {
        await tx.update(schema.spUser).set({ status: 'DISABLED', updatedAt: new Date() }).where(eq(schema.spUser.userId, ctx.user.id));
        await recordAudit(tx, { firmId: c.firm_id, actor: { type: 'sp_user', id: ctx.user.id }, requestId: ctx.requestId }, { action: 'account.deleted', entity: 'user', entityId: ctx.user.id, spId: c.sp_id });
      });
    }
    const days = this.config.get<number>('retention.member_anonymize_days', sarajevoToday());
    const anonymizeAfter = new Date(Date.now() + days * 86_400_000);
    await this.db.runAsUser(ctx.user.id, async (tx) => {
      await tx.delete(schema.session).where(eq(schema.session.userId, ctx.user.id));
      await tx.delete(schema.account).where(eq(schema.account.userId, ctx.user.id));
      await tx.insert(schema.userSettings).values({ userId: ctx.user.id, deletedAt: new Date(), anonymizeAfter })
        .onConflictDoUpdate({ target: schema.userSettings.userId, set: { deletedAt: new Date(), anonymizeAfter, updatedAt: new Date() } });
    });
  }
}

