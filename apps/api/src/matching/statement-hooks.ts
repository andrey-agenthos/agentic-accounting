import { Inject, Injectable } from '@nestjs/common';
import type { Tx } from '@sp/db';
import { ExpensesService } from '../expenses/service/expenses.service';
import { MATCHING_ENGINE, type MatchingEngine, type StatementHooks } from '../statements/ports';
import { EffectsService } from './effects.service';
import { MatchingRepository } from './matching.repository';
import { TaxFollowUp } from './tax-follow-up';

type HookContext = { tx: Tx; firmId: string; spId: string; actorId: string | null };

/** Booking writes the effects of every decided line; deleting reverses them (business 12.1.6, 12.1.8). */
@Injectable()
export class MatchingStatementHooks implements StatementHooks {
  constructor(
    @Inject(MatchingRepository) private readonly repo: MatchingRepository,
    @Inject(EffectsService) private readonly effects: EffectsService,
    @Inject(MATCHING_ENGINE) private readonly engine: MatchingEngine,
    @Inject(ExpensesService) private readonly expenses: ExpensesService,
    @Inject(TaxFollowUp) private readonly followUp: TaxFollowUp,
  ) {}

  beforeMatching(ctx: HookContext, statementId: string): Promise<void> {
    return this.followUp.beforeMatching(ctx, statementId);
  }

  /**
   * Safe to repeat: only decided lines without their effects are applied. `recheckDuplicates` is for statements booked
   * before outflows made expenses: a manual expense typed since then turns the line into a question instead of a second one.
   */
  async onBooked(ctx: HookContext, statementId: string, opts: { recheckDuplicates?: boolean } = {}): Promise<{ applied: number; questions: number }> {
    const stale: string[] = [];
    const decided = await this.repo.decidedWithoutEffects(ctx.tx, statementId);
    for (const line of decided) {
      if (!(await this.effects.apply(ctx.tx, ctx, line.id, opts))) stale.push(line.id);
    }
    // An invoice that was paid or cancelled since the line was decided: back to the queue, matched again.
    for (const id of stale) await this.repo.updateLine(ctx.tx, id, {
      resolution: 'PENDING', class: null, confidenceBand: null, score: null, evidence: [], suggestions: [], allocations: [], reviewType: null,
      matchedCustomerId: null, matchedInvoiceId: null, categoryId: null, systemCategory: null, appliedRuleId: null, decidedBy: null, decidedAt: null,
    });
    if (stale.length > 0) await this.engine.match(ctx, { lineIds: stale });
    // Once per statement, after all its income is in the book (business 15.2).
    await this.followUp.incomeChanged(ctx, await this.repo.incomeYears(ctx.tx, statementId));
    return { applied: decided.length - stale.length, questions: stale.length };
  }

  async onDeleting(ctx: HookContext, statementId: string): Promise<void> {
    const years = await this.repo.incomeYears(ctx.tx, statementId);
    for (const id of await this.repo.lineIdsOfStatement(ctx.tx, statementId)) await this.effects.reverse(ctx.tx, ctx, id);
    // What the user typed and linked to a line by hand stays, without the line.
    await this.expenses.releaseFromStatement({ tx: ctx.tx, firmId: ctx.firmId, actor: { type: 'system', id: ctx.actorId }, requestId: 'line-effects' }, ctx.spId, statementId);
    await this.followUp.incomeChanged(ctx, years, statementId);
  }
}
