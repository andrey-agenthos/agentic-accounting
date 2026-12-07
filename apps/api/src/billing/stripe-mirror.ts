import { schema, eq, and, sql, type Tx } from '@sp/db';
import { addDays } from './dates';

type SpLine = { id: string; name: string };

/** A Stripe invoice reduced to what `billing_invoice` stores; webhook objects and `invoices.list` rows both map to it. */
export type MirrorInvoice = {
  id: string; number: string | null; status: 'OPEN' | 'PAID' | 'FAILED' | 'VOID'; total: number;
  periodStart: Date | null; periodEnd: Date | null; quantity: number | null; unitAmount: number | null; dueDate: Date | null; created: Date; url: string | null;
};

/** Integer minor units (cents) to a decimal string, without floating point. */
export function minorToMoney(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minor));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

const isoDay = (d: Date): string => d.toISOString().slice(0, 10);

/** Stripe invoice status to ours; drafts are not mirrored. */
export function mirrorStatus(stripeStatus: string): MirrorInvoice['status'] | null {
  switch (stripeStatus) {
    case 'open': return 'OPEN';
    case 'paid': return 'PAID';
    case 'void': return 'VOID';
    case 'uncollectible': return 'FAILED';
    default: return null;
  }
}

/**
 * Creates or updates the mirror of a Stripe invoice (keyed by the Stripe id). Zero-total invoices are not mirrored, and an
 * invoice whose period start collides with another invoice of the firm is skipped (the unique period index) with `false`.
 */
export async function mirrorInvoice(tx: Tx, firmId: string, inv: MirrorInvoice, sps: SpLine[], fallbackUnit: string): Promise<boolean> {
  if (inv.total <= 0 && inv.status !== 'VOID') return false;
  const [existing] = await tx.select().from(schema.billingInvoice).where(and(eq(schema.billingInvoice.firmId, firmId), eq(schema.billingInvoice.providerRef, inv.id)));
  const paidAt = inv.status === 'PAID' ? (existing?.paidAt ?? new Date()) : null;
  if (existing) {
    // A paid or voided invoice never goes back (events can arrive out of order).
    const status = existing.status === 'PAID' && inv.status !== 'VOID' ? 'PAID' : inv.status;
    await tx.update(schema.billingInvoice).set({ status, paidAt: status === 'PAID' ? (existing.paidAt ?? paidAt ?? new Date()) : null, providerUrl: inv.url ?? existing.providerUrl, updatedAt: new Date() })
      .where(eq(schema.billingInvoice.id, existing.id));
    return true;
  }
  const start = isoDay(inv.periodStart ?? inv.created);
  // Stripe's period end is the instant the next period starts; ours is the last day, inclusive.
  const end = inv.periodEnd ? addDays(isoDay(inv.periodEnd), -1) : start;
  const clash = await tx.execute(sql`SELECT 1 FROM billing_invoice WHERE firm_id = ${firmId} AND period_start = ${start}::date AND status <> 'VOID' LIMIT 1`);
  if (clash.rows.length > 0 && inv.status !== 'VOID') return false;
  await tx.insert(schema.billingInvoice).values({
    firmId, number: inv.number ?? inv.id, periodStart: start, periodEnd: end < start ? start : end, activeSpCount: inv.quantity ?? sps.length,
    unitPrice: inv.unitAmount != null ? minorToMoney(inv.unitAmount) : fallbackUnit, amount: minorToMoney(inv.total), lines: sps, method: 'CARD',
    status: inv.status, dueOn: isoDay(inv.dueDate ?? inv.created), paidAt, providerRef: inv.id, providerUrl: inv.url, createdBy: null, updatedBy: null,
  });
  return true;
}
