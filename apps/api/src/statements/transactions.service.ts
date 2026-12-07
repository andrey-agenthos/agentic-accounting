import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, can, type Decision, type ListInput, type ListOutput, type Suggestion, type TransactionDetail, type TransactionRow,
} from '@sp/contracts';
import { ruleKeyOf, type LineClass } from '@sp/domain';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { EVENT_HUB, INVOICE_READ, MATCHING_ENGINE, type EventHub, type InvoiceReadPort, type MatchingEngine } from './ports';
import { StatementsRepository, toTransactionDetail, type LineRow } from './statements.repository';

const IN_CLASSES: readonly LineClass[] = ['CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE', 'OWN_TRANSFER_IN', 'IGNORE'];
const OUT_CLASSES: readonly LineClass[] = ['EXPENSE', 'BANK_FEE', 'OWN_TRANSFER_OUT', 'IGNORE'];
const DECIDED = ['AUTO', 'CONFIRMED', 'MANUAL', 'IGNORED'];

@Injectable()
export class TransactionsService {
  constructor(
    @Inject(StatementsRepository) private readonly repo: StatementsRepository,
    @Inject(MATCHING_ENGINE) private readonly engine: MatchingEngine,
    @Inject(INVOICE_READ) private readonly invoices: InvoiceReadPort,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
  ) {}

  list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<TransactionRow>> {
    return this.repo.listTransactions(ctx.tx, spId, input);
  }

  /** The review queue: every line waiting for a human, with the same list machinery. */
  review(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<TransactionRow>> {
    return this.repo.listTransactions(ctx.tx, spId, input, { reviewOnly: true });
  }

  /** Evidence and ranked suggestions are accountant data (business 12.5.1). */
  async get(ctx: ScopedContext, spId: string, id: string): Promise<TransactionDetail> {
    const raw = await this.repo.findTransactionRaw(ctx.tx, spId, id);
    if (!raw) throw new AppError('NOT_FOUND');
    return toTransactionDetail(raw, can(ctx.role, 'review:read'));
  }

  async decide(ctx: ScopedContext, spId: string, id: string, d: Decision): Promise<TransactionDetail> {
    const line = await this.repo.findLine(ctx.tx, spId, id);
    if (!line) throw new AppError('NOT_FOUND');
    if (line.version !== d.expected_version) throw new AppError('VERSION_CONFLICT', { current: await this.get(ctx, spId, id) });
    const before = await this.get(ctx, spId, id);
    const actorType = ctx.actor.type === 'sp_user' ? 'sp_user' : 'member';
    const decidedBy = `${actorType}:${ctx.actor.id}`;
    const now = new Date();
    let remember: { class: LineClass; customerId: string | null } | undefined;

    if (d.action === 'UNDO') {
      if (!DECIDED.includes(line.resolution)) throw new AppError('INVALID_STATE');
      if (line.appliedRuleId) await this.repo.reverseRule(ctx.tx, line.appliedRuleId);
      await this.repo.reverseRulesFromLine(ctx.tx, id);
      await this.repo.updateLine(ctx.tx, id, {
        resolution: 'PENDING', class: null, confidenceBand: null, score: null, evidence: [], suggestions: [],
        matchedCustomerId: null, matchedInvoiceId: null, appliedRuleId: null, decidedBy: null, decidedAt: null,
      });
      await this.engine.match({ tx: ctx.tx, firmId: ctx.firmId, spId }, { lineIds: [id] });
    } else if (d.action === 'IGNORE') {
      this.assertOpen(line);
      await this.repo.updateLine(ctx.tx, id, { ...this.decided('IGNORED', 'IGNORE', null, null, decidedBy, now) });
      remember = d.remember ? { class: 'IGNORE', customerId: null } : undefined;
    } else if (d.action === 'ACCEPT') {
      this.assertOpen(line);
      const top = (line.suggestions as Suggestion[])[0];
      if (!top) throw new AppError('INVALID_STATE');
      await this.repo.updateLine(ctx.tx, id, { ...this.decided('CONFIRMED', top.class, top.customer_id, top.invoice_id, decidedBy, now, line) });
      remember = d.remember ? { class: top.class, customerId: top.customer_id } : undefined;
    } else {
      this.assertOpen(line);
      const allowed = line.direction === 'IN' ? IN_CLASSES : OUT_CLASSES;
      if (!allowed.includes(d.class)) throw new AppError('VALIDATION_FAILED', undefined, { class: 'errors.VALIDATION_FAILED' });
      let customerId = d.customer_id ?? null;
      let invoiceId: string | null = null;
      if (d.invoice_id) {
        const inv = (await this.invoices.openInvoices(ctx.tx, spId)).find((i) => i.id === d.invoice_id);
        if (!inv) throw new AppError('VALIDATION_FAILED', undefined, { invoice_id: 'errors.NOT_FOUND' });
        invoiceId = inv.id;
        customerId = inv.customerId;
      }
      if (customerId && !(await this.repo.customerExists(ctx.tx, spId, customerId))) throw new AppError('VALIDATION_FAILED', undefined, { customer_id: 'errors.NOT_FOUND' });
      if (d.class === 'CUSTOMER_PAYMENT' && !customerId) throw new AppError('VALIDATION_FAILED', undefined, { customer_id: 'common.required' });
      await this.repo.updateLine(ctx.tx, id, { ...this.decided('MANUAL', d.class, customerId, invoiceId, decidedBy, now, line) });
      remember = d.remember ? { class: d.class, customerId } : undefined;
    }

    if (remember) await this.learn(ctx, spId, line, remember, actorType);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: `transaction.${d.action.toLowerCase()}`, entity: 'statement_line', entityId: id, spId, before: this.audit(before), after: this.audit(after) });
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'transaction.decided', entity: 'statement_line', id, status: after.resolution }));
    return after;
  }

  /** "Ponovo upari": the engine over the SP's pending and review lines. Idempotent. */
  async run(ctx: ScopedContext, spId: string): Promise<{ processed: number; auto: number; review: number }> {
    const s = await this.engine.match({ tx: ctx.tx, firmId: ctx.firmId, spId }, { spPending: true });
    await recordAudit(ctx.tx, ctx, { action: 'matching.run', entity: 'sp', entityId: spId, spId, after: s });
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'matching.run', entity: 'sp', id: spId, status: 'DONE' }));
    return { processed: s.processed, auto: s.auto, review: s.review + s.noSuggestion };
  }

  private assertOpen(line: LineRow): void {
    if (line.resolution !== 'REVIEW' && line.resolution !== 'REVIEW_NO_SUGGESTION' && line.resolution !== 'PENDING') throw new AppError('INVALID_STATE');
  }

  private decided(resolution: string, cls: LineClass, customerId: string | null, invoiceId: string | null, decidedBy: string, now: Date, line?: LineRow): Partial<LineRow> {
    return {
      resolution, class: cls, matchedCustomerId: customerId, matchedInvoiceId: invoiceId, decidedBy, decidedAt: now,
      confidenceBand: resolution === 'IGNORED' ? 'CERTAIN' : (line?.confidenceBand ?? 'CERTAIN'), score: resolution === 'CONFIRMED' || resolution === 'IGNORED' || resolution === 'MANUAL' ? 100 : null,
      appliedRuleId: null,
    };
  }

  /** "Zapamti za slične" (business 12.4.3): an SP-scope rule from the best key. A rule taught by an SP user only suggests. */
  private async learn(ctx: ScopedContext, spId: string, line: LineRow, outcome: { class: LineClass; customerId: string | null }, actorType: 'member' | 'sp_user'): Promise<void> {
    const key = ruleKeyOf({ counterpartyAccount: line.counterpartyAccount, counterpartyName: line.counterpartyName, description: line.description });
    if (!key) return;
    await this.repo.upsertRule(ctx.tx, { firmId: ctx.firmId, spId, actorType, actorId: ctx.actor.id, lineId: line.id }, {
      direction: line.direction as 'IN' | 'OUT', keyType: key.keyType, key: key.key, outcomeClass: outcome.class, customerId: outcome.customerId,
      status: actorType === 'member' ? 'TRUSTED' : 'SUGGEST',
    });
  }

  private audit(t: TransactionDetail) {
    return { resolution: t.resolution, class: t.class, customer: t.matched_customer_id, invoice: t.matched_invoice_id };
  }
}
