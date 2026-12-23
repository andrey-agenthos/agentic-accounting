import { Inject, Injectable } from '@nestjs/common';
import {
  ACTION_GROUPS, LINE_GROUPS, MONTH_BUCKETS, can, type ActionGroup, type ActionItemRow, type ActionItemsListInput, type ActionItemsSummary, type ActionSeverity, type MonthBucket,
} from '@sp/contracts';
import { previousMonth } from '../obligations/months';
import type { OverviewRaw } from '../obligations/overview.repository';
import { sarajevoToday } from '../config/today';
import { EmailIntakeService } from '../email-intake/email-intake.service';
import type { ScopedContext } from '../platform/operations';
import { TransactionsService } from '../statements/transactions.service';
import { OverviewService } from '../obligations/overview.service';
import { buildSources, type ActionContext, type ActionSource } from './sources';

/** Month tasks that summarise rows another tab already lists (business 28.11): not counted twice in the total. */
const ALSO_LISTED_CODES: ReadonlySet<string> = new Set(['open_lines']);

const SEVERITY_RANK: Record<ActionSeverity, number> = { danger: 3, warning: 2, info: 1 };

/** The groups of the "Mjesec" tab: every task of a step (business 28.8). */
const MONTH_TAB_GROUPS: ReadonlySet<ActionGroup> = new Set(['send', 'deadlines', 'limit']);

/**
 * Entrepreneurs whose only open task in the "Mjesec" tab is "ready to send" (business 28.13.5, R-28.25): the list folds them
 * into one notice line, and the badges count that line as one (R-28.26). Anyone with another task stays a row.
 */
export function readyOnlySps(rows: readonly ActionItemRow[]): Set<string> {
  const bySp = new Map<string, ActionItemRow[]>();
  for (const r of rows) if (r.sp_id && MONTH_TAB_GROUPS.has(r.group)) bySp.set(r.sp_id, [...(bySp.get(r.sp_id) ?? []), r]);
  return new Set([...bySp].filter(([, own]) => own.length === 1 && own[0]!.code === 'ready_to_send').map(([sp]) => sp));
}

/**
 * "Čeka vas" (business 6.3, tech 13): everything waiting for a person, read from its sources on every call. Nothing is
 * stored, so an item cannot outlive its cause.
 */
@Injectable()
export class ActionItemsService {
  private readonly sources: readonly ActionSource[];

  constructor(
    @Inject(TransactionsService) private readonly transactions: TransactionsService,
    @Inject(EmailIntakeService) intake: EmailIntakeService,
    @Inject(OverviewService) private readonly overview: OverviewService,
  ) {
    this.sources = buildSources({ transactions, intake, overview });
  }

  /** Every row the caller may resolve (sources they lack the permission for are not even read). */
  private async context(ctx: ScopedContext): Promise<ActionContext> {
    const timing = await this.overview.timing(ctx);
    const months = new Map<string, Promise<OverviewRaw[]>>();
    const monthRows = (period: string) => {
      const hit = months.get(period) ?? this.overview.rows(ctx, period);
      months.set(period, hit);
      return hit;
    };
    return { ...ctx, today: sarajevoToday(), assignedTo: ctx.role === 'ACCOUNTANT' ? ctx.user.id : undefined, ...timing, monthRows };
  }

  private async collect(actx: ActionContext, only?: ActionGroup): Promise<ActionItemRow[]> {
    const allowed = this.sources.filter((s) => can(actx.role, s.permission) && (!only || s.groups.includes(only)));
    const rows = (await Promise.all(allowed.map((s) => s.rows(actx)))).flat();
    return only ? rows.filter((r) => r.group === only) : rows;
  }

  /** The working month's progress line (business 28.13.6, R-28.28): active entrepreneurs by bucket, from the overview's own rows. */
  private async progress(actx: ActionContext, readyOnly: number): Promise<ActionItemsSummary['month']> {
    if (!can(actx.role, 'overview:read')) return null;
    const period = previousMonth(new Date(`${actx.today}T12:00:00Z`));
    const active = (await actx.monthRows(period)).filter((r) => r.sp_status === 'ACTIVE');
    const buckets = Object.fromEntries(MONTH_BUCKETS.map((b) => [b, 0])) as Record<MonthBucket, number>;
    for (const r of active) buckets[r.bucket] += 1;
    const payments = active.filter((r) => r.bucket === 'waiting_sp' && r.steps.pay.state === 'waiting').length;
    return { period, total: active.length, buckets, ready_only: readyOnly, waiting_payments: payments };
  }

  async summary(ctx: ScopedContext): Promise<ActionItemsSummary> {
    const actx = await this.context(ctx);
    const rows = await this.collect(actx);
    // The ready-only entrepreneurs are one notice line, so one task in the badges (R-28.26).
    const folded = readyOnlySps(rows);
    const groups = ACTION_GROUPS.flatMap((group) => {
      const own = rows.filter((r) => r.group === group);
      if (own.length === 0) return [];
      const severity = own.reduce<ActionSeverity>((a, r) => (SEVERITY_RANK[r.severity] > SEVERITY_RANK[a] ? r.severity : a), 'info');
      // A badge equals the rows behind it (business 28.6): tasks, except in "Stavke" where a line is the row the member sees.
      const fold = group === 'send' && folded.size > 1 ? folded.size - 1 : 0;
      const count = (LINE_GROUPS as readonly string[]).includes(group) ? own.reduce((n, r) => n + r.count, 0) : own.length - fold;
      // `open_lines` (Priprema) is the same work as the lines of "Stavke": it stays in its tab and in the tracker, not in the sum.
      const alsoListed = own.filter((r) => ALSO_LISTED_CODES.has(r.code)).length;
      return [{ group, count, severity, also_listed: alsoListed }];
    });
    const waiting = can(ctx.role, 'review:read') ? (await this.transactions.firmSummary(ctx)).waiting_sp : 0;
    return { groups, total: groups.reduce((n, g) => n + g.count - g.also_listed, 0), waiting_others: waiting, month: await this.progress(actx, folded.size) };
  }

  /** Earliest deadline first (late ones therefore first), then the larger sum at stake, then the entrepreneur; rows without a deadline last (R-28.7, R-28.24). */
  async list(ctx: ScopedContext, input: ActionItemsListInput): Promise<{ items: ActionItemRow[] }> {
    const rows = await this.collect(await this.context(ctx), input.group);
    const sum = (r: ActionItemRow) => Number(r.amount ?? 0);
    rows.sort((a, b) => (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31') || sum(b) - sum(a)
      || (a.sp_name ?? '').localeCompare(b.sp_name ?? '', 'bs') || (a.at ?? '9999').localeCompare(b.at ?? '9999') || a.id.localeCompare(b.id));
    return { items: rows };
  }
}
