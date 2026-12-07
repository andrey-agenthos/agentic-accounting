import Stripe from 'stripe';
import type { Env } from '../env';
import type { ChargeResult, HostedBilling, HostedInvoice, PaymentProvider } from './billing.ports';

/** The slice of the Stripe SDK the adapter uses; tests pass a fake with this shape, production the real client. */
export interface StripeClientLike {
  customers: { create(params: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<{ id: string }> };
  checkout: { sessions: { create(params: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<{ url: string | null }> } };
  billingPortal: { sessions: { create(params: Record<string, unknown>): Promise<{ url: string }> } };
  subscriptions: {
    retrieve(id: string): Promise<{ items: { data: { id: string; quantity?: number | null }[] }; cancel_at_period_end?: boolean }>;
    update(id: string, params: Record<string, unknown>): Promise<unknown>;
  };
  invoices: { list(params: Record<string, unknown>): Promise<{ data: Record<string, unknown>[] }> };
}

export function createStripeClient(env: Pick<Env, 'STRIPE_SECRET_KEY'>): StripeClientLike {
  return new Stripe(env.STRIPE_SECRET_KEY!, { maxNetworkRetries: 2, appInfo: { name: 'sp-bookkeeping' } }) as unknown as StripeClientLike;
}

const toDate = (unix: unknown): Date | null => (typeof unix === 'number' ? new Date(unix * 1000) : null);

/**
 * Stripe adapter (business 19.4, tech spec 05): customer per firm, Checkout for card subscriptions, Billing Portal, the
 * billable quantity, invoice listing and webhook verification. Card payment itself is Stripe's; `charge` is never used.
 */
export class StripeBilling implements PaymentProvider, HostedBilling {
  readonly name = 'stripe';

  constructor(private readonly client: StripeClientLike, private readonly env: Pick<Env, 'STRIPE_WEBHOOK_SECRET' | 'STRIPE_PRICE_ID' | 'STRIPE_PRICE_ID_YEARLY'>) {}

  async charge(): Promise<ChargeResult> {
    return { ok: false, reason: 'card_requires_checkout' };
  }

  /** The stub's shared-secret webhook is not accepted with Stripe; its events arrive signed at `/api/webhooks/stripe`. */
  verifyWebhook(): boolean {
    return false;
  }

  async ensureCustomer(input: { firmId: string; name: string; email: string }): Promise<string> {
    const c = await this.client.customers.create(
      { name: input.name, email: input.email, metadata: { firm_id: input.firmId } },
      { idempotencyKey: `sp-customer-${input.firmId}` },
    );
    return c.id;
  }

  async createCheckout(input: { customerId: string; firmId: string; interval: 'MONTH' | 'YEAR'; quantity: number; successUrl: string; cancelUrl: string }): Promise<{ url: string }> {
    const price = input.interval === 'YEAR' ? this.env.STRIPE_PRICE_ID_YEARLY : this.env.STRIPE_PRICE_ID;
    if (!price) throw new Error('No Stripe price configured for this interval');
    const s = await this.client.checkout.sessions.create({
      mode: 'subscription',
      customer: input.customerId,
      client_reference_id: input.firmId,
      line_items: [{ price, quantity: Math.max(1, input.quantity) }],
      subscription_data: { metadata: { firm_id: input.firmId } },
      metadata: { firm_id: input.firmId },
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      allow_promotion_codes: false,
    });
    if (!s.url) throw new Error('Stripe returned no Checkout URL');
    return { url: s.url };
  }

  async createPortal(input: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
    const s = await this.client.billingPortal.sessions.create({ customer: input.customerId, return_url: input.returnUrl });
    return { url: s.url };
  }

  async setQuantity(subscriptionId: string, quantity: number): Promise<void> {
    const sub = await this.client.subscriptions.retrieve(subscriptionId);
    const item = sub.items.data[0];
    const target = Math.max(1, quantity);
    if (!item || item.quantity === target) return;
    // Mid-period changes are not prorated: the new count applies from the next invoice.
    await this.client.subscriptions.update(subscriptionId, { items: [{ id: item.id, quantity: target }], proration_behavior: 'none' });
  }

  async setCancelAtPeriodEnd(subscriptionId: string, value: boolean): Promise<void> {
    await this.client.subscriptions.update(subscriptionId, { cancel_at_period_end: value });
  }

  async listInvoices(customerId: string): Promise<HostedInvoice[]> {
    const page = await this.client.invoices.list({ customer: customerId, limit: 24 });
    return page.data.map((i) => {
      const line = ((i.lines as { data?: Record<string, unknown>[] } | undefined)?.data ?? [])[0];
      const period = line?.period as { start?: number; end?: number } | undefined;
      const price = line?.price as { unit_amount?: number | null } | undefined;
      return {
        id: String(i.id), number: (i.number as string | null) ?? null, status: String(i.status), total: Number(i.total ?? 0), currency: String(i.currency ?? ''),
        periodStart: toDate(period?.start ?? i.period_start), periodEnd: toDate(period?.end ?? i.period_end),
        quantity: typeof line?.quantity === 'number' ? line.quantity : null, unitAmount: price?.unit_amount ?? null,
        dueDate: toDate(i.due_date), created: toDate(i.created) ?? new Date(), hostedUrl: (i.hosted_invoice_url as string | null) ?? null,
      };
    });
  }

  parseWebhook(rawBody: string, signature: string | undefined): Stripe.Event {
    if (!signature) throw new Error('Missing Stripe-Signature header');
    return Stripe.webhooks.constructEvent(rawBody, signature, this.env.STRIPE_WEBHOOK_SECRET!);
  }
}
