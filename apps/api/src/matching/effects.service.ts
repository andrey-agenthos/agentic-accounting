import { Injectable } from '@nestjs/common';
import { and, eq, inArray, schema, sql, type Tx } from '@sp/db';
import { addMoney, compareMoney, convertAtPeg, subMoney } from '@sp/domain';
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
  async apply(tx: Tx, scope: EffectScope, lineId: string): Promise<boolean> {
    const [line] = await tx.select().from(schema.statementLine).where(eq(schema.statementLine.id, lineId));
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
      const open = subMoney(subMoney(inv.total, inv.paidAmount), inv.writtenOffAmount);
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

  async reverse(tx: Tx, scope: EffectScope, lineId: string): Promise<void> {
    const effects = await tx.select().from(schema.matchEffect).where(eq(schema.matchEffect.lineId, lineId));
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
    const settled = compareMoney(addMoney(paid, inv.writtenOffAmount), subMoney(inv.total, CENT)) >= 0;
    const status = settled ? 'PAID' : compareMoney(paid, '0.00') > 0 ? 'PARTIALLY_PAID' : inv.sentAt ? 'SENT' : 'ISSUED';
    await tx.update(i).set({
      status, paidAmount: paid, paidAt: settled ? sum!.last : null, version: sql`${i.version} + 1`, updatedAt: new Date(), updatedBy: actorId,
    }).where(and(eq(i.id, invoiceId)));
  }
}
