import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { Tx } from '@sp/db';
import {
  convertAtPeg, demoteAuto, duplicateOf, findManualTwin, OBLIGATION_CLASSES, groupContributions, groupedContribution, mergeAi, normalizeAccount, nameKey, periodMonths, publicKindOf, readPaymentFacts,
  reserveExpected, scoreLine, LINE_CLASSES,
  type AiVerdict, type ExpectedPayment, type MatchInvoice, type ObligationAllocation, type PaymentFacts, type Proposal, type Suggestion,
} from '@sp/domain';
import type { Suggestion as SuggestionDto } from '@sp/contracts';
import { canonicalJson } from '../platform/audit';
import { categoryColumns } from '../expenses/service/expenses.service';
import { MATCHING_ENGINE, type MatchSummary, type MatchTarget, type MatchingEngine } from '../statements/ports';
import type { LineRow } from '../statements/statements.repository';
import { buildAiPayload } from './ai-payload';
import { EffectsService } from './effects.service';
import { MatchingRepository, twinLine, type LineWithStatement } from './matching.repository';
import { AI_ASSIST, type AiAssist } from './ports';

export { MATCHING_ENGINE };

/** `matching.ai.*` seeds (business 12.4.6). They become settings when the settings slice exists. */
export const AI_CONFIG = { timeoutMs: 20_000, maxLinesPerCall: 50 } as const;

const toDto = (s: Suggestion): SuggestionDto => ({
  class: s.class, customer_id: s.customerId, customer_name: s.customerName, invoice_id: s.invoiceId, invoice_number: s.invoiceNumber,
  score: s.score, band: s.band, evidence: s.evidence.map((e) => ({ code: e.code, ...(e.params ? { params: e.params } : {}) })),
  allocations: s.allocations.map((a) => ({ invoice_id: a.invoiceId, amount: a.amount, ...(s.writeOff ? { write_off: true } : {}) })), write_off: s.writeOff, source: s.source,
  obligations: s.obligations.map(obligationDto), expense_id: s.expenseId, category_id: s.categoryId,
});
/** The stored (snake case) shape of an obligation allocation: on the line, in a suggestion, in the contract. */
export const obligationDto = (a: ObligationAllocation) => ({ obligation_id: a.obligationId, kind: a.kind, period: a.period, amount: a.amount, claim: a.claim });

/** The payment facts stored on the line at import, or none (older lines): then the scorer reads the text. */
const factsOf = (line: LineRow): PaymentFacts | undefined =>
  line.revenueCode || line.taxPeriodFrom ? { revenueCode: line.revenueCode, periodFrom: line.taxPeriodFrom, periodTo: line.taxPeriodTo } : undefined;

/** What a proposal writes onto the line: the one mapping from engine output to columns. */
export function lineValues(p: Proposal, now: Date): Partial<LineRow> {
  const auto = p.resolution === 'AUTO';
  return {
    resolution: p.resolution, class: p.class, confidenceBand: p.band, score: p.score,
    evidence: p.evidence.map((e) => ({ code: e.code, ...(e.params ? { params: e.params } : {}) })),
    suggestions: p.suggestions.map(toDto),
    matchedCustomerId: auto ? p.customerId : null, matchedInvoiceId: auto ? p.invoiceId : null,
    allocations: !auto ? [] : p.obligations.length > 0 ? p.obligations.map(obligationDto) : p.allocations.map((a) => ({ invoice_id: a.invoiceId, amount: a.amount })),
    ...categoryColumns(auto ? p.categoryId : null),
    appliedRuleId: p.appliedRuleId, decidedBy: auto ? 'system' : null, decidedAt: auto ? now : null,
    reviewType: auto ? null : p.reviewType,
  };
}

/** Whether a proposal decides for, or suggests, this invoice. */
const pointsAt = (p: Proposal, invoiceId: string): boolean =>
  [p, ...p.suggestions].some((x) => x.invoiceId === invoiceId || x.allocations.some((a) => a.invoiceId === invoiceId));

const INCOME_CLASSES = ['CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE'];
const paysObligation = (line: LineRow, p: Proposal): boolean =>
  [line.class, p.class].some((c) => OBLIGATION_CLASSES.includes(c as never)) || p.evidence.some((e) => e.code === 'NO_OBLIGATION_FOR_PERIOD');
/** Whether writing the proposal would change what the line says. jsonb does not keep key order, hence the canonical form. */
const differs = (line: LineRow, p: Proposal): boolean => {
  const v = lineValues(p, new Date());
  const of = (x: Partial<LineRow>) => canonicalJson([x.resolution, x.class, x.score, x.evidence, x.suggestions]);
  return of(v) !== of(line);
};

const AiAnswerSchema = z.array(z.object({
  line_id: z.string(), class: z.enum(LINE_CLASSES as [string, ...string[]]), class_confidence: z.number().min(0).max(1),
  customer_id: z.string().nullable().default(null), invoice_ids: z.array(z.string()).default([]), category_id: z.string().nullable().optional(),
  explanation: z.string().max(300).default(''),
}));

/**
 * The in-house `MatchingEngine` adapter (tech spec 05 §5.5, business 12.1.4): loads candidates and rules, scores each
 * line with the pure scorer of `@sp/domain`, lets the AI port comment on what is left, writes the result and, for a
 * line in a booked statement, its effects. Idempotent: only PENDING and review lines are touched, a balance taken by
 * one line is not offered to the next, and running twice gives the same state.
 */
@Injectable()
export class InHouseMatchingEngine implements MatchingEngine {
  constructor(
    @Inject(MatchingRepository) private readonly repo: MatchingRepository,
    @Inject(EffectsService) private readonly effects: EffectsService,
    @Inject(AI_ASSIST) private readonly ai: AiAssist,
  ) {}

  async match(ctx: { tx: Tx; firmId: string; spId: string }, target: MatchTarget): Promise<MatchSummary> {
    const { tx, spId } = ctx;
    const scope = await this.repo.lineScope(tx, spId, target);
    const summary: MatchSummary = { processed: 0, auto: 0, review: 0, noSuggestion: 0, incomeYears: [] };
    if (scope.length === 0) return summary;

    const [customers, rules, accounts, openInvoices, banks, reserved, expected, treasury, promised] = await Promise.all([
      this.repo.activeCustomers(tx, spId), this.repo.rules(tx, spId), this.repo.ownAccountNumbers(tx, spId), this.repo.openInvoices(tx, spId),
      this.repo.ownBankNames(tx, spId), this.repo.reservedAllocations(tx, spId), this.repo.expectedPayments(tx, spId), this.repo.treasuryAccounts(tx, spId),
      this.repo.reservedObligations(tx, spId),
    ]);
    const treasuryAccounts = new Set(treasury.map(normalizeAccount));
    const ownAccounts = new Set(accounts.map(normalizeAccount));
    const ownBankKeys = new Set(banks.map((b) => nameKey(b)).filter(Boolean));
    // Balances already promised to decided lines of unbooked statements are not available to this run.
    const rescoped = new Set(scope.map((s) => s.line.id));
    let pool = this.reserve(openInvoices, reserved.filter((x) => !rescoped.has(x.lineId)));
    // Obligations promised to decided lines of unbooked statements are taken too (business 12.3.2).
    let owed: ExpectedPayment[] = reserveExpected(expected, promised.filter((x) => !rescoped.has(x.lineId)).flatMap((x) => x.allocations));
    const now = new Date();
    const newInvoice = 'invoiceId' in target ? target.invoiceId : undefined;
    const hold = 'lineIds' in target && target.holdAuto === true;
    const proposals = new Map<string, Proposal>();

    for (const { line } of scope) {
      let proposal = scoreLine(
        {
          direction: line.direction as 'IN' | 'OUT', amount: line.amount, currency: line.currency.trim(), description: line.description,
          counterpartyName: line.counterpartyName, counterpartyAccount: line.counterpartyAccount, reference: line.reference, fee: line.fee, postedAt: line.postedAt,
          facts: factsOf(line),
        },
        // Public revenue is in BAM: a foreign-currency line is never an obligation payment.
        { invoices: pool, customers, rules, ownAccounts, ownBankKeys, ...(line.currency.trim() === 'BAM' ? { expected: owed, treasuryAccounts } : {}) },
      );
      if (hold && proposal.resolution === 'AUTO') proposal = this.named(demoteAuto(proposal, line.direction as 'IN' | 'OUT'), pool, customers);
      proposals.set(line.id, proposal);
      if (proposal.resolution === 'AUTO') pool = this.reserve(pool, [{ lineId: line.id, currency: line.currency.trim(), allocations: proposal.allocations.map((a) => ({ invoice_id: a.invoiceId, amount: a.amount })) }]);
      if (proposal.resolution === 'AUTO') owed = reserveExpected(owed, proposal.obligations);
    }
    this.group(scope.map((s) => s.line), proposals, owed, hold);

    // A new invoice changes only the lines it explains; every other line keeps its suggestions, the AI's included.
    // Recalculated obligations change only the lines that are, or were, read as paying one, and only when the reading differs.
    const forObligations = 'obligations' in target;
    const affected = newInvoice ? scope.filter((s) => pointsAt(proposals.get(s.line.id)!, newInvoice))
      : forObligations ? scope.filter((s) => paysObligation(s.line, proposals.get(s.line.id)!) && differs(s.line, proposals.get(s.line.id)!)) : scope;
    const unavailable = newInvoice || forObligations ? new Set<string>() : await this.assist(ctx, scope, proposals, pool, customers);
    if (!newInvoice && !forObligations) await this.duplicates(ctx, scope.map((s) => s.line), proposals);

    for (const entry of affected) {
      const { line } = entry;
      let proposal = proposals.get(line.id)!;
      await this.repo.updateLine(tx, line.id, { ...lineValues(proposal, now), aiUnavailable: unavailable.has(line.id) });
      if (proposal.resolution === 'AUTO') {
        if (proposal.appliedRuleId) await this.repo.recordRuleHit(tx, proposal.appliedRuleId, line.amount.replace('-', ''));
        // A line in a booked statement acts at once; in an unbooked one the effects wait for "Potvrdi i proknjiži".
        if (entry.statementStatus === 'BOOKED' && !(await this.effects.apply(tx, { firmId: ctx.firmId, spId, actorId: null }, line.id))) {
          proposal = this.stale(line);
          await this.repo.updateLine(tx, line.id, lineValues(proposal, now));
        } else if (entry.statementStatus === 'BOOKED' && INCOME_CLASSES.includes(proposal.class ?? '')) {
          const year = Number(line.postedAt.slice(0, 4));
          if (!summary.incomeYears.includes(year)) summary.incomeYears.push(year);
        }
      }
      if (proposal.resolution === 'AUTO') summary.auto++;
      else if (proposal.resolution === 'REVIEW') summary.review++;
      else summary.noSuggestion++;
      summary.processed++;
    }
    return summary;
  }

  /**
   * OUT-C2 (business 12.3.2): contribution lines of one statement for one month that no single obligation explains,
   * but whose sum is that month's open contributions, all apply to it. Under `holdAuto` they become questions.
   */
  private group(lines: readonly LineRow[], proposals: Map<string, Proposal>, owed: readonly ExpectedPayment[], hold: boolean): void {
    const candidates = lines.flatMap((l) => {
      if (l.direction !== 'OUT' || l.currency.trim() !== 'BAM' || proposals.get(l.id)!.resolution === 'AUTO') return [];
      const facts = factsOf(l) ?? readPaymentFacts(l.description, l.reference);
      const months = periodMonths(facts.periodFrom, facts.periodTo);
      return publicKindOf(facts.revenueCode) === 'CONTRIBUTIONS' && months.length === 1 ? [{ id: l.id, amount: l.amount, period: months[0]!, groupKey: l.statementId }] : [];
    });
    for (const [id, allocation] of groupContributions(candidates, owed)) {
      const count = candidates.filter((c) => c.period === allocation.period && c.groupKey === candidates.find((x) => x.id === id)!.groupKey).length;
      const p = groupedContribution(allocation, count);
      proposals.set(id, hold ? demoteAuto(p, 'OUT') : p);
    }
  }

  /**
   * An outflow the user already typed as an expense (business 12.3.4) is a question, never a second expense: even a
   * trusted rule or a sure bank fee gives way. Each manual expense stands for one line.
   */
  private async duplicates(ctx: { tx: Tx; spId: string }, lines: readonly LineRow[], proposals: Map<string, Proposal>): Promise<void> {
    const candidates = lines.filter((l) => l.direction === 'OUT' && [null, 'EXPENSE', 'BANK_FEE'].includes(proposals.get(l.id)!.class));
    if (candidates.length === 0) return;
    let manual = await this.repo.manualExpenses(ctx.tx, ctx.spId);
    for (const l of candidates) {
      const twin = findManualTwin(twinLine(l), manual);
      if (!twin) continue;
      manual = manual.filter((m) => m.id !== twin.id);
      proposals.set(l.id, duplicateOf(proposals.get(l.id)!, twin));
    }
  }

  /** Fills the display names of a demoted suggestion, which the scorer only knew by id. */
  private named(p: Proposal, pool: readonly MatchInvoice[], customers: readonly { id: string; name: string }[]): Proposal {
    const fill = (s: Suggestion): Suggestion => ({
      ...s, customerName: s.customerName ?? customers.find((c) => c.id === s.customerId)?.name ?? null,
      invoiceNumber: s.invoiceNumber ?? pool.find((i) => i.id === s.invoiceId)?.number ?? null,
    });
    return { ...p, suggestions: p.suggestions.map(fill) };
  }

  /** The invoice balance was taken between scoring and applying: ask a human instead of guessing. */
  private stale(line: LineRow): Proposal {
    return {
      resolution: 'REVIEW_NO_SUGGESTION', class: null, band: 'NONE', score: 0, evidence: [{ code: 'NO_CANDIDATE' }], suggestions: [], customerId: null,
      invoiceId: null, allocations: [], obligations: [], categoryId: null, appliedRuleId: null, reviewType: line.direction === 'IN' ? 'IN_UNKNOWN' : 'OUT_CATEGORY',
    };
  }

  /** Subtracts promised allocations from the open balances (the allocation is in the line's currency). */
  private reserve(invoices: readonly MatchInvoice[], taken: readonly { lineId: string; currency: string; allocations: { invoice_id: string; amount: string }[] }[]): MatchInvoice[] {
    const out = invoices.map((x) => ({ ...x }));
    for (const t of taken) {
      for (const a of t.allocations) {
        const inv = out.find((x) => x.id === a.invoice_id);
        if (!inv) continue;
        const inInvoiceCurrency = convertAtPeg(a.amount, t.currency, inv.currency) ?? '0.00';
        const left = Math.round((Number(inv.openAmount) - Number(inInvoiceCurrency)) * 100) / 100;
        inv.openAmount = (left < 0.01 ? 0 : left).toFixed(2);
      }
    }
    return out.filter((x) => Number(x.openAmount) > 0);
  }

  /**
   * The AI layer (business 12.4.6): the lines nothing settled, in batches, merged below CERTAIN. A failure marks the lines
   * `ai_unavailable` and changes nothing else: the deterministic result stands (AC-12.4.4).
   */
  private async assist(
    ctx: { tx: Tx; firmId: string; spId: string }, scope: readonly LineWithStatement[], proposals: Map<string, Proposal>,
    invoices: readonly MatchInvoice[], customers: readonly { id: string; name: string }[],
  ): Promise<Set<string>> {
    const failed = new Set<string>();
    if (!this.ai.enabled) return failed;
    const open = scope.map((s) => s.line).filter((l) => proposals.get(l.id)!.resolution !== 'AUTO');
    for (let i = 0; i < open.length; i += AI_CONFIG.maxLinesPerCall) {
      const batch = open.slice(i, i + AI_CONFIG.maxLinesPerCall);
      if (this.ai.limits) {
        const used = await this.repo.aiUsageLastDay(ctx.tx, ctx.firmId);
        if (used.calls >= this.ai.limits.maxCallsPerFirmDay || used.costMicros >= this.ai.limits.maxCostMicrosPerFirmDay) {
          // Over the firm's daily allowance: no call, no cost; the lines read as "AI unavailable" (business 12.4.6).
          for (const l of batch) failed.add(l.id);
          continue;
        }
      }
      const request = buildAiPayload(batch, invoices, customers, LINE_CLASSES);
      let outcome: 'OK' | 'INVALID' | 'ERROR' | 'TIMEOUT' = 'OK';
      let usage = { tokensIn: 0, tokensOut: 0, costMicros: 0 };
      try {
        const res = await this.ai.suggest(request, { timeoutMs: AI_CONFIG.timeoutMs });
        usage = res;
        const parsed = AiAnswerSchema.safeParse(res.answers);
        if (!parsed.success) outcome = 'INVALID';
        else {
          for (const a of parsed.data) {
            const line = batch.find((l) => l.id === a.line_id);
            const p = line ? proposals.get(line.id) : undefined;
            if (!line || !p) continue;
            const customer = a.customer_id ? customers.find((c) => c.id === a.customer_id) : undefined;
            // The AI only points at things that exist; anything else drops that answer, not the batch.
            if (a.customer_id && !customer) continue;
            const invoiceIds = a.invoice_ids.filter((id) => invoices.some((x) => x.id === id));
            if (invoiceIds.length !== a.invoice_ids.length) continue;
            const direction = line.direction as 'IN' | 'OUT';
            if (direction === 'IN' && ['EXPENSE', 'BANK_FEE', 'OWN_TRANSFER_OUT'].includes(a.class)) continue;
            if (direction === 'OUT' && ['CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE', 'OWN_TRANSFER_IN'].includes(a.class)) continue;
            const verdict: AiVerdict = {
              class: a.class as AiVerdict['class'], confidence: a.class_confidence, customerId: a.customer_id, invoiceIds,
              customerName: customer?.name ?? null, explanation: a.explanation,
            };
            proposals.set(line.id, mergeAi(p, direction, verdict, invoices));
          }
        }
      } catch (e) {
        outcome = e instanceof Error && /timeout|abort/i.test(e.message) ? 'TIMEOUT' : 'ERROR';
      }
      if (outcome !== 'OK') for (const l of batch) failed.add(l.id);
      await this.repo.countAiCall(ctx.tx, ctx, { model: this.ai.model, lineCount: batch.length, ...usage, outcome });
    }
    return failed;
  }
}
