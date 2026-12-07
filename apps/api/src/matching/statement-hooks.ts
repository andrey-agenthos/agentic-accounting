import { Inject, Injectable } from '@nestjs/common';
import type { Tx } from '@sp/db';
import { MATCHING_ENGINE, type MatchingEngine, type StatementHooks } from '../statements/ports';
import { EffectsService } from './effects.service';
import { MatchingRepository } from './matching.repository';

/** Booking writes the effects of every decided line; deleting reverses them (business 12.1.6, 12.1.8). */
@Injectable()
export class MatchingStatementHooks implements StatementHooks {
  constructor(
    @Inject(MatchingRepository) private readonly repo: MatchingRepository,
    @Inject(EffectsService) private readonly effects: EffectsService,
    @Inject(MATCHING_ENGINE) private readonly engine: MatchingEngine,
  ) {}

  async onBooked(ctx: { tx: Tx; firmId: string; spId: string; actorId: string | null }, statementId: string): Promise<void> {
    const stale: string[] = [];
    for (const line of await this.repo.decidedWithoutEffects(ctx.tx, statementId)) {
      if (!(await this.effects.apply(ctx.tx, ctx, line.id))) stale.push(line.id);
    }
    // An invoice that was paid or cancelled since the line was decided: back to the queue, matched again.
    for (const id of stale) await this.repo.updateLine(ctx.tx, id, {
      resolution: 'PENDING', class: null, confidenceBand: null, score: null, evidence: [], suggestions: [], allocations: [], reviewType: null,
      matchedCustomerId: null, matchedInvoiceId: null, appliedRuleId: null, decidedBy: null, decidedAt: null,
    });
    if (stale.length > 0) await this.engine.match(ctx, { lineIds: stale });
  }

  async onDeleting(ctx: { tx: Tx; firmId: string; spId: string; actorId: string | null }, statementId: string): Promise<void> {
    for (const id of await this.repo.lineIdsOfStatement(ctx.tx, statementId)) await this.effects.reverse(ctx.tx, ctx, id);
  }
}
