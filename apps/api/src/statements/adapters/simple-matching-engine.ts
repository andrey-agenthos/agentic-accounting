import { Inject, Injectable } from '@nestjs/common';
import { normalizeAccount, scoreLine, type MatchInvoice, type MatchRuleInput, type Proposal, type Suggestion } from '@sp/domain';
import type { Suggestion as SuggestionDto } from '@sp/contracts';
import { INVOICE_READ, type InvoiceReadPort, type MatchSummary, type MatchTarget, type MatchingEngine } from '../ports';
import { StatementsRepository, type LineRow } from '../statements.repository';
import type { Tx } from '@sp/db';

const toDto = (s: Suggestion): SuggestionDto => ({
  class: s.class, customer_id: s.customerId, customer_name: s.customerName, invoice_id: s.invoiceId, invoice_number: s.invoiceNumber,
  score: s.score, band: s.band, evidence: s.evidence.map((e) => ({ code: e.code, ...(e.params ? { params: e.params } : {}) })),
});

/** What a proposal writes onto the line: the one mapping from engine output to columns. */
export function lineValues(p: Proposal, now: Date): Partial<LineRow> {
  return {
    resolution: p.resolution, class: p.class, confidenceBand: p.band, score: p.score,
    evidence: p.evidence.map((e) => ({ code: e.code, ...(e.params ? { params: e.params } : {}) })),
    suggestions: p.suggestions.map(toDto),
    matchedCustomerId: p.resolution === 'AUTO' ? p.customerId : null,
    matchedInvoiceId: p.resolution === 'AUTO' ? p.invoiceId : null,
    appliedRuleId: p.appliedRuleId,
    decidedBy: p.resolution === 'AUTO' ? 'system' : null,
    decidedAt: p.resolution === 'AUTO' ? now : null,
  };
}

/**
 * The in-house `MatchingEngine` adapter (tech spec 05 §5.5): loads candidates and rules with SQL, scores each line
 * with the pure scorer of `@sp/domain`, writes the result. Idempotent: only PENDING and review lines are touched, an
 * invoice taken by one line is not offered to the next, and running twice gives the same state.
 * Effects of an applied line (invoice payment, income book entry, expense) belong to the slices that own those
 * tables and arrive through events; this adapter records the decision, the link and the evidence.
 */
@Injectable()
export class SimpleMatchingEngine implements MatchingEngine {
  constructor(
    @Inject(StatementsRepository) private readonly repo: StatementsRepository,
    @Inject(INVOICE_READ) private readonly invoices: InvoiceReadPort,
  ) {}

  async match(ctx: { tx: Tx; firmId: string; spId: string }, target: MatchTarget): Promise<MatchSummary> {
    const { tx, spId } = ctx;
    const lines = await this.repo.lineScope(tx, spId, target);
    const summary: MatchSummary = { processed: 0, auto: 0, review: 0, noSuggestion: 0 };
    if (lines.length === 0) return summary;

    const [customers, ruleRows, accounts, openInvoices] = await Promise.all([
      this.repo.activeCustomers(tx, spId),
      this.repo.rules(tx, spId),
      this.repo.ownAccountNumbers(tx, spId),
      this.invoices.openInvoices(tx, spId),
    ]);
    const rules: MatchRuleInput[] = ruleRows.map((r) => ({
      id: r.id, direction: r.direction as 'IN' | 'OUT', keyType: r.keyType as 'ACCOUNT' | 'NAME_KEY', key: r.key,
      outcomeClass: r.outcomeClass as MatchRuleInput['outcomeClass'], customerId: r.customerId, status: r.status as MatchRuleInput['status'],
    }));
    const ownAccounts = new Set(accounts.map(normalizeAccount));
    let pool: MatchInvoice[] = openInvoices;
    const now = new Date();

    for (const line of lines) {
      const proposal = scoreLine(
        {
          direction: line.direction as 'IN' | 'OUT', amount: line.amount, currency: line.currency.trim(), description: line.description,
          counterpartyName: line.counterpartyName, counterpartyAccount: line.counterpartyAccount, reference: line.reference, fee: line.fee,
        },
        { invoices: pool, customers, rules, ownAccounts },
      );
      await this.repo.updateLine(tx, line.id, lineValues(proposal, now));
      if (proposal.resolution === 'AUTO') {
        summary.auto++;
        if (proposal.invoiceId) pool = pool.filter((i) => i.id !== proposal.invoiceId);
        if (proposal.appliedRuleId) await this.repo.recordRuleHit(tx, proposal.appliedRuleId);
      } else if (proposal.resolution === 'REVIEW') summary.review++;
      else summary.noSuggestion++;
      summary.processed++;
    }
    return summary;
  }
}
