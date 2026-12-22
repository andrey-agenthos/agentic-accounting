import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Tx } from '@sp/db';
import { MATCHING_ENGINE, type MatchingEngine } from '../statements/ports';
import { TaxesService } from '../taxes/service/taxes.service';
import { MatchingRepository } from './matching.repository';

type Ctx = { tx: Tx; firmId: string; spId: string };

/**
 * Keeps contributions and income tax in step with the bank (business 12.1.7, 15.2). Before lines are matched, the
 * obligations they may pay are made sure to exist; after collected income changed, that year is recalculated once; and
 * whenever obligations were created or recalculated, whoever asked, the open outflows they may explain are matched again.
 */
@Injectable()
export class TaxFollowUp implements OnModuleInit {
  constructor(
    @Inject(TaxesService) private readonly taxes: TaxesService,
    @Inject(MatchingRepository) private readonly repo: MatchingRepository,
    @Inject(MATCHING_ENGINE) private readonly engine: MatchingEngine,
  ) {}

  /** The button, the monthly run and a corrected SP recalculate on their own; the bank lines follow. */
  onModuleInit(): void {
    this.taxes.onRecalculated((ctx, spId) => this.rematch({ tx: ctx.tx, firmId: ctx.firmId, spId }));
  }

  /** Before the lines of a statement (or, without one, all open lines of the SP) are matched. */
  async beforeMatching(ctx: Ctx, statementId?: string): Promise<void> {
    const changed = await this.taxes.ensureYears(this.context(ctx), ctx.spId, await this.repo.taxYearsTouched(ctx.tx, ctx.spId, statementId));
    // The statement's own lines are matched right after this; payments that came in earlier are looked at here.
    if (changed && statementId) await this.rematch(ctx, statementId);
  }

  /** Collected income of these years changed. `exceptStatementId`: its lines are about to be deleted. */
  async incomeChanged(ctx: Ctx, years: readonly number[], exceptStatementId?: string): Promise<void> {
    if (years.length === 0) return;
    if (await this.taxes.ensureYears(this.context(ctx), ctx.spId, years)) await this.rematch(ctx, exceptStatementId);
  }

  private async rematch(ctx: Ctx, exceptStatementId?: string): Promise<void> {
    await this.engine.match(ctx, { obligations: true, exceptStatementId });
  }

  private context(ctx: Ctx) {
    return { tx: ctx.tx, firmId: ctx.firmId, actor: { type: 'system' as const, id: null }, requestId: 'tax-follow-up' };
  }
}
