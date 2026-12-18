import { z } from 'zod';
import { IdSchema, MoneyStringSchema } from './common';
import { defineOperation } from './operation';

/** Subscription and billing (business 19.4): the firm pays per active SP per month; seats are unlimited (Q-T-04). */
export const SUBSCRIPTION_STATUSES = ['trialing', 'active', 'past_due', 'paused', 'cancelled'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const PAYMENT_METHODS = ['CARD', 'TRANSFER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const BILLING_INTERVALS = ['MONTH', 'YEAR'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];
export const BILLING_INVOICE_STATUSES = ['OPEN', 'PAID', 'VOID', 'FAILED'] as const;

export const BillingInvoiceSchema = z.object({
  id: IdSchema,
  number: z.string(),
  period_start: z.string(),
  period_end: z.string(),
  active_sp_count: z.number().int(),
  unit_price: MoneyStringSchema,
  amount: MoneyStringSchema,
  lines: z.array(z.object({ id: IdSchema, name: z.string() })),
  method: z.enum(PAYMENT_METHODS),
  status: z.enum(BILLING_INVOICE_STATUSES),
  due_on: z.string(),
  paid_at: z.string().nullable(),
  /** Hosted invoice page of the card provider (Stripe); null for bank-transfer invoices. */
  url: z.string().nullable(),
});
export type BillingInvoice = z.infer<typeof BillingInvoiceSchema>;

const UsageSchema = z.object({ used: z.number().int(), allowance: z.number().int() });

export const BillingOverviewSchema = z.object({
  subscription: z.object({
    status: z.enum(SUBSCRIPTION_STATUSES),
    method: z.enum(PAYMENT_METHODS).nullable(),
    interval: z.enum(BILLING_INTERVALS),
    trial_ends_at: z.string(),
    trial_days_left: z.number().int(),
    current_period_start: z.string().nullable(),
    current_period_end: z.string().nullable(),
    cancel_at_period_end: z.boolean(),
    grace_ends_at: z.string().nullable(),
    /** View and export only: no new bookings or e-mails (past the grace period, cancelled or closed). */
    read_only: z.boolean(),
    version: z.number().int(),
    /** The card subscription lives at the provider: card changes go through Checkout and the Billing Portal. */
    card_managed: z.boolean(),
  }),
  /** `stripe`: card payment starts with `billing.checkout`; `stub`: development, the plan call charges at once. */
  card_provider: z.enum(['stub', 'stripe']),
  pricing: z.object({
    currency: z.literal('BAM'),
    price_per_active_sp: MoneyStringSchema,
    yearly_discount_pct: z.string(),
    min_monthly: MoneyStringSchema,
    trial_days: z.number().int(),
    trial_max_sps: z.number().int(),
    grace_days: z.number().int(),
    transfer_due_days: z.number().int(),
  }),
  /** Active SPs x price, with the list of SPs counted (business 19.4). */
  next_charge: z.object({
    interval: z.enum(BILLING_INTERVALS),
    active_sps: z.array(z.object({ id: IdSchema, name: z.string() })),
    unit_price: MoneyStringSchema,
    amount: MoneyStringSchema,
  }),
  /** `ocr_credits` counts scanned pages (1 credit = 1 page, business 9.2); `extra` are pack pages that never expire. */
  usage: z.object({ statements: UsageSchema, ocr_credits: UsageSchema.extend({ extra: z.number().int() }), invoice_emails: UsageSchema }),
  invoices: z.array(BillingInvoiceSchema),
});
export type BillingOverview = z.infer<typeof BillingOverviewSchema>;

export const BillingPlanSchema = z.object({ method: z.enum(PAYMENT_METHODS), interval: z.enum(BILLING_INTERVALS) });
const OkSchema = z.object({ ok: z.literal(true) });

export const billingGet = defineOperation({
  name: 'billing.get', method: 'GET', path: '/firm/billing', scope: 'firm', permission: 'billing:manage',
  output: BillingOverviewSchema, read: true, errors: ['FORBIDDEN'],
});
/** Subscribes (from trial or after cancelling) or switches method and interval for the following periods. */
export const billingSetPlan = defineOperation({
  name: 'billing.set_plan', method: 'PUT', path: '/firm/billing/plan', scope: 'firm', permission: 'billing:manage',
  body: BillingPlanSchema, output: BillingOverviewSchema, read: false, allowWhenReadOnly: true,
  errors: ['VALIDATION_FAILED', 'PAYMENT_FAILED', 'FORBIDDEN'], events: ['billing.plan_set'],
});
export const billingCancel = defineOperation({
  name: 'billing.cancel', method: 'POST', path: '/firm/billing/cancel', scope: 'firm', permission: 'billing:manage',
  output: BillingOverviewSchema, read: false, allowWhenReadOnly: true, errors: ['INVALID_STATE', 'FORBIDDEN'], events: ['billing.cancelled'],
});
export const billingResume = defineOperation({
  name: 'billing.resume', method: 'POST', path: '/firm/billing/resume', scope: 'firm', permission: 'billing:manage',
  output: BillingOverviewSchema, read: false, allowWhenReadOnly: true, errors: ['INVALID_STATE', 'FORBIDDEN'], events: ['billing.resumed'],
});

const UrlSchema = z.object({ url: z.string() });
/** Starts card payment at Stripe Checkout; the browser is sent to `url`. The webhook then activates the subscription. */
export const billingCheckout = defineOperation({
  name: 'billing.checkout', method: 'POST', path: '/firm/billing/checkout', scope: 'firm', permission: 'billing:manage',
  body: z.object({ interval: z.enum(BILLING_INTERVALS) }), output: UrlSchema, read: false, allowWhenReadOnly: true,
  errors: ['VALIDATION_FAILED', 'INVALID_STATE', 'FORBIDDEN'], events: ['billing.checkout_started'],
});
/** Stripe Billing Portal: card, invoices and cancellation of a card subscription. */
export const billingPortal = defineOperation({
  name: 'billing.portal', method: 'POST', path: '/firm/billing/portal', scope: 'firm', permission: 'billing:manage',
  output: UrlSchema, read: false, allowWhenReadOnly: true, errors: ['INVALID_STATE', 'FORBIDDEN'],
});

/**
 * Provider webhook (Stripe in production; the stub provider accepts the shared secret in `x-billing-signature`).
 * `invoice_paid` is also how a platform admin marks a bank-transfer invoice paid (no admin UI in the MVP).
 */
export const BillingWebhookSchema = z.object({
  type: z.enum(['payment_succeeded', 'payment_failed', 'subscription_cancelled', 'invoice_paid']),
  firm_id: IdSchema,
  invoice_number: z.string().optional(),
});
export const billingWebhook = defineOperation({
  name: 'billing.webhook', method: 'POST', path: '/webhooks/billing', scope: 'public',
  body: BillingWebhookSchema, output: OkSchema, read: false, errors: ['FORBIDDEN', 'NOT_FOUND', 'VALIDATION_FAILED'], events: ['billing.webhook'],
});
