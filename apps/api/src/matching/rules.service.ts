import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { AppError, type ListInput, type ListOutput, type RuleRow, type RuleUpdateSchema } from '@sp/contracts';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { EVENT_HUB, MATCHING_ENGINE, type EventHub, type MatchingEngine } from '../statements/ports';
import { MatchingRepository } from './matching.repository';
import { TaxFollowUp } from './tax-follow-up';

/** The "Pravila" screen (business 12.4.7). Rules are SP-scoped; editing one never changes a past decision. */
@Injectable()
export class RulesService {
  constructor(
    @Inject(MatchingRepository) private readonly repo: MatchingRepository,
    @Inject(MATCHING_ENGINE) private readonly engine: MatchingEngine,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
    @Inject(TaxFollowUp) private readonly followUp: TaxFollowUp,
  ) {}

  list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<RuleRow>> {
    return this.repo.listRules(ctx.tx, spId, input);
  }

  private async get(ctx: ScopedContext, spId: string, id: string): Promise<RuleRow> {
    const row = await this.repo.ruleRow(ctx.tx, spId, id);
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  async update(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof RuleUpdateSchema>): Promise<RuleRow> {
    const before = await this.get(ctx, spId, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    if (input.customer_id && !(await this.repo.customerExists(ctx.tx, spId, input.customer_id))) throw new AppError('VALIDATION_FAILED', undefined, { customer_id: 'errors.NOT_FOUND' });
    const values: Parameters<MatchingRepository['updateRule']>[4] = {};
    if (input.status) values.status = input.status;
    if (input.outcome_class) values.outcomeClass = input.outcome_class;
    if (input.outcome_class && input.outcome_class !== 'EXPENSE') Object.assign(values, { categoryId: null, systemCategory: null });
    if (input.customer_id !== undefined) values.customerId = input.customer_id;
    // Changing what a rule decides is an accountant's decision: it stops being "taught by the entrepreneur".
    if (input.outcome_class || input.customer_id !== undefined || input.status === 'TRUSTED') Object.assign(values, { confirmedBy: ctx.actor.id, confirmedAt: new Date() });
    if (!(await this.repo.updateRule(ctx.tx, id, input.expected_version, ctx.actor.id, values))) throw new AppError('VERSION_CONFLICT');
    // Pending lines the rule now covers are matched again.
    await this.rematch(ctx, spId);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'rule.updated', entity: 'match_rule', entityId: id, spId, before, after });
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'rule.updated', entity: 'match_rule', id }));
    return after;
  }

  /** An accountant confirms what an SP user taught: TRUSTED, and from now a member decision (Q-T-02). */
  async confirm(ctx: ScopedContext, spId: string, id: string): Promise<RuleRow> {
    const before = await this.get(ctx, spId, id);
    if (before.status === 'DISABLED') throw new AppError('INVALID_STATE');
    if (!(await this.repo.updateRule(ctx.tx, id, before.version, ctx.actor.id, { status: 'TRUSTED', confirmedBy: ctx.actor.id, confirmedAt: new Date() }))) throw new AppError('VERSION_CONFLICT');
    await this.rematch(ctx, spId);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'rule.confirmed', entity: 'match_rule', entityId: id, spId, before, after });
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'rule.updated', entity: 'match_rule', id }));
    return after;
  }

  private async rematch(ctx: ScopedContext, spId: string): Promise<void> {
    const scope = { tx: ctx.tx, firmId: ctx.firmId, spId };
    const s = await this.engine.match(scope, { spPending: true });
    await this.followUp.incomeChanged(scope, s.incomeYears);
  }

  async delete(ctx: ScopedContext, spId: string, id: string): Promise<void> {
    const before = await this.get(ctx, spId, id);
    await this.repo.deleteRule(ctx.tx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'rule.deleted', entity: 'match_rule', entityId: id, spId, before });
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'rule.deleted', entity: 'match_rule', id }));
  }
}
