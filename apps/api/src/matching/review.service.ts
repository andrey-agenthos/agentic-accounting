import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, can, OBLIGATION_LINE_CLASSES, type Decision, type ObligationAllocation, type ListInput, type ListOutput, type ReviewSummary, type Suggestion, type TransactionDetail, type TransactionRow,
} from '@sp/contracts';
import { compareMoney, convertAtPeg, findManualTwin, fullPaymentOf, ruleKeysOf, subMoney, type LineClass } from '@sp/domain';
import { ExpensesService, type CategoryColumns } from '../expenses/service/expenses.service';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { EVENT_HUB, MATCHING_ENGINE, type EventHub, type MatchingEngine } from '../statements/ports';
import { StatementsRepository, toTransactionDetail, type LineRow } from '../statements/statements.repository';
import { EffectsService } from './effects.service';
import { MatchingRepository, twinLine } from './matching.repository';
import { TaxFollowUp } from './tax-follow-up';

const IN_CLASSES: readonly LineClass[] = ['CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE', 'OWN_TRANSFER_IN', 'IGNORE'];
const OUT_CLASSES: readonly LineClass[] = ['EXPENSE', 'BANK_FEE', 'OWN_TRANSFER_OUT', 'REFUND_OUT', 'IGNORE'];
const DECIDED = ['AUTO', 'CONFIRMED', 'MANUAL', 'IGNORED'];
const OPEN = ['REVIEW', 'REVIEW_NO_SUGGESTION', 'PENDING'];
/** Outflows a picked category may decide: the open ones, and an ignored one that turns out to be an expense. */
const CATEGORISABLE = [...OPEN, 'IGNORED'];
const TOLERANCE = '0.01';
/** Decisions that change collected income, so contributions and income tax follow (business 15.2). */
const INCOME_CLASSES = ['CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE', 'REFUND_OUT'];

type Alloc = { invoice_id: string; amount: string; write_off?: boolean };
type Decided = {
  resolution: 'CONFIRMED' | 'MANUAL' | 'IGNORED'; class: LineClass; customerId: string | null; allocations: Alloc[]; remember: boolean;
  /** An accepted obligation payment: the months it pays, as stored on the line (business 12.3.2). */
  obligations: ObligationAllocation[];
  /** An accepted duplicate: the manual expense this outflow is (business 12.3.4). */
  expenseId?: string | null;
  /** For `EXPENSE`: the category; undefined when the answer named none ("Bez kategorije"). */
  category?: CategoryColumns | undefined;
};

/**
 * The review queue's one-click answers and everything they cause (business 12.5.2): the decision, its effects on
 * invoices, the rule it teaches, the audit entry and the live event. The same path serves an accountant and an SP user;
 * what an SP user may answer is decided here, once.
 */
@Injectable()
export class ReviewService {
  constructor(
    @Inject(MatchingRepository) private readonly repo: MatchingRepository,
    @Inject(StatementsRepository) private readonly statements: StatementsRepository,
    @Inject(EffectsService) private readonly effects: EffectsService,
    @Inject(MATCHING_ENGINE) private readonly engine: MatchingEngine,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
    @Inject(TaxFollowUp) private readonly followUp: TaxFollowUp,
    @Inject(ExpensesService) private readonly expenses: ExpensesService,
  ) {}

  /* ---------------- reading ---------------- */

  /** The accountant's queue: every line waiting for a human. */
  review(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<TransactionRow>> {
    return this.statements.listTransactions(ctx.tx, spId, input, { reviewOnly: true });
  }

  /** The SP user's questions: only what was forwarded to them (Q-T-01). */
  mine(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<TransactionRow>> {
    return this.statements.listTransactions(ctx.tx, spId, input, { askedOnly: true });
  }

  async summary(ctx: ScopedContext, spId: string): Promise<ReviewSummary> {
    const s = await this.repo.reviewSummary(ctx.tx, spId, !can(ctx.role, 'review:read'));
    return { total: s.total, acceptable: s.acceptable, asked_sp: s.asked, by_type: s.byType };
  }

  private async detail(ctx: ScopedContext, spId: string, id: string): Promise<TransactionDetail> {
    const raw = await this.statements.findTransactionRaw(ctx.tx, spId, id);
    if (!raw) throw new AppError('NOT_FOUND');
    return toTransactionDetail(raw, can(ctx.role, 'review:read') || Boolean(raw['ask_sp']));
  }

  /* ---------------- one decision ---------------- */

  async decide(ctx: ScopedContext, spId: string, id: string, d: Decision): Promise<TransactionDetail> {
    const found = await this.repo.findLine(ctx.tx, spId, id);
    if (!found) throw new AppError('NOT_FOUND');
    const { line, statementStatus } = found;
    this.assertMayAnswer(ctx, line);
    if (line.version !== d.expected_version) throw new AppError('VERSION_CONFLICT', { current: await this.detail(ctx, spId, id) });
    const before = await this.detail(ctx, spId, id);
    const year = await this.apply(ctx, spId, line, statementStatus, d);
    if (year) await this.followUp.incomeChanged({ tx: ctx.tx, firmId: ctx.firmId, spId }, [year]);
    const after = await this.detail(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: `transaction.${d.action.toLowerCase()}`, entity: 'statement_line', entityId: id, spId, before: this.audit(before), after: this.audit(after) });
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'transaction.decided', entity: 'statement_line', id, status: after.resolution }));
    return after;
  }

  /** An SP user answers only what was forwarded to them; an accountant answers anything (business 12.5.1). */
  private assertMayAnswer(ctx: ScopedContext, line: LineRow): void {
    if (can(ctx.role, 'review:decide')) return;
    if (!line.askSp) throw new AppError('FORBIDDEN');
  }

  /** Returns the year whose collected income the decision changed, if it did; the caller recalculates it once. */
  private async apply(ctx: ScopedContext, spId: string, line: LineRow, statementStatus: string, d: Decision): Promise<number | undefined> {
    const incomeYear = (cls: string | null) => (statementStatus === 'BOOKED' && INCOME_CLASSES.includes(cls ?? '') ? Number(line.postedAt.slice(0, 4)) : undefined);
    const actorType = ctx.actor.type === 'sp_user' ? 'sp_user' : 'member';
    const decidedBy = `${actorType}:${ctx.actor.id}`;
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    const now = new Date();

    if (d.action === 'CATEGORIZE') {
      if (line.direction !== 'OUT') throw new AppError('INVALID_STATE');
      if (!CATEGORISABLE.includes(line.resolution)) {
        await this.recategorize(ctx, spId, line, d, actorType);
        return undefined;
      }
      if (line.resolution === 'IGNORED') {
        // Ignored, but the user typed this expense by hand: ask whether it is the same one, never book it twice (business 12.3.4).
        if (findManualTwin(twinLine(line), await this.repo.manualExpenses(ctx.tx, spId))) return this.apply(ctx, spId, line, statementStatus, { action: 'UNDO', expected_version: d.expected_version });
        // The answer that ignored the line was wrong: what taught or applied it loses its trust, as on undo.
        if (line.appliedRuleId) await this.repo.reverseRule(ctx.tx, line.appliedRuleId);
        await this.repo.reverseRulesFromLine(ctx.tx, line.id);
      }
    }
    if (d.action === 'UNDO') {
      if (!DECIDED.includes(line.resolution)) throw new AppError('INVALID_STATE');
      await this.effects.reverse(ctx.tx, scope, line.id);
      if (line.appliedRuleId) await this.repo.reverseRule(ctx.tx, line.appliedRuleId);
      await this.repo.reverseRulesFromLine(ctx.tx, line.id);
      await this.repo.updateLine(ctx.tx, line.id, {
        resolution: 'PENDING', class: null, confidenceBand: null, score: null, evidence: [], suggestions: [], allocations: [], reviewType: null,
        matchedCustomerId: null, matchedInvoiceId: null, categoryId: null, systemCategory: null, appliedRuleId: null, decidedBy: null, decidedAt: null,
      });
      await this.engine.match({ tx: ctx.tx, firmId: ctx.firmId, spId }, { lineIds: [line.id], holdAuto: true });
      return incomeYear(line.class);
    }
    if (d.action !== 'CATEGORIZE' && !OPEN.includes(line.resolution)) throw new AppError('INVALID_STATE');

    const decided = await this.resolve(ctx, spId, line, d);
    await this.repo.updateLine(ctx.tx, line.id, {
      resolution: decided.resolution, class: decided.class, matchedCustomerId: decided.customerId, matchedInvoiceId: decided.allocations[0]?.invoice_id ?? null,
      allocations: decided.obligations.length > 0 ? decided.obligations : decided.expenseId ? [{ expense_id: decided.expenseId }] : decided.allocations,
      categoryId: decided.category?.categoryId ?? null, systemCategory: decided.category?.systemCategory ?? null, decidedBy, decidedAt: now, appliedRuleId: null, reviewType: null, askSp: false,
      confidenceBand: decided.resolution === 'CONFIRMED' ? (line.confidenceBand ?? 'CERTAIN') : 'CERTAIN', score: 100,
    });
    // A decision in a booked statement acts at once; otherwise when the statement is booked (business 12.1.8).
    if (statementStatus === 'BOOKED' && !(await this.effects.apply(ctx.tx, scope, line.id))) throw new AppError('INVALID_STATE');
    // An expense the user had already linked to the line by hand is not made anew: it gets the category here.
    if (statementStatus === 'BOOKED' && decided.category) await this.expenses.categorizeLine(ctx, spId, line.id, decided.category);
    // A rule cannot say which month a tax payment is for, so an obligation payment teaches nothing (business 12.3.2).
    if (decided.remember) await this.learn(ctx, spId, line, decided, actorType);
    return incomeYear(decided.class);
  }

  /** Another category for a line that already is an expense (business 12.4.3): the line, its expense and the rule follow. */
  private async recategorize(ctx: ScopedContext, spId: string, line: LineRow, d: Extract<Decision, { action: 'CATEGORIZE' }>, actorType: 'member' | 'sp_user'): Promise<void> {
    if (line.class !== 'EXPENSE' || !DECIDED.includes(line.resolution)) throw new AppError('INVALID_STATE');
    const category = await this.expenses.resolveCategory(ctx, spId, d.category_id);
    await this.repo.updateLine(ctx.tx, line.id, category);
    await this.expenses.categorizeLine(ctx, spId, line.id, category);
    if (d.remember ?? true) await this.learn(ctx, spId, line, { resolution: 'MANUAL', class: 'EXPENSE', customerId: null, allocations: [], obligations: [], remember: true, category }, actorType);
  }

  /** The decision as data: class, customer and allocations, validated against what is really open. */
  private async resolve(ctx: ScopedContext, spId: string, line: LineRow, d: Exclude<Decision, { action: 'UNDO' }>): Promise<Decided> {
    if (d.action === 'IGNORE') return { resolution: 'IGNORED', class: 'IGNORE', customerId: null, allocations: [], obligations: [], remember: d.remember ?? true };
    if (d.action === 'CATEGORIZE') {
      if (!d.category_id) throw new AppError('VALIDATION_FAILED', undefined, { category_id: 'common.required' });
      const category = await this.expenses.resolveCategory(ctx, spId, d.category_id);
      return { resolution: 'MANUAL', class: 'EXPENSE', customerId: null, allocations: [], obligations: [], remember: d.remember ?? true, category };
    }

    let cls: LineClass;
    let customerId: string | null;
    let allocations: Alloc[] = [];
    let resolution: 'CONFIRMED' | 'MANUAL';
    let category: CategoryColumns | undefined;
    if (d.action === 'ACCEPT') {
      const top = (line.suggestions as Suggestion[])[d.suggestion_index ?? 0];
      if (!top) throw new AppError('INVALID_STATE');
      // An obligation payment is only ever accepted as suggested: which month it pays is the engine's reading, checked again when applied.
      if ((OBLIGATION_LINE_CLASSES as readonly string[]).includes(top.class)) {
        if ((top.obligations ?? []).length === 0) throw new AppError('INVALID_STATE');
        return { resolution: 'CONFIRMED', class: top.class, customerId: null, allocations: [], obligations: top.obligations, remember: false };
      }
      // "Isti trošak": the manual expense gets this line. What it was filed under says nothing about the payee, so nothing is learned.
      if (top.expense_id) return { resolution: 'CONFIRMED', class: top.class, customerId: null, allocations: [], obligations: [], expenseId: top.expense_id, remember: false };
      cls = top.class;
      // The category the rule remembers, unless it was archived meanwhile: then the user picks another one.
      if (cls === 'EXPENSE' && top.category_id) category = await this.expenses.resolveCategory(ctx, spId, top.category_id);
      customerId = top.customer_id;
      allocations = (top.allocations ?? []).map((a) => ({ invoice_id: a.invoice_id, amount: a.amount, ...(top.write_off ? { write_off: true } : {}) }));
      resolution = 'CONFIRMED';
    } else {
      const allowed = line.direction === 'IN' ? IN_CLASSES : OUT_CLASSES;
      if (!allowed.includes(d.class)) throw new AppError('VALIDATION_FAILED', undefined, { class: 'errors.VALIDATION_FAILED' });
      cls = d.class;
      customerId = d.customer_id ?? null;
      allocations = (d.allocations ?? []).map((a) => ({ invoice_id: a.invoice_id, amount: a.amount, ...(d.write_off ? { write_off: true } : {}) }));
      if (allocations.length === 0 && d.invoice_id) allocations = [{ invoice_id: d.invoice_id, amount: '', ...(d.write_off ? { write_off: true } : {}) }];
      resolution = 'MANUAL';
    }
    if (cls !== 'CUSTOMER_PAYMENT' && cls !== 'REFUND_OUT') allocations = [];
    if (cls === 'REFUND_OUT') {
      // The allocation names the credit note (in `invoice_id`) the money went back for; it must have a refund still due (business 17.2.5a).
      if (allocations.length !== 1) throw new AppError('VALIDATION_FAILED', undefined, { invoice_id: 'common.required' });
      const a = allocations[0]!;
      const due = await this.repo.refundDue(ctx.tx, spId, a.invoice_id);
      if (!due || due.currency !== line.currency.trim()) throw new AppError('VALIDATION_FAILED', undefined, { invoice_id: 'errors.NOT_FOUND' });
      const paidOut = line.amount.replace('-', ''); // an outgoing line is stored negative; the refund is its magnitude
      const amount = a.amount === '' ? (compareMoney(paidOut, due.due) < 0 ? paidOut : due.due) : a.amount;
      if (compareMoney(amount, '0.00') <= 0 || compareMoney(subMoney(amount, due.due), TOLERANCE) > 0 || compareMoney(subMoney(amount, paidOut), TOLERANCE) > 0) {
        throw new AppError('VALIDATION_FAILED', undefined, { allocations: 'errors.VALIDATION_FAILED' });
      }
      allocations = [{ invoice_id: a.invoice_id, amount }];
      customerId = due.customerId;
    }
    if (cls === 'CUSTOMER_PAYMENT') {
      if (allocations.length === 0) throw new AppError('VALIDATION_FAILED', undefined, { invoice_id: 'common.required' });
      allocations = await this.validated(ctx, spId, line, allocations);
      const invoices = await this.repo.openInvoices(ctx.tx, spId);
      const first = invoices.find((i) => i.id === allocations[0]!.invoice_id);
      customerId = first?.customerId ?? customerId;
    }
    if (customerId && !(await this.repo.customerExists(ctx.tx, spId, customerId))) throw new AppError('VALIDATION_FAILED', undefined, { customer_id: 'errors.NOT_FOUND' });
    return { resolution, class: cls, customerId, allocations, obligations: [], remember: d.remember ?? true, category };
  }

  /** Each part must go to an open invoice, not exceed its balance, and all parts together not exceed the line (business 12.2.6). */
  private async validated(ctx: ScopedContext, spId: string, line: LineRow, allocations: Alloc[]): Promise<Alloc[]> {
    const open = await this.repo.openInvoices(ctx.tx, spId);
    const currency = line.currency.trim();
    let total = '0.00';
    const out: Alloc[] = [];
    for (const a of allocations) {
      const inv = open.find((i) => i.id === a.invoice_id);
      if (!inv) throw new AppError('VALIDATION_FAILED', undefined, { invoice_id: 'errors.NOT_FOUND' });
      const balance = convertAtPeg(inv.openAmount, inv.currency, currency);
      if (balance === undefined) throw new AppError('VALIDATION_FAILED', undefined, { invoice_id: 'errors.VALIDATION_FAILED' });
      const remaining = subMoney(line.amount, total);
      // No amount given (the user picked an invoice): everything that fits.
      const amount = a.amount === '' ? (compareMoney(remaining, balance) < 0 ? remaining : balance) : a.amount;
      if (compareMoney(amount, '0.00') <= 0 || compareMoney(subMoney(amount, balance), TOLERANCE) > 0) throw new AppError('VALIDATION_FAILED', undefined, { allocations: 'errors.VALIDATION_FAILED' });
      total = subMoney(total, `-${amount}`);
      out.push({ ...a, amount });
    }
    if (compareMoney(subMoney(total, line.amount), TOLERANCE) > 0) throw new AppError('VALIDATION_FAILED', undefined, { allocations: 'errors.VALIDATION_FAILED' });
    return out;
  }

  /**
   * "Zapamti za slične" (business 12.4.3): an SP-scope rule from the best key. A payer linked to a customer teaches the
   * account and the name key. A rule taught by an SP user only suggests until an accountant confirms it (Q-T-02).
   */
  private async learn(ctx: ScopedContext, spId: string, line: LineRow, d: Decided, actorType: 'member' | 'sp_user'): Promise<void> {
    const keys = ruleKeysOf({ counterpartyAccount: line.counterpartyAccount, counterpartyName: line.counterpartyName, description: line.description });
    const linksCustomer = d.class === 'CUSTOMER_PAYMENT' && d.customerId !== null;
    const chosen = linksCustomer ? keys : keys.slice(0, 1);
    for (const key of chosen) {
      await this.repo.upsertRule(ctx.tx, { firmId: ctx.firmId, spId, actorType, actorId: ctx.actor.id, lineId: line.id }, {
        direction: line.direction as 'IN' | 'OUT', keyType: key.keyType, key: key.key, outcomeClass: d.class, customerId: d.customerId, category: d.category,
        status: actorType === 'member' ? 'TRUSTED' : 'SUGGEST', amount: line.amount.replace('-', ''),
      });
    }
  }

  private audit(t: TransactionDetail) {
    return { resolution: t.resolution, class: t.class, customer: t.matched_customer_id, invoice: t.matched_invoice_id, category: t.category_id };
  }

  /* ---------------- a new invoice ---------------- */

  /**
   * An invoice that has just been issued meets the payments that waited for it (business 12.1.7). `lineId` is the bank
   * line the user started from: their choice, so it is decided against the invoice at once. When that is not possible
   * (the line was settled meanwhile, a currency without a peg) the invoice stays and the line stays open. Without a line the
   * engine looks through the SP's recent open inflows, and then at payments that were booked as income without an invoice.
   */
  async matchNewInvoice(ctx: ScopedContext, spId: string, invoiceId: string, lineId?: string): Promise<void> {
    if (lineId && (await this.linkInvoice(ctx, spId, invoiceId, lineId))) return;
    const s = await this.engine.match({ tx: ctx.tx, firmId: ctx.firmId, spId }, { invoiceId });
    const reclaimed = await this.reclaim(ctx, spId, invoiceId);
    if (s.processed === 0 && !reclaimed) return;
    await this.followUp.incomeChanged({ tx: ctx.tx, firmId: ctx.firmId, spId }, [...new Set([...s.incomeYears, ...(reclaimed?.year ? [reclaimed.year] : [])])]);
    await recordAudit(ctx.tx, ctx, { action: 'matching.run', entity: 'sp', entityId: spId, spId, after: { ...s, invoice: invoiceId, ...(reclaimed ? { reclaimed_line: reclaimed.lineId } : {}) } });
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'matching.run', entity: 'sp', id: spId, status: 'DONE' }));
  }

  /**
   * The payment came first and was already decided as income without an invoice; now its invoice exists (business 12.1.7).
   * The oldest such inflow of the invoice's customer for exactly the open balance becomes the payment of the invoice: its
   * income entry is reversed and written again against the invoice, so the income is counted once and the invoice is
   * paid. What the old decision taught is unlearned, as on undo. Nothing happens when an open line already took the invoice.
   */
  private async reclaim(ctx: ScopedContext, spId: string, invoiceId: string): Promise<{ lineId: string; year?: number } | undefined> {
    const invoice = (await this.repo.openInvoices(ctx.tx, spId)).find((x) => x.id === invoiceId);
    if (!invoice) return undefined;
    const promised = await this.repo.reservedAllocations(ctx.tx, spId);
    if (promised.some((p) => p.allocations.some((a) => a.invoice_id === invoiceId))) return undefined;
    for (const { line, statementStatus } of await this.repo.incomeWithoutInvoice(ctx.tx, spId)) {
      const hit = fullPaymentOf({
        direction: 'IN', amount: line.amount, currency: line.currency.trim(), description: line.description, counterpartyName: line.counterpartyName,
        counterpartyAccount: line.counterpartyAccount, reference: line.reference, fee: line.fee, postedAt: line.postedAt,
      }, invoice, line.matchedCustomerId);
      if (!hit) continue;
      const scope = { firmId: ctx.firmId, spId, actorId: null };
      await this.effects.reverse(ctx.tx, scope, line.id);
      if (line.appliedRuleId) await this.repo.reverseRule(ctx.tx, line.appliedRuleId);
      await this.repo.reverseRulesFromLine(ctx.tx, line.id);
      await this.repo.updateLine(ctx.tx, line.id, {
        resolution: 'AUTO', class: 'CUSTOMER_PAYMENT', confidenceBand: 'CERTAIN', score: 100, suggestions: [], reviewType: null, askSp: false,
        evidence: hit.evidence.map((e) => ({ code: e.code, ...(e.params ? { params: e.params } : {}) })),
        matchedCustomerId: invoice.customerId, matchedInvoiceId: invoice.id, allocations: [{ invoice_id: invoice.id, amount: hit.allocation.amount }],
        appliedRuleId: null, decidedBy: 'system', decidedAt: new Date(),
      });
      const booked = statementStatus === 'BOOKED';
      if (booked && !(await this.effects.apply(ctx.tx, scope, line.id))) throw new AppError('INVALID_STATE');
      await recordAudit(ctx.tx, ctx, {
        action: 'transaction.rematched', entity: 'statement_line', entityId: line.id, spId,
        before: { resolution: line.resolution, class: line.class, customer: line.matchedCustomerId, invoice: null },
        after: { resolution: 'AUTO', class: 'CUSTOMER_PAYMENT', customer: invoice.customerId, invoice: invoice.id },
      });
      return { lineId: line.id, ...(booked ? { year: Number(line.postedAt.slice(0, 4)) } : {}) };
    }
    return undefined;
  }

  private async linkInvoice(ctx: ScopedContext, spId: string, invoiceId: string, lineId: string): Promise<boolean> {
    const found = await this.repo.findLine(ctx.tx, spId, lineId);
    if (!found) throw new AppError('NOT_FOUND');
    if (found.line.direction !== 'IN' || !OPEN.includes(found.line.resolution)) return false;
    try {
      await this.decide(ctx, spId, lineId, { action: 'CHOOSE', class: 'CUSTOMER_PAYMENT', invoice_id: invoiceId, expected_version: found.line.version });
      return true;
    } catch (e) {
      // Refused by validation, before anything was written.
      if (e instanceof AppError && e.code === 'VALIDATION_FAILED') return false;
      throw e;
    }
  }

  /* ---------------- bulk and forwarding ---------------- */

  /** "Prihvati sve predložene": the HIGH suggestion of each listed item, nothing else (business 12.5.2). */
  async acceptAll(ctx: ScopedContext, spId: string, ids: readonly string[]): Promise<{ done: number; skipped: number }> {
    const rows = await this.repo.linesByIds(ctx.tx, spId, ids);
    let done = 0;
    const years = new Set<number>();
    for (const { line, statementStatus } of rows) {
      const top = (line.suggestions as Suggestion[])[0];
      if (line.resolution !== 'REVIEW' || line.confidenceBand !== 'HIGH' || !top) continue;
      // A suggested category that was archived meanwhile needs a person; it must not stop the others.
      if (top.category_id && !(await this.expenses.categoryUsable(ctx, spId, top.category_id))) continue;
      const year = await this.apply(ctx, spId, line, statementStatus, { action: 'ACCEPT', expected_version: line.version, remember: true, suggestion_index: 0 });
      if (year) years.add(year);
      await recordAudit(ctx.tx, ctx, { action: 'transaction.accept', entity: 'statement_line', entityId: line.id, spId, after: { bulk: true } });
      done++;
    }
    await this.followUp.incomeChanged({ tx: ctx.tx, firmId: ctx.firmId, spId }, [...years]);
    if (done > 0) ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'transaction.decided', entity: 'sp', id: spId, status: 'BULK' }));
    return { done, skipped: ids.length - done };
  }

  /** "Pitaj preduzetnika": the SP user sees and answers these items; the rest stays accountant-only (Q-T-01). */
  async askSp(ctx: ScopedContext, spId: string, ids: readonly string[], ask: boolean): Promise<{ done: number; skipped: number }> {
    const rows = await this.repo.linesByIds(ctx.tx, spId, ids);
    let done = 0;
    for (const { line } of rows) {
      if (!['REVIEW', 'REVIEW_NO_SUGGESTION'].includes(line.resolution) || line.askSp === ask) continue;
      await this.repo.updateLine(ctx.tx, line.id, { askSp: ask });
      done++;
    }
    await recordAudit(ctx.tx, ctx, { action: ask ? 'transaction.ask_sp' : 'transaction.withdraw_ask', entity: 'sp', entityId: spId, spId, after: { count: done } });
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'transaction.asked', entity: 'sp', id: spId }));
    return { done, skipped: ids.length - done };
  }

  /** "Ponovo upari": the engine over the SP's pending and review lines. Idempotent. */
  async run(ctx: ScopedContext, spId: string): Promise<{ processed: number; auto: number; review: number }> {
    const scope = { tx: ctx.tx, firmId: ctx.firmId, spId };
    await this.followUp.beforeMatching(scope);
    const s = await this.engine.match(scope, { spPending: true });
    await this.followUp.incomeChanged(scope, s.incomeYears);
    await recordAudit(ctx.tx, ctx, { action: 'matching.run', entity: 'sp', entityId: spId, spId, after: s });
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'matching.run', entity: 'sp', id: spId, status: 'DONE' }));
    return { processed: s.processed, auto: s.auto, review: s.review + s.noSuggestion };
  }
}
