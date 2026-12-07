/**
 * Payment provider port (business 19.4, Q-BI-04). Production binds a Stripe adapter (Checkout, Billing Portal,
 * metered quantity, signed webhooks); development and tests bind the stub, which never moves money.
 */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export type ChargeResult = { ok: true; ref: string } | { ok: false; reason: string };

/** Card subscriptions that live at the provider (Stripe): hosted pages, quantity sync and signed webhooks. Null with the stub driver. */
export const HOSTED_BILLING = Symbol('HOSTED_BILLING');

export type HostedInvoice = {
  id: string; number: string | null; status: string; total: number; currency: string;
  periodStart: Date | null; periodEnd: Date | null; quantity: number | null; unitAmount: number | null; dueDate: Date | null; created: Date; hostedUrl: string | null;
};

export interface HostedBilling {
  /** One customer per firm; the same firm always gets the same customer (idempotent). */
  ensureCustomer(input: { firmId: string; name: string; email: string }): Promise<string>;
  createCheckout(input: { customerId: string; firmId: string; interval: 'MONTH' | 'YEAR'; quantity: number; successUrl: string; cancelUrl: string }): Promise<{ url: string }>;
  createPortal(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  /** Sets the billable quantity (active SPs); a no-op when it is already that. */
  setQuantity(subscriptionId: string, quantity: number): Promise<void>;
  setCancelAtPeriodEnd(subscriptionId: string, value: boolean): Promise<void>;
  listInvoices(customerId: string): Promise<HostedInvoice[]>;
  /** Verifies the signature over the raw body and returns the event; throws when it does not match. */
  parseWebhook(rawBody: string, signature: string | undefined): import('stripe').Stripe.Event;
}

export interface PaymentProvider {
  readonly name: string;
  /** Charges the firm's card for one invoice. Bank transfers are issued and matched by us, never charged. */
  charge(input: { firmId: string; amount: string; currency: 'BAM'; description: string }): Promise<ChargeResult>;
  /** Authenticates a webhook call (a signature check in the real adapter). */
  verifyWebhook(headers: Headers): boolean;
}
