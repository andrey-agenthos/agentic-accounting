import { Inject, Injectable } from '@nestjs/common';
import {
  ACTION_GROUPS, can, type ActionGroup, type ActionItemRow, type ActionItemsListInput, type ActionItemsSummary, type ActionSeverity,
} from '@sp/contracts';
import { sarajevoToday } from '../config/today';
import { EmailIntakeService } from '../email-intake/email-intake.service';
import type { ScopedContext } from '../platform/operations';
import { TransactionsService } from '../statements/transactions.service';
import { OverviewService } from '../obligations/overview.service';
import { buildSources, type ActionContext, type ActionSource } from './sources';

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
    @Inject(OverviewService) overview: OverviewService,
  ) {
    this.sources = buildSources({ transactions, intake, overview });
  }

  /** Every row the caller may resolve (sources they lack the permission for are not even read). */
  private async collect(ctx: ScopedContext, only?: ActionGroup): Promise<ActionItemRow[]> {
    const actx: ActionContext = { ...ctx, today: sarajevoToday(), assignedTo: ctx.role === 'ACCOUNTANT' ? ctx.user.id : undefined };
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
      return [{ group, count: own.reduce((n, r) => n + r.count, 0), severity }];
    });
    const waiting = can(ctx.role, 'review:read') ? (await this.transactions.firmSummary(ctx)).waiting_sp : 0;
    return { groups, total: groups.reduce((n, g) => n + g.count, 0), waiting_others: waiting };
  }

  /** Most severe first, then oldest first, so the top of "Sve" is what hurts most. */
  async list(ctx: ScopedContext, input: ActionItemsListInput): Promise<{ items: ActionItemRow[] }> {
    const rows = await this.collect(ctx, input.group);
    rows.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || (a.at ?? '9999').localeCompare(b.at ?? '9999') || a.id.localeCompare(b.id));
    return { items: rows };
  }
}
