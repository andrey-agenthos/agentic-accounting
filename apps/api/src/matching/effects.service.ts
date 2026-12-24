import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, schema, sql, type Tx } from '@sp/db';
import { addMoney, compareMoney, convertAtPeg, findManualTwin, isCardPurchase, payeeOf, subMoney } from '@sp/domain';
import type { Currency, IncomeBookColumn } from '@sp/contracts';
import { translate } from '@sp/messages';
import { ExpensesService, type LinkedExpense } from '../expenses/service/expenses.service';
import { IncomeBookService } from '../income-book/service/income-book.service';
import { ObligationsService, type MirrorState } from '../obligations/obligations.service';
import { TaxesService, type ClaimedPayment } from '../taxes/service/taxes.service';
import { fromStored, twinLine, MatchingRepository, type StoredObligation } from './matching.repository';
import type { EffectScope, LineEffectsPort } from './ports';

/** Outflows that are one expense and nothing else (business 12.3.4, 14.1). */
const EXPENSE_CLASSES = ['EXPENSE', 'BANK_FEE'];
const OBLIGATION_CLASSES = ['CONTRIBUTION_PAYMENT', 'INCOME_TAX_PAYMENT'];
type ObligationDetails = { claimed?: ClaimedPayment; mirror?: MirrorState; kind: 'CONTRIBUTIONS' | 'INCOME_TAX'; period: string };

const i = schema.invoice;
const pay = schema.invoicePayment;
const OPEN = ['ISSUED', 'SENT', 'PARTIALLY_PAID'];
/** Paid in full when what is left is at most one pfenning (business 12.2.8). */
const CENT = '0.01';

type Alloc = { invoice_id: string; amount: string; write_off?: boolean; written_off?: string };

/** An obligation payment can no longer be applied as decided (the obligation or the claimed payment is gone). */
export class StaleLine extends Error {
  constructor() { super('STALE_LINE'); }
}

/**
 * Effects of an applied line on invoices (business 12.1.6, 12.2.8). Every payment carries the line id under a unique
 * key, so booking is idempotent; undo removes exactly those payments and recomputes each invoice from what is left.
 * The invoices slice owns the table; this is the one place the matching slice writes it.
 */
@Injectable()
export class EffectsService implements LineEffectsPort {
  constructor(
    @Inject(IncomeBookService) private readonly incomeBook: IncomeBookService,
    @Inject(TaxesService) private readonly taxes: TaxesService,
    @Inject(ObligationsService) private readonly obligations: ObligationsService,
    @Inject(ExpensesService) private readonly expenses: ExpensesService,
    @Inject(MatchingRepository) private readonly repo: MatchingRepository,
  ) {}

  /** The ledger services take a request-shaped context; a line applied by a job or a review has the same fields. */
  private ledger(tx: Tx, scope: EffectScope) {
    return { tx, firmId: scope.firmId, actor: { type: 'system' as const, id: scope.actorId }, requestId: `line-effects` };
  }

  async apply(tx: Tx, scope: EffectScope, lineId: string, opts: { recheckDuplicates?: boolean } = {}): Promise<boolean> {
    const [line] = await tx.select().from(schema.statementLine).where(eq(schema.statementLine.id, lineId));
    if (line?.class === 'REFUND_OUT') return this.applyRefund(tx, scope, line);
    if (line && OBLIGATION_CLASSES.includes(line.class ?? '')) return this.applyObligationWhole(tx, scope, line);
    if (line?.class === 'INCOME_NO_INVOICE' && line.direction === 'IN') return this.applyIncome(tx, scope, line);
    if (line && EXPENSE_CLASSES.includes(line.class ?? '') && line.direction === 'OUT') return this.applyExpense(tx, scope, line, opts.recheckDuplicates === true);
    if (!line || line.class !== 'CUSTOMER_PAYMENT') return true;
    const allocations = line.allocations as Alloc[];
    if (allocations.length === 0) return true;
    const [done] = await tx.select({ id: schema.matchEffect.id }).from(schema.matchEffect).where(eq(schema.matchEffect.lineId, lineId)).limit(1);
    if (done) return true;
    const currency = line.currency.trim();

    // Check everything first so a line is applied whole or not at all.
    const plan: { alloc: Alloc; invoice: typeof i.$inferSelect; amount: string; writtenOff: string }[] = [];
    for (const a of allocations) {
      const rows = await tx.execute(sql`SELECT id FROM invoice WHERE id = ${a.invoice_id} AND sp_id = ${scope.spId} FOR UPDATE`);
      if (rows.rows.length === 0) return false;
      const [inv] = await tx.select().from(i).where(eq(i.id, a.invoice_id));
      if (!inv || inv.type !== 'INVOICE' || !OPEN.includes(inv.status)) return false;
      const open = subMoney(subMoney(subMoney(inv.total, inv.creditedAmount), inv.paidAmount), inv.writtenOffAmount);
      const converted = convertAtPeg(a.amount, currency, inv.currency.trim());
      if (converted === undefined) return false;
      // An exact payment through the peg pays exactly the balance, not a rounding neighbour of it.
      const gap = subMoney(open, converted).replace('-', '');
      const amount = compareMoney(gap, '0.00') !== 0 && compareMoney(gap, CENT) <= 0 ? open : converted;
      if (compareMoney(amount, open) > 0) return false;
      const writtenOff = a.write_off ? subMoney(open, amount) : '0.00';
      if (compareMoney(amount, '0.00') <= 0) return false;
      plan.push({ alloc: a, invoice: inv, amount, writtenOff });
    }
    for (const p of plan) {
      const [payment] = await tx.insert(pay).values({
        firmId: scope.firmId, spId: scope.spId, invoiceId: p.invoice.id, paidOn: line.postedAt, amount: p.amount, source: 'STATEMENT', lineId,
        createdBy: scope.actorId, updatedBy: scope.actorId,
      }).returning({ id: pay.id });
      await tx.insert(schema.matchEffect).values({
        firmId: scope.firmId, spId: scope.spId, lineId, kind: 'INVOICE_PAYMENT', entityId: payment!.id, targetId: p.invoice.id, amount: p.amount,
        createdBy: scope.actorId, updatedBy: scope.actorId,
      });
      if (compareMoney(p.writtenOff, '0.00') > 0) {
        await tx.update(i).set({ writtenOffAmount: addMoney(p.invoice.writtenOffAmount, p.writtenOff) }).where(eq(i.id, p.invoice.id));
      }
      p.alloc.written_off = p.writtenOff;
      await this.recompute(tx, p.invoice.id, scope.actorId);
      // One payment, one income entry (business 13.3.1), in BAM on the bank date.
      const bam = convertAtPeg(p.alloc.amount, currency, 'BAM');
      if (bam !== undefined) {
        const [customer] = p.invoice.customerId
          ? await tx.select({ name: schema.customer.name }).from(schema.customer).where(eq(schema.customer.id, p.invoice.customerId))
          : [];
        await this.incomeBook.createFromStatementLine(this.ledger(tx, scope), scope.spId, {
          statementLineId: lineId, postedAt: line.postedAt, amount: bam,
          description: [p.invoice.number, customer?.name, await this.statementLabel(tx, line.statementId)].filter(Boolean).join(' · '),
          column: p.invoice.incomeColumn as IncomeBookColumn, invoiceId: p.invoice.id, invoicePaymentId: payment!.id, customerId: p.invoice.customerId,
        });
      }
    }
    // The amounts actually written off are remembered on the line, for undo.
    await tx.update(schema.statementLine).set({ allocations: plan.map((p) => ({ ...p.alloc, amount: p.alloc.amount })) }).where(eq(schema.statementLine.id, lineId));
    return true;
  }

  /**
   * Income without an invoice (business 13.3.1): one entry for the line on the bank date, in the SP's default column.
   * Idempotent per line; a line in a currency without a peg to BAM cannot be booked and is left for a manual entry.
   */
  private async applyIncome(tx: Tx, scope: EffectScope, line: typeof schema.statementLine.$inferSelect): Promise<boolean> {
    const amount = convertAtPeg(line.amount, line.currency.trim(), 'BAM');
    if (amount === undefined || compareMoney(amount, '0.00') <= 0) return true;
    const [settings] = await tx.select({ column: schema.spSettings.defaultIncomeColumn }).from(schema.spSettings).where(eq(schema.spSettings.spId, scope.spId));
    await this.incomeBook.createFromStatementLine(this.ledger(tx, scope), scope.spId, {
      statementLineId: line.id, postedAt: line.postedAt, amount,
      description: [line.counterpartyName, await this.statementLabel(tx, line.statementId)].filter(Boolean).join(' · '),
      column: (settings?.column as IncomeBookColumn | undefined) ?? 'services', customerId: line.matchedCustomerId ?? null,
    });
    return true;
  }

  /**
   * An outflow that is an expense (business 12.3.4, 14.1): one expense on the bank date in the line's currency. A manual
   * expense the user accepted as the same one, or linked to the line by hand, is taken over instead of doubled. False when
   * that manual expense is gone, or when an automatic line meets a manual expense nobody was asked about yet.
   */
  private async applyExpense(tx: Tx, scope: EffectScope, line: typeof schema.statementLine.$inferSelect, recheck: boolean): Promise<boolean> {
    const [done] = await tx.select({ id: schema.matchEffect.id }).from(schema.matchEffect).where(eq(schema.matchEffect.lineId, line.id)).limit(1);
    if (done) return true;
    const ctx = this.ledger(tx, scope);
    const amount = line.amount.replace('-', '');
    const accepted = (line.allocations as { expense_id?: string }[])[0]?.expense_id;
    let linked: LinkedExpense | undefined = await this.expenses.linkedToLine(ctx, scope.spId, line.id);
    let expenseId = linked?.expenseId;
    if (!expenseId && accepted) {
      linked = await this.expenses.linkToLine(ctx, scope.spId, accepted, { lineId: line.id, date: line.postedAt });
      if (!linked) return false;
      expenseId = linked.expenseId;
    }
    if (!expenseId) {
      if ((recheck || line.resolution === 'AUTO') && findManualTwin(twinLine(line), await this.repo.manualExpenses(tx, scope.spId))) return false;
      const fee = line.class === 'BANK_FEE';
      // On a card purchase the bank names the card holder; the supplier is the shop in the text (business 12.4.2).
      const card = isCardPurchase(line.description);
      const party = card ? payeeOf(line) : line.counterpartyName.trim();
      const text = line.description.trim();
      const expense = await this.expenses.createFromStatementLine(ctx, scope.spId, {
        statementLineId: line.id, date: line.postedAt, amount, currency: line.currency.trim() as Currency, class: fee ? 'BANK_FEE' : 'EXPENSE',
        title: (fee ? text || party : party || text) || translate('ba', fee ? 'matching.expense_title_fee' : 'matching.expense_title'), supplier: party || null,
        categoryId: fee ? null : line.categoryId ?? line.systemCategory,
      });
      expenseId = expense.id;
    }
    await tx.insert(schema.matchEffect).values({
      firmId: scope.firmId, spId: scope.spId, lineId: line.id, kind: 'EXPENSE', entityId: expenseId, targetId: null, amount,
      details: linked ? { linked } : {}, createdBy: scope.actorId, updatedBy: scope.actorId,
    });
    return true;
  }

  /** "Izvod 14" for the entry description; the file name stands in when the bank printed no number. */
  private async statementLabel(tx: Tx, statementId: string): Promise<string | null> {
    const [st] = await tx.select({ number: schema.statement.statementNumber }).from(schema.statement).where(eq(schema.statement.id, statementId));
    return st?.number ? translate('ba', 'matching.income_statement', { number: st.number }) : null;
  }

  /** Storno of every live income entry the line made (a line split over invoices made one per invoice). */
  private async stornoIncome(tx: Tx, scope: EffectScope, lineId: string): Promise<void> {
    while (await this.incomeBook.stornoFor(this.ledger(tx, scope), scope.spId, { statementLineId: lineId }, 'LINE_UNDONE') > 0) { /* next entry */ }
  }

  /**
   * A refund to a customer (business 17.2.5a): the credit note's refunded amount grows, and one negative income entry
   * dated on the bank date records it. Applied whole or not at all; idempotent per line.
   */
  private async applyRefund(tx: Tx, scope: EffectScope, line: typeof schema.statementLine.$inferSelect): Promise<boolean> {
    const allocations = line.allocations as Alloc[];
    if (allocations.length !== 1) return true;
    const [done] = await tx.select({ id: schema.matchEffect.id }).from(schema.matchEffect).where(eq(schema.matchEffect.lineId, line.id)).limit(1);
    if (done) return true;
    const a = allocations[0]!;
    const rows = await tx.execute(sql`SELECT id FROM invoice WHERE id = ${a.invoice_id} AND sp_id = ${scope.spId} AND type = 'CREDIT_NOTE' FOR UPDATE`);
    if (rows.rows.length === 0) return false;
    const [cn] = await tx.select().from(i).where(eq(i.id, a.invoice_id));
    if (!cn || cn.status === 'DRAFT') return false;
    const [orig] = cn.creditOfInvoiceId ? await tx.select().from(i).where(eq(i.id, cn.creditOfInvoiceId)) : [];
    if (!orig) return false;
    const [others] = await tx.select({ n: sql<string>`coalesce(sum(${i.paidAmount}), 0)::text` }).from(i).where(and(eq(i.creditOfInvoiceId, orig.id), sql`${i.id} <> ${cn.id}`));
    const overpaid = subMoney(orig.paidAmount, subMoney(orig.total, orig.creditedAmount));
    const room = compareMoney(overpaid, '0.00') > 0 ? subMoney(subMoney(overpaid, addMoney(others!.n)), cn.paidAmount) : '0.00';
    const left = subMoney(cn.total, cn.paidAmount);
    const due = compareMoney(room, left) < 0 ? room : left;
    if (compareMoney(a.amount, '0.00') <= 0 || compareMoney(subMoney(a.amount, due), CENT) > 0) return false;
    const amount = compareMoney(a.amount, due) > 0 ? due : a.amount;
    const bam = cn.currency.trim() === 'BAM' ? amount : cn.currency.trim() === 'EUR' ? convertAtPeg(amount, 'EUR', 'BAM') : undefined;
    if (bam === undefined) return false;
    const entry = await this.incomeBook.createRefund(this.ledger(tx, scope), scope.spId, {
      statementLineId: line.id, postedAt: line.postedAt, amount: bam, description: `${cn.number ?? ''} · ${orig.number ?? ''}`.replace(/^ · | · $/g, ''),
      column: orig.incomeColumn as 'services', creditNoteId: cn.id, invoiceId: orig.id, customerId: cn.customerId,
    });
    await tx.insert(schema.matchEffect).values({
      firmId: scope.firmId, spId: scope.spId, lineId: line.id, kind: 'INCOME_REFUND', entityId: entry.id, targetId: cn.id, amount,
      createdBy: scope.actorId, updatedBy: scope.actorId,
    });
    const refunded = addMoney(cn.paidAmount, amount);
    await tx.update(i).set({
      paidAmount: refunded, paidAt: compareMoney(refunded, cn.total) >= 0 ? line.postedAt : null, status: compareMoney(refunded, cn.total) >= 0 ? 'PAID' : cn.status,
      version: sql`${i.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId,
    }).where(eq(i.id, cn.id));
    return true;
  }

  private async reverseRefund(tx: Tx, scope: EffectScope, effects: (typeof schema.matchEffect.$inferSelect)[], lineId: string): Promise<void> {
    for (const e of effects) {
      await this.incomeBook.stornoFor(this.ledger(tx, scope), scope.spId, { statementLineId: lineId }, 'LINE_UNDONE');
      const [cn] = await tx.select().from(i).where(eq(i.id, e.targetId ?? ''));
      if (cn) {
        const refunded = subMoney(cn.paidAmount, e.amount ?? '0.00');
        const status = cn.status === 'PAID' ? (cn.sentAt ? 'SENT' : 'ISSUED') : cn.status;
        await tx.update(i).set({ paidAmount: refunded, paidAt: null, status, version: sql`${i.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId }).where(eq(i.id, cn.id));
      }
    }
    await tx.delete(schema.matchEffect).where(eq(schema.matchEffect.lineId, lineId));
  }

  /** In a savepoint: a stale obligation leaves nothing behind, and the caller turns the line into a question. */
  private async applyObligationWhole(tx: Tx, scope: EffectScope, line: typeof schema.statementLine.$inferSelect): Promise<boolean> {
    try {
      return await tx.transaction((inner) => this.applyObligation(inner as unknown as Tx, scope, line));
    } catch (e) {
      if (e instanceof StaleLine) return false;
      throw e;
    }
  }

  /**
   * An obligation payment (business 12.3.2, 15.3): one "Porezi i doprinosi" expense for the line on the bank date, a
   * STATEMENT payment per obligation (or the manual payment it claims), and the monthly overview row following. Whole
   * or nothing: an obligation that no longer exists or a manual payment that is gone makes the line a question again.
   */
  private async applyObligation(tx: Tx, scope: EffectScope, line: typeof schema.statementLine.$inferSelect): Promise<boolean> {
    const allocations = (line.allocations as StoredObligation[]).map(fromStored);
    if (allocations.length === 0) return true;
    const [done] = await tx.select({ id: schema.matchEffect.id }).from(schema.matchEffect).where(eq(schema.matchEffect.lineId, line.id)).limit(1);
    if (done) return true;
    const ctx = this.ledger(tx, scope);
    const paidOut = line.amount.replace('-', '');
    const effect = (kind: string, entityId: string, targetId: string | null, amount: string | null, details: object = {}) => tx.insert(schema.matchEffect).values({
      firmId: scope.firmId, spId: scope.spId, lineId: line.id, kind, entityId, targetId, amount, details, createdBy: scope.actorId, updatedBy: scope.actorId,
    });

    // A claimed manual payment already has its expense; anything else gets one expense for the whole line.
    let expenseId: string | null = null;
    if (allocations.some((a) => !a.claim)) {
      const kind = allocations[0]!.kind;
      const periods = [...new Set(allocations.map((a) => `${a.period.slice(5, 7)}/${a.period.slice(0, 4)}`))].join(', ');
      const expense = await this.expenses.createFromStatementLine(ctx, scope.spId, {
        statementLineId: line.id, date: line.postedAt, amount: paidOut, currency: 'BAM', class: kind === 'CONTRIBUTIONS' ? 'CONTRIBUTION_PAYMENT' : 'INCOME_TAX_PAYMENT',
        title: translate('ba', kind === 'CONTRIBUTIONS' ? 'matching.expense_title_contributions' : 'matching.expense_title_income_tax', { periods }),
        obligationIds: allocations.map((a) => a.obligationId),
      });
      expenseId = expense.id;
      await effect('EXPENSE', expense.id, null, paidOut);
    }
    for (const a of allocations) {
      let details: ObligationDetails = { kind: a.kind, period: a.period };
      if (a.claim) {
        const claimed = await this.taxes.claimManualPayment(ctx, scope.spId, { obligationId: a.obligationId, amount: a.amount, paidOn: line.postedAt, statementLineId: line.id });
        if (!claimed) throw new StaleLine();
        details = { ...details, claimed };
        await effect('OBLIGATION_CLAIM', claimed.paymentId, a.obligationId, a.amount, details);
      } else {
        const paymentId = await this.taxes.payFromLine(ctx, scope.spId, { obligationId: a.obligationId, amount: a.amount, paidOn: line.postedAt, statementLineId: line.id, expenseId });
        if (!paymentId) throw new StaleLine();
        await effect('OBLIGATION_PAYMENT', paymentId, a.obligationId, a.amount, details);
      }
      const state = await this.taxes.paidState(ctx, scope.spId, a.obligationId);
      const mirror = state && await this.obligations.mirrorLinePayment(tx, scope, { spId: scope.spId, kind: a.kind, period: a.period, paid: state.paid, paidOn: line.postedAt, lineId: line.id });
      if (mirror) {
        await tx.update(schema.matchEffect).set({ details: { ...details, mirror } })
          .where(and(eq(schema.matchEffect.lineId, line.id), eq(schema.matchEffect.targetId, a.obligationId), inArray(schema.matchEffect.kind, ['OBLIGATION_PAYMENT', 'OBLIGATION_CLAIM'])));
      }
    }
    return true;
  }

  private async reverseObligation(tx: Tx, scope: EffectScope, effects: (typeof schema.matchEffect.$inferSelect)[], lineId: string): Promise<void> {
    const ctx = this.ledger(tx, scope);
    for (const e of effects.filter((x) => x.kind === 'OBLIGATION_PAYMENT' || x.kind === 'OBLIGATION_CLAIM')) {
      const d = e.details as ObligationDetails;
      // Undo frees the line first, so the overview row follows only the payments that remain.
      await tx.delete(schema.matchEffect).where(eq(schema.matchEffect.id, e.id));
      await this.taxes.releaseLinePayment(ctx, scope.spId, { obligationId: e.targetId!, paymentId: e.entityId, claimed: d.claimed });
      if (d.mirror) {
        const state = await this.taxes.paidState(ctx, scope.spId, e.targetId!);
        await this.obligations.unmirrorLinePayment(tx, scope, { spId: scope.spId, mirror: d.mirror, paid: state?.paid ?? '0.00', lastStatement: state?.lastStatement ?? null });
      }
    }
    const expense = effects.find((x) => x.kind === 'EXPENSE');
    // An expense the user typed goes back to being theirs; one the line made goes with the line's decision.
    const linked = (expense?.details as { linked?: LinkedExpense } | undefined)?.linked;
    if (linked) await this.expenses.releaseFromLine(ctx, scope.spId, lineId, linked);
    else if (expense) await this.expenses.removeForStatementLine(ctx, scope.spId, lineId);
    await tx.delete(schema.matchEffect).where(eq(schema.matchEffect.lineId, lineId));
  }

  async reverse(tx: Tx, scope: EffectScope, lineId: string): Promise<void> {
    const all = await tx.select().from(schema.matchEffect).where(eq(schema.matchEffect.lineId, lineId));
    if (all.some((e) => e.kind === 'OBLIGATION_PAYMENT' || e.kind === 'OBLIGATION_CLAIM' || e.kind === 'EXPENSE')) return this.reverseObligation(tx, scope, all, lineId);
    // Income entries first: they point at the payments removed below.
    await this.stornoIncome(tx, scope, lineId);
    const refunds = all.filter((e) => e.kind === 'INCOME_REFUND');
    if (refunds.length > 0) await this.reverseRefund(tx, scope, refunds, lineId);
    const effects = all.filter((e) => e.kind !== 'INCOME_REFUND');
    if (effects.length === 0) return;
    const [line] = await tx.select({ allocations: schema.statementLine.allocations }).from(schema.statementLine).where(eq(schema.statementLine.id, lineId));
    const writtenOff = new Map(((line?.allocations ?? []) as Alloc[]).map((a) => [a.invoice_id, a.written_off ?? '0.00']));
    const invoices = [...new Set(effects.flatMap((e) => (e.targetId ? [e.targetId] : [])))];
    await tx.delete(pay).where(inArray(pay.id, effects.map((e) => e.entityId)));
    await tx.delete(schema.matchEffect).where(eq(schema.matchEffect.lineId, lineId));
    for (const id of invoices) {
      const off = writtenOff.get(id) ?? '0.00';
      if (compareMoney(off, '0.00') > 0) {
        await tx.update(i).set({ writtenOffAmount: sql`greatest(${i.writtenOffAmount} - ${off}::numeric, 0)` }).where(eq(i.id, id));
      }
      await this.recompute(tx, id, scope.actorId);
    }
  }

  /** Status, paid amount and paid date from the payments that remain (business 12.2.8). Cancelled and declined are never touched. */
  private async recompute(tx: Tx, invoiceId: string, actorId: string | null): Promise<void> {
    const [inv] = await tx.select().from(i).where(eq(i.id, invoiceId));
    if (!inv || !['ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID'].includes(inv.status)) return;
    const [sum] = await tx.select({ total: sql<string>`coalesce(sum(${pay.amount}), 0)::text`, last: sql<string | null>`max(${pay.paidOn})::text` }).from(pay).where(eq(pay.invoiceId, invoiceId));
    const paid = addMoney(sum!.total);
    const settled = compareMoney(addMoney(paid, inv.writtenOffAmount), subMoney(subMoney(inv.total, inv.creditedAmount), CENT)) >= 0;
    const status = settled ? 'PAID' : compareMoney(paid, '0.00') > 0 ? 'PARTIALLY_PAID' : inv.sentAt ? 'SENT' : 'ISSUED';
    await tx.update(i).set({
      status, paidAmount: paid, paidAt: settled ? sum!.last : null, version: sql`${i.version} + 1`, updatedAt: new Date(), updatedBy: actorId,
    }).where(and(eq(i.id, invoiceId)));
  }
}
