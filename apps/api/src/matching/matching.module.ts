import { Module, forwardRef } from '@nestjs/common';
import { MATCHING_ENGINE, STATEMENT_HOOKS } from '../statements/ports';
import { ExpensesModule } from '../expenses/expenses.module';
import { IncomeBookModule } from '../income-book/income-book.module';
import { ObligationsModule } from '../obligations/obligations.module';
import { TaxesModule } from '../taxes/taxes.module';
import { StatementsModule } from '../statements/statements.module';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import { DisabledAiAssist, FakeAiAssist } from './adapters/ai-assist';
import { createAnthropicAiAssist } from './adapters/anthropic-ai-assist';
import { EffectsService } from './effects.service';
import { InHouseMatchingEngine } from './engine';
import { MatchingOperations } from './matching.operations';
import { MatchingRepository } from './matching.repository';
import { AI_ASSIST } from './ports';
import { ReviewService } from './review.service';
import { RulesService } from './rules.service';
import { MatchingStatementHooks } from './statement-hooks';
import { TaxFollowUp } from './tax-follow-up';

/**
 * Matching (business 12): the engine behind the `MATCHING_ENGINE` port, its effects on invoices, the review queue's
 * answers, learned rules and the AI layer. Bound here: the in-house engine, the AI port (a test double under test, a
 * disabled adapter otherwise until the Anthropic adapter exists), and the hooks the statements slice calls on booking
 * and deleting. A VorxOS-hosted engine would replace `InHouseMatchingEngine` by binding another class to the token.
 */
@Module({
  imports: [forwardRef(() => StatementsModule), IncomeBookModule, TaxesModule, ObligationsModule, ExpensesModule],
  exports: [MATCHING_ENGINE, STATEMENT_HOOKS, ReviewService],
  providers: [
    MatchingRepository, EffectsService, ReviewService, RulesService, TaxFollowUp, MatchingOperations, InHouseMatchingEngine,
    { provide: MATCHING_ENGINE, useExisting: InHouseMatchingEngine },
    MatchingStatementHooks,
    { provide: STATEMENT_HOOKS, useExisting: MatchingStatementHooks },
    FakeAiAssist, DisabledAiAssist,
    {
      provide: AI_ASSIST,
      inject: [ENV, FakeAiAssist, DisabledAiAssist],
      useFactory: (env: Env, fake: FakeAiAssist, off: DisabledAiAssist) =>
        env.NODE_ENV === 'test' ? fake : env.AI_DRIVER === 'anthropic' ? createAnthropicAiAssist(env) : off,
    },
  ],
})
export class MatchingModule {}
