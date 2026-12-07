import { Module, forwardRef } from '@nestjs/common';
import { MATCHING_ENGINE, STATEMENT_HOOKS } from '../statements/ports';
import { IncomeBookModule } from '../income-book/income-book.module';
import { StatementsModule } from '../statements/statements.module';
import { DisabledAiAssist, FakeAiAssist } from './adapters/ai-assist';
import { EffectsService } from './effects.service';
import { InHouseMatchingEngine } from './engine';
import { MatchingOperations } from './matching.operations';
import { MatchingRepository } from './matching.repository';
import { AI_ASSIST } from './ports';
import { ReviewService } from './review.service';
import { RulesService } from './rules.service';
import { MatchingStatementHooks } from './statement-hooks';

/**
 * Matching (business 12): the engine behind the `MATCHING_ENGINE` port, its effects on invoices, the review queue's
 * answers, learned rules and the AI layer. Bound here: the in-house engine, the AI port (a test double under test, a
 * disabled adapter otherwise until the Anthropic adapter exists), and the hooks the statements slice calls on booking
 * and deleting. A VorxOS-hosted engine would replace `InHouseMatchingEngine` by binding another class to the token.
 */
@Module({
  imports: [forwardRef(() => StatementsModule), IncomeBookModule],
  exports: [MATCHING_ENGINE, STATEMENT_HOOKS],
  providers: [
    MatchingRepository, EffectsService, ReviewService, RulesService, MatchingOperations, InHouseMatchingEngine,
    { provide: MATCHING_ENGINE, useExisting: InHouseMatchingEngine },
    MatchingStatementHooks,
    { provide: STATEMENT_HOOKS, useExisting: MatchingStatementHooks },
    { provide: AI_ASSIST, useClass: process.env['NODE_ENV'] === 'test' ? FakeAiAssist : DisabledAiAssist },
    // The concrete fake is also provided by class so tests can program it.
    ...(process.env['NODE_ENV'] === 'test' ? [{ provide: FakeAiAssist, useExisting: AI_ASSIST }] : []),
  ],
})
export class MatchingModule {}
