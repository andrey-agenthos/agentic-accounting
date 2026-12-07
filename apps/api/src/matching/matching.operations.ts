import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  matchingRun, reviewAcceptAll, reviewAskSp, reviewDecide, reviewList, reviewMine, reviewSummary, rulesConfirm, rulesDelete, rulesList, rulesUpdate,
} from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { ReviewService } from './review.service';
import { RulesService } from './rules.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class MatchingOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(ReviewService) private readonly review: ReviewService,
    @Inject(RulesService) private readonly rules: RulesService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    r.scoped(reviewList, (ctx, { params, body }) => this.review.review(ctx, params.spId, body));
    r.scoped(reviewMine, (ctx, { params, body }) => this.review.mine(ctx, params.spId, body));
    r.scoped(reviewSummary, (ctx, { params }) => this.review.summary(ctx, params.spId));
    r.scoped(reviewDecide, (ctx, { params, body }) => this.review.decide(ctx, params.spId, params.id, body));
    r.scoped(reviewAcceptAll, (ctx, { params, body }) => this.review.acceptAll(ctx, params.spId, body.ids));
    r.scoped(reviewAskSp, (ctx, { params, body }) => this.review.askSp(ctx, params.spId, body.ids, body.ask));
    r.scoped(matchingRun, (ctx, { params }) => this.review.run(ctx, params.spId));
    r.scoped(rulesList, (ctx, { params, body }) => this.rules.list(ctx, params.spId, body));
    r.scoped(rulesUpdate, (ctx, { params, body }) => this.rules.update(ctx, params.spId, params.id, body));
    r.scoped(rulesConfirm, (ctx, { params }) => this.rules.confirm(ctx, params.spId, params.id));
    r.scoped(rulesDelete, async (ctx, { params }) => {
      await this.rules.delete(ctx, params.spId, params.id);
      return { ok: true as const };
    });
  }
}
