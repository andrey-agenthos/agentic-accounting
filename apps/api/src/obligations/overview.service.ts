import { Inject, Injectable } from '@nestjs/common';
import { AppError, sendDayOf, type ListOutput, type OverviewListInput, type OverviewRow, type OverviewSetFiling } from '@sp/contracts';
import { newId, sql } from '@sp/db';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { legalDues } from './legal-dues';
import { todayIso } from './months';
import { OverviewRepository, type OverviewParams, type OverviewRaw } from './overview.repository';
import { OBLIGATION_SETTINGS, type ObligationSettingsProvider } from './ports';

/** Monthly overview (business 6.2): server-side aggregation over the SPs the member can see (AC-6.1, AC-6.3). */
@Injectable()
export class OverviewService {
  constructor(
    @Inject(OverviewRepository) private readonly repo: OverviewRepository,
    @Inject(OBLIGATION_SETTINGS) private readonly settings: ObligationSettingsProvider,
  ) {}

  async params(ctx: Pick<ScopedContext, 'tx' | 'firmId' | 'role' | 'user'>, month: string, spIds?: string[]): Promise<OverviewParams> {
    const cfg = await this.settings.forFirm(ctx.tx, ctx.firmId);
    return {
      month, allowOpenMonth: cfg.allowOpenMonth, today: todayIso(), sendDay: sendDayOf(month, cfg.emailRunReminderDay), soonDays: cfg.dueDaysBefore,
      stmtMissingDay: sendDayOf(month, cfg.stmtMissingDay), dues: legalDues(month),
      assignedTo: ctx.role === 'ACCOUNTANT' ? ctx.user.id : undefined, spIds,
    };
  }

  /** The firm's deadlines for tasks (business 28): the send day of a period and how soon before a due date a payment is a task. */
  async timing(ctx: Pick<ScopedContext, 'tx' | 'firmId'>): Promise<{ sendDayOf: (period: string) => string; soonDays: number }> {
    const cfg = await this.settings.forFirm(ctx.tx, ctx.firmId);
    return { sendDayOf: (period) => sendDayOf(period, cfg.emailRunReminderDay), soonDays: cfg.dueDaysBefore };
  }

  async list(ctx: ScopedContext, input: OverviewListInput): Promise<ListOutput<OverviewRow>> {
    const { month, ...list } = input;
    return this.repo.list(ctx.tx, await this.params(ctx, month), list);
  }

  /** Every SP row of `month` with its month checks (tech 13.8): read by the "Čeka vas" `month` source. */
  async rows(ctx: Pick<ScopedContext, 'tx' | 'firmId' | 'role' | 'user'>, month: string): Promise<OverviewRaw[]> {
    return this.repo.rows(ctx.tx, await this.params(ctx, month));
  }

  async get(ctx: ScopedContext, spId: string, month: string): Promise<OverviewRow> {
    const [row] = await this.repo.rows(ctx.tx, await this.params(ctx, month, [spId]));
    if (!row) throw new AppError('NOT_FOUND');
    const { contact_email: _a, second_email: _b, month_amount: _c, ...out } = row;
    return out;
  }

  /**
   * Marks the month's tax or contributions return filed, or not (business 6.2.1). SPs the member cannot see are
   * skipped, not an error; SPs already in the asked state are left as they are. One audit event per change.
   */
  async setFiling(ctx: ScopedContext, input: OverviewSetFiling): Promise<{ changed: number }> {
    const visible = (await this.repo.rows(ctx.tx, await this.params(ctx, input.month, input.sp_ids))).map((r) => r.id);
    let changed = 0;
    for (const spId of visible) {
      const r = input.filed
        ? await ctx.tx.execute(sql`
            INSERT INTO month_filing (id, firm_id, sp_id, period, kind, filed_on, created_by, updated_by)
            VALUES (${newId()}, ${ctx.firmId}, ${spId}, ${input.month}, ${input.kind}, ${todayIso()}::date, ${ctx.user.id}, ${ctx.user.id})
            ON CONFLICT (sp_id, period, kind) DO NOTHING RETURNING id`)
        : await ctx.tx.execute(sql`DELETE FROM month_filing WHERE sp_id = ${spId} AND period = ${input.month} AND kind = ${input.kind} RETURNING id`);
      if (r.rows.length === 0) continue;
      changed++;
      await recordAudit(ctx.tx, ctx, {
        action: input.filed ? 'month.filed' : 'month.unfiled', entity: 'month_filing', entityId: String((r.rows[0] as { id: string }).id), spId,
        after: { period: input.month, kind: input.kind },
      });
    }
    return { changed };
  }
}
