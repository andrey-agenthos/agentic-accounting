import { Inject, Injectable } from '@nestjs/common';
import {
  ACTION_GROUPS, LINE_GROUPS, can, type ActionGroup, type ActionItemRow, type ActionItemsListInput, type ActionItemsSummary, type ActionSeverity,
} from '@sp/contracts';
import { sarajevoToday } from '../config/today';
import { EmailIntakeService } from '../email-intake/email-intake.service';
import type { ScopedContext } from '../platform/operations';
import { TransactionsService } from '../statements/transactions.service';
import { OverviewService } from '../obligations/overview.service';
import { buildSources, type ActionContext, type ActionSource } from './sources';

/** Month tasks that summarise rows another tab already lists (business 28.11): not counted twice in the total. */
const ALSO_LISTED_CODES: ReadonlySet<string> = new Set(['open_lines']);

const SEVERITY_RANK: Record<ActionSeverity, number> = { danger: 3, warning: 2, info: 1 };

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
  private async collect(ctx: ScopedContext, only?: ActionGroup): Promise<ActionItemRow[]> {
    const timing = await this.overview.timing(ctx);
    const actx: ActionContext = { ...ctx, today: sarajevoToday(), assignedTo: ctx.role === 'ACCOUNTANT' ? ctx.user.id : undefined, ...timing };
    const allowed = this.sources.filter((s) => can(ctx.role, s.permission) && (!only || s.groups.includes(only)));
    const rows = (await Promise.all(allowed.map((s) => s.rows(actx)))).flat();
    return only ? rows.filter((r) => r.group === only) : rows;
  }

  async summary(ctx: ScopedContext): Promise<ActionItemsSummary> {
    const rows = await this.collect(ctx);
    const groups = ACTION_GROUPS.flatMap((group) => {
      const own = rows.filter((r) => r.group === group);
      if (own.length === 0) return [];
      const severity = own.reduce<ActionSeverity>((a, r) => (SEVERITY_RANK[r.severity] > SEVERITY_RANK[a] ? r.severity : a), 'info');
      // A badge equals the rows behind it (business 28.6): tasks, except in "Stavke" where a line is the row the member sees.
      const count = (LINE_GROUPS as readonly string[]).includes(group) ? own.reduce((n, r) => n + r.count, 0) : own.length;
      // `open_lines` (Priprema) is the same work as the lines of "Stavke": it stays in its tab and in the tracker, not in the sum.
      const alsoListed = own.filter((r) => ALSO_LISTED_CODES.has(r.code)).length;
      return [{ group, count, severity, also_listed: alsoListed }];
    });
    const waiting = can(ctx.role, 'review:read') ? (await this.transactions.firmSummary(ctx)).waiting_sp : 0;
    return { groups, total: groups.reduce((n, g) => n + g.count - g.also_listed, 0), waiting_others: waiting };
  }

  /** Earliest deadline first, late ones therefore first, rows without a deadline last (business R-28.7). */
  async list(ctx: ScopedContext, input: ActionItemsListInput): Promise<{ items: ActionItemRow[] }> {
    const rows = await this.collect(ctx, input.group);
    rows.sort((a, b) => (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31') || (a.at ?? '9999').localeCompare(b.at ?? '9999') || a.id.localeCompare(b.id));
    return { items: rows };
  }
}
