import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, schema, sql, type Tx } from '@sp/db';
import { addMoney, compareMoney, convertAtPeg, subMoney } from '@sp/domain';
import { IncomeBookService } from '../income-book/service/income-book.service';
import type { EffectScope, LineEffectsPort } from './ports';

const i = schema.invoice;
const pay = schema.invoicePayment;
const OPEN = ['ISSUED', 'SENT', 'PARTIALLY_PAID'];
/** Paid in full when what is left is at most one pfenning (business 12.2.8). */
const CENT = '0.01';

type Alloc = { invoice_id: string; amount: string; write_off?: boolean; written_off?: string };

/**
 * Effects of an applied line on invoices (business 12.1.6, 12.2.8). Every payment carries the line id under a unique
 * key, so booking is idempotent; undo removes exactly those payments and recomputes each invoice from what is left.
 * The invoices slice owns the table; this is the one place the matching slice writes it.
 */
@Injectable()
export class EffectsService implements LineEffectsPort {
  constructor(@Inject(IncomeBookService) private readonly incomeBook: IncomeBookService) {}

  /** The ledger services take a request-shaped context; a line applied by a job or a review has the same fields. */
  private ledger(tx: Tx, scope: EffectScope) {
    return { tx, firmId: scope.firmId, actor: { type: 'system' as const, id: scope.actorId }, requestId: `line-effects` };
  }

  async apply(tx: Tx, scope: EffectScope, lineId: string): Promise<boolean> {
    const [line] = await tx.select().from(schema.statementLine).where(eq(schema.statementLine.id, lineId));
    if (line?.class === 'REFUND_OUT') return this.applyRefund(tx, scope, line);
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
    }
    // The amounts actually written off are remembered on the line, for undo.
    await tx.update(schema.statementLine).set({ allocations: plan.map((p) => ({ ...p.alloc, amount: p.alloc.amount })) }).where(eq(schema.statementLine.id, lineId));
    return true;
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

  async reverse(tx: Tx, scope: EffectScope, lineId: string): Promise<void> {
    const all = await tx.select().from(schema.matchEffect).where(eq(schema.matchEffect.lineId, lineId));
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
