/**
 * Payment provider port (business 19.4, Q-BI-04). Production binds a Stripe adapter (Checkout, Billing Portal,
 * metered quantity, signed webhooks); development and tests bind the stub, which never moves money.
 */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export type ChargeResult = { ok: true; ref: string } | { ok: false; reason: string };

export interface PaymentProvider {
  readonly name: string;
  /** Charges the firm's card for one invoice. Bank transfers are issued and matched by us, never charged. */
  charge(input: { firmId: string; amount: string; currency: 'BAM'; description: string }): Promise<ChargeResult>;
  /** Authenticates a webhook call (a signature check in the real adapter). */
  verifyWebhook(headers: Headers): boolean;
}
