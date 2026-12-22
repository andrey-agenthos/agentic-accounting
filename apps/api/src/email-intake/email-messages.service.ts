import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError, PUBLIC_EMAIL_DOMAINS, type EmailMessageRow, type ListInput, type ListOutput } from '@sp/contracts';
import { queryList, schema, sql, type Database, type FieldDef, type ListSpec } from '@sp/db';
import type { Env } from '../env';
import { NotificationsService } from '../notifications/notifications.service';
import { assertSpAccess } from '../platform/access';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { DATABASE, ENV } from '../platform/tokens';
import { reasonOf, type VorxosEmailEvent } from './email-events';
import { EmailIntakeRepository } from './email-intake.repository';
import { EMAIL_INTAKE_PROVIDER, FILES_GONE, type EmailIntakeProvider } from './ports';

/** `email.held_days` (business 25.4). */
const HELD_DAYS = 30;
/** `email.declined_undo_days` (business 25.4): how long a declined message keeps its files, so a person can still approve it. */
const DECLINED_UNDO_DAYS = 7;

/** A declined message whose files are still at the provider: `expires_at` is when they go, and null once they are gone. */
const keepsFiles = (m: Row): boolean => m.status === 'DECLINED' && !!m.expiresAt && m.expiresAt.getTime() > Date.now();

const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });
const LIST: ListSpec = {
  idExpr: sql`email_message.id`,
  defaultSort: [{ field: 'received_at', direction: 'desc' }],
  searchExpr: sql`f_unaccent(lower(email_message.from_address || ' ' || email_message.subject))`,
  fields: {
    received_at: f({ type: 'date', pgType: 'date', expr: sql`email_message.received_at`, sortable: true }),
    from_address: f({ type: 'text', pgType: 'text', expr: sql`email_message.from_address`, sortable: true }),
    subject: f({ type: 'text', pgType: 'text', expr: sql`email_message.subject`, sortable: true }),
    status: f({ type: 'enum', pgType: 'text', expr: sql`email_message.status`, sortExpr: sql`email_message.status`, sortable: true }),
    reason: f({ type: 'enum', pgType: 'text', expr: sql`email_message.reason`, sortExpr: sql`coalesce(email_message.reason, '')` }),
  },
};

type Row = typeof schema.emailMessage.$inferSelect;

const toRow = (m: Row): EmailMessageRow => ({
  id: m.id, from_address: m.fromAddress, from_domain: m.fromDomain, subject: m.subject, received_at: m.receivedAt.toISOString(),
  status: m.status as EmailMessageRow['status'], reason: m.reason, attachments: m.attachments.map((a) => ({ ...a, outcome: a.outcome ?? null })),
  file_names: m.attachments.map((a) => a.filename).join(', '),
  decided_at: m.decidedAt?.toISOString() ?? null, expires_at: m.expiresAt?.toISOString() ?? null,
  domain_is_public: PUBLIC_EMAIL_DOMAINS.includes(m.fromDomain), version: m.version,
  import_state: (m.importState as EmailMessageRow['import_state']) ?? null,
  import_note: m.importNote ? { statements: m.importNote.statements, sp_names: m.importNote.sp_names, unmatched_accounts: m.importNote.unmatched_accounts, other_documents: m.importNote.other_documents, failed_documents: m.importNote.failed_documents, reason: m.importNote.reason } : null,
});

/**
 * Mail that arrived on a firm address and the decisions on held mail (business 25.4, tech 12.3-12.5). VorxOS decides whether a
 * message is held; this keeps the mirror and carries out a person's decision, once.
 */
@Injectable()
export class EmailMessagesService {
  private readonly log = new Logger('EmailMessages');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(EmailIntakeRepository) private readonly repo: EmailIntakeRepository,
    @Inject(EMAIL_INTAKE_PROVIDER) private readonly provider: EmailIntakeProvider,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  /* ---------------- the webhook ---------------- */

  /**
   * Applies one VorxOS event. The inbox (VorxOS id, or the address in the older shape) names the firm (platform-level lookup,
   * then everything runs in that firm's scope). Delivering the same message twice changes nothing, and a decided message is
   * never moved back. Mail held from a sender on the firm's block list is declined here at once: VorxOS has no blocking rule
   * yet (R25 V-9), so the app keeps it. Returns what happened, for the webhook answer and the tests.
   */
  async ingest(event: VorxosEmailEvent): Promise<'applied' | 'duplicate' | 'unknown_inbox'> {
    const firmId = await this.firmOf(event.inbox);
    // An address that was replaced or never existed: mail to it is dropped without trace (business R-25.2.3, AC-25.11).
    if (!firmId) return 'unknown_inbox';

    const m = event.message;
    const from = m.from.trim().toLowerCase();
    const fromDomain = from.split('@')[1] ?? '';
    const at = new Date(m.received_at);
    const receivedAt = Number.isNaN(at.getTime()) ? new Date() : at;
    const status = event.type === 'EMAIL_HELD' ? 'HELD' : event.type === 'EMAIL_IMPORTED' ? 'IMPORTED' : event.type === 'EMAIL_REJECTED' ? 'REJECTED' : 'DECLINED';
    const reason = reasonOf(m.reason);
    if (reason === 'OTHER') this.log.warn(`unknown VorxOS email reason: ${m.reason}`);
    const scope = { firmId, actor: { type: 'system' as const, id: null } };
    const outcome = await this.db.runInScope(scope, async (tx) => {
      const values = {
        firmId, vorxosMessageId: m.id, fromAddress: from, fromDomain, subject: m.subject.slice(0, 200),
        receivedAt, status, reason, attachments: m.attachments,
        expiresAt: status === 'HELD' ? new Date(receivedAt.getTime() + HELD_DAYS * 86_400_000) : null,
        ...(event.jobId ? { vorxosJobId: event.jobId, importState: 'PROCESSING' } : {}),
      };
      const inserted = await tx.insert(schema.emailMessage).values(values).onConflictDoNothing().returning({ id: schema.emailMessage.id });
      await tx.execute(sql`UPDATE email_intake SET last_received_at = greatest(coalesce(last_received_at, ${receivedAt}), ${receivedAt}), updated_at = now() WHERE firm_id = ${firmId}`);
      if (inserted.length > 0) return 'inserted' as const;
      // The job of a message a person approved here arrives later with EMAIL_IMPORTED: remember it, so its statements are read.
      const job = event.jobId
        ? await tx.execute(sql`UPDATE email_message SET vorxos_job_id = ${event.jobId}, import_state = 'PROCESSING', version = version + 1, updated_at = now()
            WHERE vorxos_message_id = ${m.id} AND vorxos_job_id IS NULL AND (status IN ('HELD','IMPORTED') OR (status = 'DECLINED' AND expires_at IS NOT NULL)) RETURNING id`)
        : { rows: [] };
      // Already known. Only a held message (or a declined one that keeps its files) may move on; the rest is a replay.
      if (status === 'HELD') return job.rows.length > 0 ? ('inserted' as const) : ('duplicate' as const);
      const moved = await tx.execute(sql`UPDATE email_message SET status = ${status}, reason = coalesce(${reason}, reason), expires_at = NULL, version = version + 1, updated_at = now()
        WHERE vorxos_message_id = ${m.id} AND (status = 'HELD' OR (${status} = 'IMPORTED' AND status = 'DECLINED' AND expires_at IS NOT NULL)) RETURNING id`);
      // Declined here with its files still kept, and now thrown away at the provider: it can no longer be approved.
      if (status !== 'IMPORTED') await tx.execute(sql`UPDATE email_message SET expires_at = NULL, version = version + 1, updated_at = now()
        WHERE vorxos_message_id = ${m.id} AND status = 'DECLINED' AND expires_at IS NOT NULL`);
      return moved.rows.length > 0 || job.rows.length > 0 ? ('inserted' as const) : ('duplicate' as const);
    });
    if (outcome === 'duplicate') return 'duplicate';
    if (status === 'HELD') {
      if (await this.declineIfBlocked(firmId, m.id, from, fromDomain)) return 'applied';
      // One per firm per hour (business 25.10).
      const hour = Math.floor(Date.now() / 3_600_000);
      await this.notifications.emit({ firmId, type: 'email_held', dedupeKey: `email_held:${firmId}:${hour}`, actionUrl: '/attention?tab=email', params: { from } });
    }
    return 'applied';
  }

  /** The firm whose inbox this is: by VorxOS inbox id, or by address (alias on the stored or configured domain). */
  private async firmOf(inbox: VorxosEmailEvent['inbox']): Promise<string | null> {
    if ('id' in inbox) {
      return this.db.runCrossFirm('vorxos email event: find the firm of an inbox', async (tx) =>
        ((await tx.execute(sql`SELECT firm_id FROM email_intake WHERE vorxos_inbox_id = ${inbox.id}`)).rows[0] as { firm_id: string } | undefined)?.firm_id ?? null);
    }
    const [local, domain] = inbox.address.trim().toLowerCase().split('@');
    if (!local || !domain) return null;
    return this.db.runCrossFirm('vorxos email event: find the firm of an inbox', async (tx) => {
      const rows = (await tx.execute(sql`SELECT firm_id, address FROM email_intake WHERE alias = ${local}`)).rows as { firm_id: string; address: string | null }[];
      const row = rows[0];
      if (!row) return null;
      const known = row.address ? row.address.split('@')[1] : this.env.EMAIL_INBOUND_DOMAIN.toLowerCase();
      return domain === known ? row.firm_id : null;
    });
  }

  /** Held mail from a blocked address or domain: declined at the provider and here, without a notification (business 25.4). */
  private async declineIfBlocked(firmId: string, vorxosMessageId: string, from: string, fromDomain: string): Promise<boolean> {
    const scope = { firmId, actor: { type: 'system' as const, id: null } };
    const blocked = await this.db.runInScope(scope, async (tx) =>
      (await tx.execute(sql`SELECT 1 FROM email_sender WHERE kind = 'BLOCK' AND (value = ${from} OR value = ${fromDomain}) LIMIT 1`)).rows.length > 0);
    if (!blocked) return false;
    const sent = await this.provider.decide({ firmId, vorxosMessageId, decision: 'DECLINE' });
    if (!sent.ok) { this.log.warn(`held mail ${vorxosMessageId} from blocked ${from} not declined at the provider: ${sent.error}`); return false; }
    await this.db.runInScope(scope, (tx) => tx.execute(sql`UPDATE email_message SET status = 'DECLINED', reason = 'BLOCKED', decided_at = now(), expires_at = NULL, version = version + 1, updated_at = now()
      WHERE vorxos_message_id = ${vorxosMessageId} AND status = 'HELD'`));
    return true;
  }

  /* ---------------- reads ---------------- */

  list(ctx: ScopedContext, input: ListInput): Promise<ListOutput<EmailMessageRow>> {
    return queryList(ctx.tx, LIST, input, {
      select: sql`email_message.*`,
      from: sql`FROM email_message`,
      where: sql`true`,
      mapRow: (r) => toRow({
        id: String(r['id']), createdAt: new Date(r['created_at'] as string), createdBy: null, updatedAt: new Date(r['updated_at'] as string), updatedBy: null,
        version: Number(r['version']), firmId: String(r['firm_id']), vorxosMessageId: String(r['vorxos_message_id']), fromAddress: String(r['from_address']),
        fromDomain: String(r['from_domain']), subject: String(r['subject']), receivedAt: new Date(r['received_at'] as string), status: String(r['status']),
        reason: r['reason'] ? String(r['reason']) : null, attachments: (r['attachments'] ?? []) as Row['attachments'],
        decidedBy: null, decidedAt: r['decided_at'] ? new Date(r['decided_at'] as string) : null, expiresAt: r['expires_at'] ? new Date(r['expires_at'] as string) : null,
        vorxosJobId: r['vorxos_job_id'] ? String(r['vorxos_job_id']) : null, importState: r['import_state'] ? String(r['import_state']) : null,
        importNote: (r['import_note'] ?? null) as Row['importNote'],
      }),
    });
  }

  async waiting(ctx: ScopedContext): Promise<{ held: number }> {
    const r = await ctx.tx.execute(sql`SELECT count(*)::int AS n FROM email_message WHERE status = 'HELD' AND (expires_at IS NULL OR expires_at > now())`);
    return { held: Number((r.rows[0] as { n: number }).n) };
  }

  /* ---------------- decisions ---------------- */

  approveOnce(ctx: ScopedContext, id: string): Promise<EmailMessageRow> {
    return this.approve(ctx, id, null);
  }

  /** Adds an `EMAIL` rule (or the `DOMAIN` one) for the sender, optionally bound to an SP, then imports the message. */
  approveAndAdd(ctx: ScopedContext, id: string, input: { kind: 'EMAIL' | 'DOMAIN'; sp_id?: string | null }): Promise<EmailMessageRow> {
    return this.approve(ctx, id, input);
  }

  /** Can be undone: the files stay at the provider until `expires_at`, then `purgeDeclined` deletes them (business 25.4). */
  async decline(ctx: ScopedContext, id: string): Promise<EmailMessageRow> {
    return this.refuse(ctx, id, false);
  }

  /** Final: the files are deleted at once. Also puts the sender on the block list: its future mail is declined without being held (business 25.4). */
  async declineAndBlock(ctx: ScopedContext, id: string): Promise<EmailMessageRow> {
    return this.refuse(ctx, id, true);
  }

  /**
   * Deletes the files of declined messages whose time to undo is over: tells the provider, then clears `expires_at`. The row
   * is locked, so it cannot be approved meanwhile. One the provider refuses is tried again on the next pass (and the provider
   * drops undecided mail by itself after `email.held_days`).
   */
  async purgeDeclined(): Promise<number> {
    const due = await this.db.runCrossFirm('email messages: list declined mail whose files are due for deletion', async (tx) =>
      (await tx.execute(sql`SELECT id, firm_id AS "firmId" FROM email_message WHERE status = 'DECLINED' AND expires_at <= now() ORDER BY expires_at LIMIT 200`)).rows as { id: string; firmId: string }[]);
    let done = 0;
    for (const d of due) {
      const purged = await this.db.runInScope({ firmId: d.firmId, actor: { type: 'system', id: null } }, async (tx) => {
        const [row] = (await tx.execute(sql`SELECT vorxos_message_id AS "messageId" FROM email_message
          WHERE id = ${d.id} AND status = 'DECLINED' AND expires_at <= now() FOR UPDATE SKIP LOCKED`)).rows as { messageId: string }[];
        if (!row) return false;
        const sent = await this.provider.decide({ firmId: d.firmId, vorxosMessageId: row.messageId, decision: 'DECLINE' });
        if (!sent.ok) { this.log.warn(`files of declined mail ${row.messageId} not deleted at the provider: ${sent.error}`); return false; }
        await tx.execute(sql`UPDATE email_message SET expires_at = NULL, version = version + 1, updated_at = now() WHERE id = ${d.id}`);
        return true;
      }).catch((e: unknown) => { this.log.error(`purging declined mail ${d.id}: ${e instanceof Error ? e.stack : String(e)}`); return false; });
      if (purged) done++;
    }
    return done;
  }

  /** The message, locked for a decision. `undo` also accepts a declined one that still has its files. */
  private async decidable(ctx: ScopedContext, id: string, undo: boolean): Promise<Row> {
    const [row] = await ctx.tx.select().from(schema.emailMessage).where(sql`${schema.emailMessage.id} = ${id}`).for('update');
    if (!row) throw new AppError('NOT_FOUND');
    if (row.status !== 'HELD' && !(undo && keepsFiles(row))) throw new AppError('INVALID_STATE');
    return row;
  }

  private async approve(ctx: ScopedContext, id: string, add: { kind: 'EMAIL' | 'DOMAIN'; sp_id?: string | null } | null): Promise<EmailMessageRow> {
    const msg = await this.decidable(ctx, id, true);
    let rule: { kind: 'EMAIL' | 'DOMAIN'; value: string; spId: string | null } | null = null;
    if (add) {
      if (add.kind === 'DOMAIN' && PUBLIC_EMAIL_DOMAINS.includes(msg.fromDomain)) throw new AppError('VALIDATION_FAILED', undefined, { kind: 'email_intake.err_public_domain' });
      // An ACCOUNTANT can bind a sender only to SPs assigned to them (business R-25.3.3).
      if (add.sp_id) await assertSpAccess(ctx.tx, { role: ctx.role, userId: ctx.user.id, firmId: ctx.firmId }, add.sp_id);
      rule = { kind: add.kind, value: add.kind === 'EMAIL' ? msg.fromAddress : msg.fromDomain, spId: add.sp_id ?? null };
    }
    // The provider first: if it refuses, nothing here changes.
    const sent = await this.provider.decide({ firmId: ctx.firmId, vorxosMessageId: msg.vorxosMessageId, decision: 'APPROVE' });
    if (!sent.ok) throw new AppError(sent.error === FILES_GONE ? 'INVALID_STATE' : 'EMAIL_FAILED');
    if (rule) await this.addRule(ctx, rule);
    const after = await this.settle(ctx, msg, 'IMPORTED', null);
    await recordAudit(ctx.tx, ctx, { action: 'email_message.approved', entity: 'email_message', entityId: id, before: { status: msg.status }, after: { status: 'IMPORTED', rule: rule ? { kind: rule.kind, value: rule.value, sp_id: rule.spId } : null } });
    return toRow(after);
  }

  private async refuse(ctx: ScopedContext, id: string, block: boolean): Promise<EmailMessageRow> {
    const msg = await this.decidable(ctx, id, false);
    let filesUntil: Date | null = null;
    if (block) {
      const sent = await this.provider.decide({ firmId: ctx.firmId, vorxosMessageId: msg.vorxosMessageId, decision: 'DECLINE' });
      if (!sent.ok) throw new AppError('EMAIL_FAILED');
      await this.addRule(ctx, { kind: 'BLOCK', value: msg.fromAddress, spId: null });
    } else {
      // Never past the day the provider drops held mail itself.
      filesUntil = new Date(Math.min(Date.now() + DECLINED_UNDO_DAYS * 86_400_000, msg.expiresAt?.getTime() ?? Infinity));
    }
    const after = await this.settle(ctx, msg, 'DECLINED', filesUntil);
    await recordAudit(ctx.tx, ctx, { action: 'email_message.declined', entity: 'email_message', entityId: id, before: { status: 'HELD' }, after: { status: 'DECLINED', blocked: block } });
    return toRow(after);
  }

  private async settle(ctx: ScopedContext, msg: Row, status: 'IMPORTED' | 'DECLINED', expiresAt: Date | null): Promise<Row> {
    const [row] = await ctx.tx.update(schema.emailMessage)
      .set({ status, decidedBy: ctx.user.id, decidedAt: new Date(), expiresAt, version: sql`${schema.emailMessage.version} + 1`, updatedAt: new Date(), updatedBy: ctx.user.id })
      .where(sql`${schema.emailMessage.id} = ${msg.id}`).returning();
    return row!;
  }

  /** Adds a sender rule unless an equal one exists (the sender may already be listed). Audited and copied to the provider like the settings screen's. */
  private async addRule(ctx: ScopedContext, rule: { kind: 'EMAIL' | 'DOMAIN' | 'BLOCK'; value: string; spId: string | null }): Promise<void> {
    if (await this.repo.senderExists(ctx.tx, rule.kind, rule.value)) return;
    const senderId = await this.repo.insertSender(ctx.tx, ctx.firmId, ctx.actor.id, rule);
    await recordAudit(ctx.tx, ctx, { action: 'email_sender.added', entity: 'email_sender', entityId: senderId, after: { kind: rule.kind, value: rule.value, sp_id: rule.spId } });
    const [intake] = await ctx.tx.select({ inboxId: schema.emailIntake.vorxosInboxId }).from(schema.emailIntake);
    const synced = await this.provider.syncSender({ firmId: ctx.firmId, inboxId: intake?.inboxId ?? null, action: 'ADD', rule });
    if (!synced.ok) this.log.warn(`sender rule ${rule.kind} ${rule.value} not copied to the provider: ${synced.error}`);
  }
}
