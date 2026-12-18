import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError, type EmailPreview, type EmailRunStatus, type ListOutput, type OverviewListInput, type OverviewRow } from '@sp/contracts';
import { schema, sql, type Database, type Tx } from '@sp/db';
import { vatPayment, type VatPayment } from '@sp/domain';
import { renderHtml } from '@sp/email';
import { recordAudit } from '../platform/audit';
import { firmMailLogo } from '../platform/firm-logo';
import { rsConfigStore } from '../taxes/config/rs-config';
import { deliverMail, type EmailTransport } from '../platform/email';
import type { ScopedContext } from '../platform/operations';
import { DATABASE, EMAIL, ENV } from '../platform/tokens';
import type { Env } from '../env';
import { NotificationsService } from '../notifications/notifications.service';
import { buildObligationsEmail, type EmailContent } from './email-content';
import { previousMonth, todayIso } from './months';
import { ObligationsService } from './obligations.service';
import { defaultTiming, OverviewRepository, type OverviewRaw } from './overview.repository';
import { OverviewService } from './overview.service';
import { JOBS, OBLIGATION_ATTACHMENTS, OBLIGATION_SETTINGS, type Jobs, type ObligationAttachment, type ObligationAttachments, type ObligationSettingsProvider } from './ports';

export const EMAIL_JOB = 'obligation-email';
/** Retry with backoff, 60 s … 12 h, at most 8 attempts (business 8.2). */
const BACKOFF_MS = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000, 43_200_000];
const MAX_ATTEMPTS = 8;
const LEASE_MINUTES = 5;
type Payload = { firmId: string; emailId: string };
type Raw = Record<string, unknown>;

/** Subject, text and the bytes of every attachment (business 8.3 keeps the attachments' hashes with the sent email). */
const contentHash = (text: string, files: readonly ObligationAttachment[]): string => {
  const h = createHash('sha256').update(text);
  for (const f of files) h.update(f.filename).update(f.content);
  return h.digest('hex');
};

/** The monthly obligations email run (business 8.2–8.4): readiness, preview, a durable queue, retries, results. */
@Injectable()
export class EmailRunService {
  private readonly log = new Logger('EmailRun');

  constructor(
    @Inject(OverviewRepository) private readonly overviewRepo: OverviewRepository,
    @Inject(OverviewService) private readonly overview: OverviewService,
    @Inject(ObligationsService) private readonly obligations: ObligationsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(OBLIGATION_SETTINGS) private readonly settings: ObligationSettingsProvider,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(EMAIL) private readonly mail: EmailTransport,
    @Inject(ENV) private readonly env: Env,
    @Inject(JOBS) private readonly jobs: Jobs,
    @Inject(OBLIGATION_ATTACHMENTS) private readonly attachments: ObligationAttachments,
  ) {}

  readiness(ctx: ScopedContext, input: OverviewListInput): Promise<ListOutput<OverviewRow>> {
    return this.overview.list(ctx, input);
  }

  /** The exact email an SP gets, built from the same rows the overview shows (AC-8.3). */
  private async content(tx: Tx, firmId: string, row: OverviewRaw, month: string, correction: boolean): Promise<EmailContent> {
    const cfg = await this.settings.forFirm(tx, firmId);
    const rows = (await tx.execute(sql`
      SELECT kind, period, (amount - paid_amount)::text AS amount, due_date::text AS due, (period < ${month}) AS arrears
      FROM obligation WHERE sp_id = ${row.id} AND status IN ('OPEN','PAID_PARTLY') AND (period = ${month} OR (${cfg.includeArrears} AND period < ${month}))
      ORDER BY (period < ${month}), period, array_position(ARRAY['CONTRIBUTIONS','INCOME_TAX','VAT','SERVICE_FEE']::text[], kind)`)).rows as { kind: never; period: string; amount: string; due: string; arrears: boolean }[];
    const firm = (await tx.execute(sql`SELECT name FROM firm WHERE id = ${firmId}`)).rows[0] as { name: string };
    // The PDV payment block (business 26.5.1) for the month's open PDV; left out while the UIO account is not configured.
    const vatLine = rows.find((r) => (r.kind as string) === 'VAT' && r.period === month && Number(r.amount) > 0);
    let vat: VatPayment | undefined;
    if (vatLine) {
      const sp = (await tx.execute(sql`SELECT pdv_number FROM sp WHERE id = ${row.id}`)).rows[0] as { pdv_number: string | null };
      const [y, m] = month.split('-').map(Number) as [number, number];
      vat = vatPayment(rsConfigStore.asOf(`${month}-01`), { year: y, month: m, amount: vatLine.amount, pdvNumber: sp.pdv_number }).payment ?? undefined;
    }
    // The change marker follows the month's charges whatever their status, so a payment never counts as a change.
    const built = buildObligationsEmail({
      firm: firm.name, ownerFirstName: row.owner.split(' ')[0] ?? row.owner, month, correction,
      lines: rows.map((r) => ({ kind: r.kind, period: r.period, amount: r.amount, due: r.due, arrears: Boolean(r.arrears) })),
      summary: cfg.includeSummary ? { income: row.income, expenses: row.expenses, ytd: row.limit_ytd, percent: row.limit_percent } : undefined,
      vatPayment: vat,
    });
    return { ...built, monthAmount: row.month_amount };
  }

  async preview(ctx: ScopedContext, spId: string, month: string): Promise<EmailPreview> {
    const [row] = await this.overviewRepo.rows(ctx.tx, await this.overview.params(ctx, month, [spId]));
    if (!row) throw new AppError('NOT_FOUND');
    const c = await this.content(ctx.tx, ctx.firmId, row, month, row.changed_after_send);
    const lines = (await ctx.tx.execute(sql`SELECT kind, period, (amount - paid_amount)::text AS amount, due_date::text AS due_date, (period < ${month}) AS arrears
      FROM obligation WHERE sp_id = ${spId} AND status IN ('OPEN','PAID_PARTLY') AND period <= ${month} ORDER BY (period < ${month}), period, array_position(ARRAY['CONTRIBUTIONS','INCOME_TAX','VAT','SERVICE_FEE']::text[], kind)`)).rows as Raw[];
    const files = await this.attachments.forEmail(ctx.tx, { firmId: ctx.firmId, spId, spName: row.name, month });
    return {
      to: [row.contact_email, row.second_email].filter((x): x is string => !!x), subject: c.subject, text: c.text, blocks: c.blocks,
      attachments: files.files.map((f) => ({ filename: f.filename, content_type: f.contentType, size: f.content.length, data_base64: f.content.toString('base64') })),
      attachments_missing: files.missing,
      lines: lines.map((l) => ({ kind: l['kind'] as never, period: String(l['period']), amount: String(l['amount']), due_date: String(l['due_date']), arrears: Boolean(l['arrears']) })),
      month_amount: c.monthAmount, total: c.total,
    };
  }

  /** Queues the emails of every ready SP (or the named ones). Nothing is sent to an SP already sent for the month unless `resend`. */
  async start(ctx: ScopedContext, input: { month: string; sp_ids?: string[] | undefined; resend: boolean }): Promise<{ queued: number; skipped: number; total_amount: string }> {
    const scope = { firmId: ctx.firmId, actorId: ctx.user.id };
    // The run never works from stale figures: recompute the month for the SPs it is about to mail (idempotent).
    const visible = await this.obligations.visibleSpIds(ctx);
    const target = input.sp_ids && visible ? input.sp_ids.filter((id) => visible.includes(id)) : (input.sp_ids ?? visible);
    const generated = await this.obligations.generate(ctx.tx, scope, input.month, target);
    const rows = await this.overviewRepo.rows(ctx.tx, await this.overview.params(ctx, input.month, input.sp_ids));
    const queued: string[] = [];
    let skipped = 0;
    let total = 0;
    for (const row of rows) {
      const eligible = row.readiness === 'READY' || (input.resend && row.readiness === 'ALREADY_SENT' && row.email_status === 'SENT');
      if (!eligible || !row.contact_email) { skipped++; continue; }
      const c = await this.content(ctx.tx, ctx.firmId, row, input.month, row.changed_after_send || row.email_status === 'SENT');
      const prior = (await ctx.tx.execute(sql`SELECT count(*)::int AS n FROM obligation_email WHERE sp_id = ${row.id} AND period = ${input.month} AND status = 'SENT'`)).rows[0] as { n: number };
      const [made] = await ctx.tx.insert(schema.obligationEmail).values({
        firmId: ctx.firmId, spId: row.id, period: input.month, status: 'QUEUED', recipients: [row.contact_email, row.second_email].filter(Boolean),
        total: c.total, monthAmount: c.monthAmount, correction: Number(prior.n), nextAttemptAt: new Date(), createdBy: ctx.user.id, updatedBy: ctx.user.id,
      }).onConflictDoNothing().returning({ id: schema.obligationEmail.id });
      if (!made) { skipped++; continue; }
      queued.push(made.id);
      total += Number(c.total);
    }
    await recordAudit(ctx.tx, ctx, { action: 'obligation_email.queued', entity: 'obligation_email', entityId: ctx.firmId, after: { month: input.month, queued: queued.length, skipped } });
    ctx.afterCommit(async () => {
      for (const id of queued) await this.jobs.enqueue(EMAIL_JOB, { firmId: ctx.firmId, emailId: id } satisfies Payload);
      await this.obligationsChanged(ctx.firmId, input.month, generated);
    });
    return { queued: queued.length, skipped, total_amount: (Math.round(total * 100) / 100).toFixed(2) };
  }

  private async obligationsChanged(firmId: string, month: string, g: { changedAfterEmail: { spId: string; spName: string }[] }): Promise<void> {
    for (const c of g.changedAfterEmail) {
      await this.notifications.emit({ firmId, spId: c.spId, type: 'obligation_changed_after_email', dedupeKey: `obl_changed:${c.spId}:${month}`, params: { obligation: `${c.spName} · ${month}` } });
    }
  }

  async status(ctx: ScopedContext, month: string): Promise<EmailRunStatus> {
    const scope = ctx.role === 'ACCOUNTANT' ? sql`AND e.sp_id IN (SELECT sp_id FROM sp_assignment WHERE user_id = ${ctx.user.id})` : sql``;
    const r = await ctx.tx.execute(sql`
      SELECT DISTINCT ON (e.sp_id) e.sp_id, sp.name AS sp_name, e.status, e.attempts, e.last_error, e.sent_at, e.total
      FROM obligation_email e JOIN sp ON sp.id = e.sp_id WHERE e.period = ${month} ${scope} ORDER BY e.sp_id, e.created_at DESC, e.id DESC`);
    const items = (r.rows as Raw[]).map((x) => ({
      sp_id: String(x['sp_id']), sp_name: String(x['sp_name']), status: x['status'] as 'QUEUED' | 'SENT' | 'FAILED', attempts: Number(x['attempts']),
      last_error: x['last_error'] === null ? null : String(x['last_error']), sent_at: x['sent_at'] ? new Date(x['sent_at'] as string).toISOString() : null, total: String(x['total']),
    })).sort((a, b) => a.sp_name.localeCompare(b.sp_name));
    const count = (s: string) => items.filter((i) => i.status === s).length;
    return { month, queued: count('QUEUED'), sent: count('SENT'), failed: count('FAILED'), total_amount: (Math.round(items.reduce((a, i) => a + Number(i.total), 0) * 100) / 100).toFixed(2), items };
  }

  async retryFailed(ctx: ScopedContext, month: string): Promise<{ queued: number; skipped: number; total_amount: string }> {
    const scope = ctx.role === 'ACCOUNTANT' ? sql`AND sp_id IN (SELECT sp_id FROM sp_assignment WHERE user_id = ${ctx.user.id})` : sql``;
    const r = await ctx.tx.execute(sql`
      UPDATE obligation_email e SET status = 'QUEUED', attempts = 0, next_attempt_at = now(), version = version + 1, updated_at = now()
      WHERE e.period = ${month} AND e.status = 'FAILED' ${scope}
        AND NOT EXISTS (SELECT 1 FROM obligation_email q WHERE q.sp_id = e.sp_id AND q.period = e.period AND q.status = 'QUEUED')
      RETURNING e.id, e.total`);
    const rows = r.rows as { id: string; total: string }[];
    ctx.afterCommit(async () => {
      for (const x of rows) await this.jobs.enqueue(EMAIL_JOB, { firmId: ctx.firmId, emailId: x.id } satisfies Payload);
    });
    await recordAudit(ctx.tx, ctx, { action: 'obligation_email.retried', entity: 'obligation_email', entityId: ctx.firmId, after: { month, queued: rows.length } });
    return { queued: rows.length, skipped: 0, total_amount: (Math.round(rows.reduce((a, x) => a + Number(x.total), 0) * 100) / 100).toFixed(2) };
  }

  /* ---------------- the worker side ---------------- */

  /** Job handler: sends one email, records the result and schedules a retry on failure. Safe to run twice. */
  async process({ firmId, emailId }: Payload): Promise<void> {
    const scope = { firmId, actor: { type: 'system' as const, id: null } };
    const claimed = await this.db.runInScope(scope, async (tx) => {
      const r = await tx.execute(sql`SELECT * FROM obligation_email WHERE id = ${emailId} FOR UPDATE`);
      const e = r.rows[0] as Raw | undefined;
      if (!e || e['status'] !== 'QUEUED') return null;
      if (e['next_attempt_at'] && new Date(e['next_attempt_at'] as string).getTime() > Date.now() + 1000) return null;
      await tx.execute(sql`UPDATE obligation_email SET next_attempt_at = now() + (${LEASE_MINUTES} || ' minutes')::interval WHERE id = ${emailId}`);
      const month = String(e['period']);
      const [row] = await this.overviewRepo.rows(tx, { month, allowOpenMonth: true, today: todayIso(), ...defaultTiming(month), spIds: [String(e['sp_id'])] });
      if (!row) return null;
      const content = await this.content(tx, firmId, row, month, Number(e['correction']) > 0);
      const files = (await this.attachments.forEmail(tx, { firmId, spId: String(e['sp_id']), spName: row.name, month })).files;
      const brand = await firmMailLogo(tx, firmId);
      return { spId: String(e['sp_id']), spName: row.name, month, attempts: Number(e['attempts']), recipients: (e['recipients'] as string[]) ?? [], content, files, brand };
    });
    if (!claimed) return;
    try {
      // The firm writes to its SP: its logo heads the email when it has one (sent inline), Tabula's otherwise.
      const html = await renderHtml(claimed.content, 'ba', { logo: claimed.brand?.logo });
      const inline = claimed.brand ? [claimed.brand.attachment] : [];
      let providerId: string | null = null;
      // The key is per queued email and address: a retry after a failure on a later address does not mail the earlier ones twice.
      for (const to of claimed.recipients) {
        const r = await deliverMail(this.mail, { to, subject: claimed.content.subject, text: claimed.content.text, html, attachments: [...inline, ...claimed.files.map((f) => ({ filename: f.filename, content: f.content, contentType: f.contentType }))], category: 'obligations', idempotencyKey: `obligation_email:${emailId}:${to}` });
        providerId ??= r.id ?? null;
      }
      await this.db.runInScope(scope, (tx) => tx.execute(sql`UPDATE obligation_email SET status = 'SENT', provider_message_id = ${providerId}, bounced_at = NULL, attempts = ${claimed.attempts + 1}, sent_at = now(), last_error = NULL, next_attempt_at = NULL,
        total = ${claimed.content.total}, month_amount = ${claimed.content.monthAmount}, content_hash = ${contentHash(claimed.content.subject + claimed.content.text, claimed.files)},
        version = version + 1, updated_at = now() WHERE id = ${emailId}`));
    } catch (err) {
      const attempts = claimed.attempts + 1;
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      const final = attempts >= MAX_ATTEMPTS;
      const delay = this.env.NODE_ENV === 'test' ? 0 : (BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)] ?? 43_200_000);
      await this.db.runInScope(scope, (tx) => tx.execute(sql`UPDATE obligation_email SET attempts = ${attempts}, last_error = ${message}, status = ${final ? 'FAILED' : 'QUEUED'},
        next_attempt_at = ${final ? null : new Date(Date.now() + delay)}, version = version + 1, updated_at = now() WHERE id = ${emailId}`));
      if (final) {
        await this.notifications.emit({ firmId, spId: claimed.spId, type: 'obligations_email_failed', dedupeKey: `obl_email_failed:${emailId}`, params: { sp: claimed.spName, month: claimed.month }, actionUrl: `/monthly-obligations?month=${claimed.month}` });
      } else {
        await this.jobs.enqueue(EMAIL_JOB, { firmId, emailId } satisfies Payload, { delayMs: delay });
      }
    }
  }

  /** Every minute: picks up queued emails whose lease expired (a restart lost the in-process timer). */
  async sweep(): Promise<number> {
    const due = await this.db.runCrossFirm('obligation email sweep', async (tx) =>
      (await tx.execute(sql`SELECT firm_id, id FROM obligation_email WHERE status = 'QUEUED' AND (next_attempt_at IS NULL OR next_attempt_at <= now()) LIMIT 500`)).rows as { firm_id: string; id: string }[]);
    for (const d of due) await this.jobs.enqueue(EMAIL_JOB, { firmId: d.firm_id, emailId: d.id } satisfies Payload);
    return due.length;
  }

  /** The 6th at 09:00: the previous month's obligations email has not gone out for some SPs (business 18.2). */
  async runNotSentReminder(month: string = previousMonth()): Promise<number> {
    const firms = await this.db.runCrossFirm('email run: list firms', async (tx) => (await tx.execute(sql`SELECT id FROM firm`)).rows as { id: string }[]);
    let n = 0;
    for (const f of firms) {
      const open = await this.db.runInScope({ firmId: f.id, actor: { type: 'system', id: null } }, async (tx) =>
        (await this.overviewRepo.rows(tx, { month, allowOpenMonth: false, today: todayIso(), ...defaultTiming(month) })).filter((r) => r.readiness !== 'ALREADY_SENT' && r.readiness !== 'NOTHING_TO_PAY' && r.readiness !== 'OVER_LIMIT').length);
      if (open > 0) {
        await this.notifications.emit({ firmId: f.id, type: 'obligations_email_not_sent', dedupeKey: `email_not_sent:${month}`, params: { month, count: open }, actionUrl: `/monthly-obligations?month=${month}` });
        n++;
      }
    }
    return n;
  }
}
