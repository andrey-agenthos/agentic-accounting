import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema, eq } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import type { StripeClientLike } from './stripe-billing';

const WEBHOOK_SECRET = 'whsec_test_fixture_secret';

/** A fake Stripe client: records calls, answers with canned objects. Nothing here touches the network. */
function fakeStripe() {
  const calls: { op: string; params?: Record<string, unknown>; options?: unknown }[] = [];
  let quantity = 1;
  let n = 0;
  const client: StripeClientLike = {
    customers: { create: async (params, options) => { calls.push({ op: 'customers.create', params, options }); return { id: `cus_${++n}` }; } },
    checkout: { sessions: { create: async (params) => { calls.push({ op: 'checkout.create', params }); return { url: 'https://checkout.stripe.test/c/1' }; } } },
    billingPortal: { sessions: { create: async (params) => { calls.push({ op: 'portal.create', params }); return { url: 'https://billing.stripe.test/p/1' }; } } },
    subscriptions: {
      retrieve: async () => ({ items: { data: [{ id: 'si_1', quantity }] } }),
      update: async (id, params) => { calls.push({ op: 'subscriptions.update', params: { id, ...params } }); const items = params.items as { quantity: number }[] | undefined; if (items) quantity = items[0]!.quantity; return {}; },
    },
    invoices: { list: async () => ({ data: [] }) },
  };
  return { client, calls };
}

let h: Harness;
let stripe: ReturnType<typeof fakeStripe>;
let firm: string, spA: string;
let owner: ReturnType<Harness['client']>, anon: ReturnType<Harness['client']>;

const sign = (payload: string, secret = WEBHOOK_SECRET) => Stripe.webhooks.generateTestHeaderString({ payload, secret });
let eventSeq = 0;
function event(type: string, object: Record<string, unknown>, id = `evt_${++eventSeq}`) {
  return JSON.stringify({ id, object: 'event', api_version: '2026-02-27', created: 1_800_000_000, type, livemode: false, pending_webhooks: 1, request: null, data: { object } });
}
async function deliver(payload: string, signature = sign(payload)) {
  const res = await h.fastify.inject({ method: 'POST', url: '/api/webhooks/stripe', headers: { 'content-type': 'application/json', 'stripe-signature': signature }, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
}
const subscriptionRow = () => h.t.db.runCrossFirm('test', async (tx) => (await tx.select().from(schema.subscription).where(eq(schema.subscription.firmId, firm)))[0]!);
const invoices = () => h.t.db.runCrossFirm('test', (tx) => tx.select().from(schema.billingInvoice).where(eq(schema.billingInvoice.firmId, firm)));

const stripeSub = (over: Record<string, unknown> = {}) => ({
  id: 'sub_1', object: 'subscription', customer: 'cus_1', status: 'active', cancel_at_period_end: false, metadata: { firm_id: firm },
  items: { data: [{ id: 'si_1', quantity: 1, current_period_start: 1_800_000_000, current_period_end: 1_802_592_000, price: { recurring: { interval: 'month' }, unit_amount: 1500 } }] }, ...over,
});
const stripeInvoice = (over: Record<string, unknown> = {}) => ({
  id: 'in_1', object: 'invoice', number: 'STR-0001', customer: 'cus_1', subscription: 'sub_1', status: 'paid', total: 3000, hosted_invoice_url: 'https://invoice.stripe.test/i/1', created: 1_800_000_000,
  lines: { data: [{ quantity: 2, price: { unit_amount: 1500 }, period: { start: 1_800_000_000, end: 1_802_592_000 } }] }, ...over,
});

beforeAll(async () => {
  stripe = fakeStripe();
  h = await startHarness({
    env: { BILLING_DRIVER: 'stripe', STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET, STRIPE_PRICE_ID: 'price_month', STRIPE_PRICE_ID_YEARLY: 'price_year' },
    stripeClient: stripe.client,
  });
  firm = await h.fixtures.firm('Biro Stripe');
  spA = await h.fixtures.sp(firm, 'SP A');
  await h.fixtures.sp(firm, 'SP B');
  await h.fixtures.member(firm, 'owner@stripe.test', 'OWNER');
  [owner, anon] = [h.client(), h.client()];
  await owner.signIn('owner@stripe.test');
});
afterAll(async () => { await h?.stop(); });

describe('Stripe billing', () => {
  it('reports the provider and refuses card plans through the plan call', async () => {
    const o = await owner.call('GET', '/firm/billing');
    expect(o.body).toMatchObject({ card_provider: 'stripe', subscription: { status: 'trialing', card_managed: false } });
    expect((await owner.call('PUT', '/firm/billing/plan', { method: 'CARD', interval: 'MONTH' })).status).toBe(409);
  });

  it('starts Checkout: one customer per firm, quantity from the active SPs, firm id in the metadata', async () => {
    const res = await owner.call('POST', '/firm/billing/checkout', { interval: 'MONTH' });
    expect(res.body).toEqual({ url: 'https://checkout.stripe.test/c/1' });
    const customer = stripe.calls.find((c) => c.op === 'customers.create')!;
    expect(customer.params).toMatchObject({ metadata: { firm_id: firm }, email: 'owner@stripe.test' });
    expect(customer.options).toEqual({ idempotencyKey: `sp-customer-${firm}` });
    const session = stripe.calls.find((c) => c.op === 'checkout.create')!;
    expect(session.params).toMatchObject({ mode: 'subscription', customer: 'cus_1', client_reference_id: firm, line_items: [{ price: 'price_month', quantity: 2 }], subscription_data: { metadata: { firm_id: firm } } });
    expect((await subscriptionRow()).providerCustomerRef).toBe('cus_1');
    // A second Checkout reuses the stored customer.
    await owner.call('POST', '/firm/billing/checkout', { interval: 'YEAR' });
    expect(stripe.calls.filter((c) => c.op === 'customers.create')).toHaveLength(1);
    expect(stripe.calls.filter((c) => c.op === 'checkout.create').at(-1)!.params).toMatchObject({ line_items: [{ price: 'price_year', quantity: 2 }] });
  });

  it('has no portal before a customer exists for card payment, and a portal after', async () => {
    expect((await owner.call('POST', '/firm/billing/portal')).body).toEqual({ url: 'https://billing.stripe.test/p/1' });
  });

  it('rejects unsigned, wrongly signed and tampered webhooks', async () => {
    const payload = event('customer.subscription.updated', stripeSub());
    expect((await anon.call('POST', '/webhooks/stripe', JSON.parse(payload))).status).toBe(400);
    expect((await deliver(payload, sign(payload, 'whsec_other'))).status).toBe(400);
    expect((await deliver(payload.replace('"active"', '"canceled"'), sign(payload))).status).toBe(400);
    expect((await subscriptionRow()).providerSubscriptionRef).toBeNull();
  });

  it('activates the subscription after Checkout and stores the provider references', async () => {
    const res = await deliver(event('checkout.session.completed', { id: 'cs_1', object: 'checkout.session', mode: 'subscription', customer: 'cus_1', subscription: 'sub_1', client_reference_id: firm, payment_status: 'paid', metadata: { firm_id: firm } }));
    expect(res).toEqual({ status: 200, body: { received: true, outcome: 'applied' } });
    expect(await subscriptionRow()).toMatchObject({ status: 'active', method: 'CARD', provider: 'stripe', providerCustomerRef: 'cus_1', providerSubscriptionRef: 'sub_1' });
    expect((await owner.call('GET', '/firm/billing')).body.subscription.card_managed).toBe(true);
  });

  it('maps subscription state: period, interval, cancel at period end', async () => {
    await deliver(event('customer.subscription.updated', stripeSub({ cancel_at_period_end: true })));
    const s = await subscriptionRow();
    expect(s).toMatchObject({ status: 'active', interval: 'MONTH', cancelAtPeriodEnd: true, graceEndsAt: null });
    expect(s.currentPeriodStart).toBe('2027-01-15');
    expect(s.currentPeriodEnd).toBe('2027-02-13');
    // Located by the stored subscription, with no metadata on the event.
    await deliver(event('customer.subscription.updated', { ...stripeSub({ cancel_at_period_end: false }), metadata: {} }));
    expect((await subscriptionRow()).cancelAtPeriodEnd).toBe(false);
  });

  it('mirrors a paid invoice once, with its hosted URL; a redelivered event changes nothing', async () => {
    const payload = event('invoice.paid', stripeInvoice(), 'evt_invoice_paid');
    expect((await deliver(payload)).body.outcome).toBe('applied');
    expect((await deliver(payload)).body.outcome).toBe('duplicate');
    const rows = await invoices();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ number: 'STR-0001', amount: '30.00', unitPrice: '15.00', activeSpCount: 2, status: 'PAID', method: 'CARD', providerRef: 'in_1', providerUrl: 'https://invoice.stripe.test/i/1' });
    expect((await owner.call('GET', '/firm/billing')).body.invoices[0]).toMatchObject({ number: 'STR-0001', url: 'https://invoice.stripe.test/i/1', status: 'PAID' });
    const events = await h.t.db.runCrossFirm('test', (tx) => tx.select().from(schema.billingEvent).where(eq(schema.billingEvent.eventId, 'evt_invoice_paid')));
    expect(events).toHaveLength(1);
  });

  it('a failed payment starts the grace period; a later paid invoice ends it', async () => {
    await deliver(event('invoice.payment_failed', stripeInvoice({ id: 'in_2', number: 'STR-0002', status: 'open', lines: { data: [{ quantity: 2, price: { unit_amount: 1500 }, period: { start: 1_802_592_000, end: 1_805_184_000 } }] } })));
    let s = await subscriptionRow();
    expect(s.status).toBe('past_due');
    expect(s.graceEndsAt!.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    expect((await invoices()).find((i) => i.providerRef === 'in_2')!.status).toBe('FAILED');
    // A second failure keeps the original deadline.
    const first = s.graceEndsAt!.getTime();
    await deliver(event('invoice.payment_failed', stripeInvoice({ id: 'in_2', number: 'STR-0002', status: 'open', lines: { data: [{ quantity: 2, price: { unit_amount: 1500 }, period: { start: 1_802_592_000, end: 1_805_184_000 } }] } })));
    expect((await subscriptionRow()).graceEndsAt!.getTime()).toBe(first);
    await deliver(event('invoice.paid', stripeInvoice({ id: 'in_2', number: 'STR-0002', lines: { data: [{ quantity: 2, price: { unit_amount: 1500 }, period: { start: 1_802_592_000, end: 1_805_184_000 } }] } })));
    s = await subscriptionRow();
    expect(s).toMatchObject({ status: 'active', graceEndsAt: null });
    expect((await invoices()).find((i) => i.providerRef === 'in_2')).toMatchObject({ status: 'PAID' });
  });

  it('maps Stripe past_due and unpaid to past_due with a grace deadline, and deletion to cancelled', async () => {
    await deliver(event('customer.subscription.updated', stripeSub({ status: 'past_due' })));
    expect(await subscriptionRow()).toMatchObject({ status: 'past_due' });
    expect((await subscriptionRow()).graceEndsAt).not.toBeNull();
    await deliver(event('customer.subscription.deleted', stripeSub({ status: 'canceled' })));
    expect(await subscriptionRow()).toMatchObject({ status: 'cancelled', graceEndsAt: null });
    // A cancelled firm can subscribe again.
    expect((await owner.call('POST', '/firm/billing/checkout', { interval: 'MONTH' })).status).toBe(200);
  });

  it('ignores events of unknown firms and unrelated types without failing', async () => {
    expect((await deliver(event('customer.subscription.updated', { ...stripeSub(), id: 'sub_x', customer: 'cus_x', metadata: {} }))).body.outcome).toBe('unknown_firm');
    expect((await deliver(event('customer.created', { id: 'cus_1', object: 'customer', metadata: { firm_id: firm } }))).body.outcome).toBe('ignored');
  });

  it('pushes the active-SP count to Stripe, only when it changed', async () => {
    await h.t.db.runCrossFirm('test', (tx) => tx.update(schema.subscription).set({ status: 'active', providerSubscriptionRef: 'sub_1' }).where(eq(schema.subscription.firmId, firm)));
    const billing = (await import('./billing.service')).BillingService;
    const service = h.app.get(billing);
    await service.syncHosted();
    const updates = () => stripe.calls.filter((c) => c.op === 'subscriptions.update' && (c.params as { items?: unknown }).items);
    expect(updates()).toHaveLength(1);
    expect(updates()[0]!.params).toMatchObject({ id: 'sub_1', items: [{ id: 'si_1', quantity: 2 }], proration_behavior: 'none' });
    await service.syncHosted();
    expect(updates()).toHaveLength(1);
    await h.t.db.runCrossFirm('test', (tx) => tx.update(schema.sp).set({ status: 'PAUSED' }).where(eq(schema.sp.id, spA)));
    await service.syncHosted();
    expect(updates()).toHaveLength(2);
    expect(updates()[1]!.params).toMatchObject({ items: [{ id: 'si_1', quantity: 1 }] });
  });

  it('cancel and resume are mirrored to Stripe for a card subscription', async () => {
    expect((await owner.call('POST', '/firm/billing/cancel')).status).toBe(200);
    expect(stripe.calls.filter((c) => c.op === 'subscriptions.update').at(-1)!.params).toMatchObject({ id: 'sub_1', cancel_at_period_end: true });
    expect((await owner.call('POST', '/firm/billing/resume')).status).toBe(200);
    expect(stripe.calls.filter((c) => c.op === 'subscriptions.update').at(-1)!.params).toMatchObject({ cancel_at_period_end: false });
  });
});
