import { Inject, Injectable, Logger } from '@nestjs/common';
import type { BillingInterval } from '@sp/contracts';
import { and, eq, schema, sql, type Database, type Tx } from '@sp/db';
import type Stripe from 'stripe';
import { recordAudit } from '../platform/audit';
import { DATABASE } from '../platform/tokens';
import { BillingService } from './billing.service';
import { addDays } from './dates';
import { mirrorInvoice, mirrorStatus, type MirrorInvoice } from './stripe-mirror';

const SYSTEM = { type: 'system' as const, id: null };
const date = (unix: unknown): Date | null => (typeof unix === 'number' ? new Date(unix * 1000) : null);
const idOf = (v: unknown): string | null => (typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as { id?: unknown }).id === 'string' ? (v as { id: string }).id : null);

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- Stripe payloads are read defensively, field by field

/** `outcome`: what happened to the event, for the log and the tests. */
export type EventOutcome = 'applied' | 'duplicate' | 'ignored' | 'unknown_firm';

/**
 * Applies verified Stripe events to `subscription` and `billing_invoice` (business 19.4, tech spec 05). Idempotent: the event
 * id is recorded in `billing_event` in the same transaction as the change, so a redelivery changes nothing.
 */
@Injectable()
export class StripeEvents {
  private readonly log = new Logger('StripeEvents');

  constructor(@Inject(DATABASE) private readonly db: Database, @Inject(BillingService) private readonly billing: BillingService) {}

  async handle(event: Stripe.Event): Promise<EventOutcome> {
    const obj = event.data.object as unknown as Obj;
    const firmId = await this.firmOf(event.type, obj);
    if (!firmId) {
      this.log.warn(`Stripe event ${event.id} (${event.type}) has no known firm; ignored`);
      return 'unknown_firm';
    }
    return this.db.runInScope({ firmId, actor: SYSTEM }, async (tx) => {
      const seen = await tx.insert(schema.billingEvent).values({ firmId, provider: 'stripe', eventId: event.id, type: event.type }).onConflictDoNothing().returning({ id: schema.billingEvent.id });
      if (seen.length === 0) return 'duplicate' as const;
      const applied = await this.apply(tx, firmId, event, obj);
      return applied ? ('applied' as const) : ('ignored' as const);
    });
  }

  /** The firm an event belongs to: our metadata first, then the customer or subscription we stored. */
  private async firmOf(type: string, o: Obj): Promise<string | null> {
    const direct: unknown = o.metadata?.firm_id ?? (type.startsWith('checkout.session.') ? o.client_reference_id : null)
      ?? o.subscription_details?.metadata?.firm_id ?? o.parent?.subscription_details?.metadata?.firm_id;
    const customer = idOf(o.customer);
    const subscription = type.startsWith('customer.subscription.') ? (o.id as string) : idOf(o.subscription);
    return this.db.runCrossFirm('stripe webhook firm lookup', async (tx) => {
      if (typeof direct === 'string') {
        const [f] = await tx.select({ id: schema.firm.id }).from(schema.firm).where(eq(schema.firm.id, direct));
        if (f) return f.id;
      }
      const [row] = await tx.select({ firmId: schema.subscription.firmId }).from(schema.subscription)
        .where(sql`(${customer}::text IS NOT NULL AND ${schema.subscription.providerCustomerRef} = ${customer}) OR (${subscription}::text IS NOT NULL AND ${schema.subscription.providerSubscriptionRef} = ${subscription})`).limit(1);
      return row?.firmId ?? null;
    });
  }

  private async apply(tx: Tx, firmId: string, event: Stripe.Event, o: Obj): Promise<boolean> {
    const ctx = { firmId, actor: SYSTEM, requestId: `stripe:${event.id}` };
    const sub = await this.billing.ensure(tx, firmId, null);
    const audit = (extra: Record<string, unknown>) => recordAudit(tx, ctx, { action: `billing.stripe.${event.type}`, entity: 'subscription', entityId: sub.id, after: extra });

    switch (event.type) {
      case 'checkout.session.completed': {
        if (o.mode !== 'subscription') return false;
        const paid = o.payment_status === 'paid' || o.payment_status === 'no_payment_required';
        await this.billing.write(tx, sub, null, {
          providerCustomerRef: idOf(o.customer) ?? sub.providerCustomerRef, providerSubscriptionRef: idOf(o.subscription) ?? sub.providerSubscriptionRef,
          provider: 'stripe', method: 'CARD', ...(paid ? { status: 'active', graceEndsAt: null } : {}),
        });
        await audit({ subscription: idOf(o.subscription), paid });
        return true;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const status = this.statusOf(o.status);
        if (!status) return false;
        const item = o.items?.data?.[0] as Obj | undefined;
        const start = date(o.current_period_start ?? item?.current_period_start);
        const end = date(o.current_period_end ?? item?.current_period_end);
        const interval: BillingInterval = (item?.price?.recurring?.interval ?? item?.plan?.interval) === 'year' ? 'YEAR' : 'MONTH';
        const grace = status === 'past_due' ? (sub.graceEndsAt ?? new Date(Date.now() + this.billing.pricing().grace_days * 86_400_000)) : null;
        await this.billing.write(tx, sub, null, {
          status, method: 'CARD', interval, provider: 'stripe', providerCustomerRef: idOf(o.customer) ?? sub.providerCustomerRef, providerSubscriptionRef: o.id,
          currentPeriodStart: start ? start.toISOString().slice(0, 10) : sub.currentPeriodStart,
          // Stripe's period end is the start of the next period; ours is the last day of this one.
          currentPeriodEnd: end ? addDays(end.toISOString().slice(0, 10), -1) : sub.currentPeriodEnd,
          cancelAtPeriodEnd: o.cancel_at_period_end === true, graceEndsAt: grace,
        });
        await audit({ status, cancel_at_period_end: o.cancel_at_period_end === true });
        return true;
      }
      case 'customer.subscription.deleted': {
        await this.billing.write(tx, sub, null, { status: 'cancelled', cancelAtPeriodEnd: false, graceEndsAt: null });
        await audit({ status: 'cancelled' });
        return true;
      }
      case 'invoice.finalized':
      case 'invoice.paid':
      case 'invoice.payment_succeeded':
      case 'invoice.payment_failed':
      case 'invoice.voided':
      case 'invoice.marked_uncollectible': {
        const failed = event.type === 'invoice.payment_failed';
        const status = failed ? 'FAILED' : event.type === 'invoice.voided' ? 'VOID' : event.type === 'invoice.marked_uncollectible' ? 'FAILED' : mirrorStatus(o.status);
        if (!status || !o.id) return false;
        const line = o.lines?.data?.[0] as Obj | undefined;
        const m: MirrorInvoice = {
          id: o.id, number: o.number ?? null, status, total: Number(o.total ?? 0), periodStart: date(line?.period?.start ?? o.period_start), periodEnd: date(line?.period?.end ?? o.period_end),
          quantity: typeof line?.quantity === 'number' ? line.quantity : null, unitAmount: typeof line?.price?.unit_amount === 'number' ? line.price.unit_amount : null,
          dueDate: date(o.due_date), created: date(o.created) ?? new Date(), url: o.hosted_invoice_url ?? null,
        };
        const sps = await this.billing.activeSps(tx);
        await mirrorInvoice(tx, firmId, m, sps, this.billing.pricing().price_per_active_sp);
        if (failed) {
          // Payment failed: banners for the grace period, read-only after it (business 19.4).
          if (sub.status === 'active' || sub.status === 'past_due') {
            await this.billing.write(tx, sub, null, { status: 'past_due', graceEndsAt: sub.graceEndsAt ?? new Date(Date.now() + this.billing.pricing().grace_days * 86_400_000) });
          }
        } else if (status === 'PAID' && sub.status === 'past_due') {
          const open = await tx.select({ id: schema.billingInvoice.id }).from(schema.billingInvoice)
            .where(and(eq(schema.billingInvoice.firmId, firmId), sql`(${schema.billingInvoice.status} = 'FAILED' OR (${schema.billingInvoice.status} = 'OPEN' AND ${schema.billingInvoice.dueOn} < ${new Date().toISOString().slice(0, 10)}::date))`)).limit(1);
          if (open.length === 0) await this.billing.write(tx, sub, null, { status: 'active', graceEndsAt: null });
        }
        await audit({ invoice: o.id, status });
        return true;
      }
      default:
        return false;
    }
  }

  /** Stripe subscription status to ours. A subscription still being set up (`incomplete`) changes nothing. */
  private statusOf(s: string): 'active' | 'past_due' | 'paused' | 'cancelled' | null {
    switch (s) {
      case 'active': case 'trialing': return 'active';
      case 'past_due': case 'unpaid': return 'past_due';
      case 'paused': return 'paused';
      case 'canceled': case 'incomplete_expired': return 'cancelled';
      default: return null;
    }
  }
}
