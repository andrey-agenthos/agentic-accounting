import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, type BillingInterval, type BillingInvoice, type BillingOverview, type PaymentMethod, type SubscriptionStatus,
} from '@sp/contracts';
import { and, asc, desc, eq, schema, sql, type ConfigReader, type Database, type Tx } from '@sp/db';
import { money, mulMoney } from '@sp/domain';
import { CONFIG } from '../config/config.module';
import { sarajevoToday } from '../config/today';
import { recordAudit } from '../platform/audit';
import type { Env } from '../env';
import type { PublicContext, ScopedContext } from '../platform/operations';
import { DATABASE } from '../platform/tokens';
import { HOSTED_BILLING, PAYMENT_PROVIDER, type HostedBilling, type PaymentProvider } from './billing.ports';
import { mirrorInvoice, mirrorStatus, type MirrorInvoice } from './stripe-mirror';
import { addDays, addMonths, daysBetween } from './dates';
import { readOnlyReason } from './read-only';

type SubRow = typeof schema.subscription.$inferSelect;
type InvoiceRow = typeof schema.billingInvoice.$inferSelect;
type Pricing = BillingOverview['pricing'];
type SpLine = { id: string; name: string };

const SYSTEM = { type: 'system' as const, id: null };

const toInvoice = (r: InvoiceRow): BillingInvoice => ({
  id: r.id, number: r.number, period_start: r.periodStart, period_end: r.periodEnd, active_sp_count: r.activeSpCount, unit_price: r.unitPrice,
  amount: r.amount, lines: r.lines as SpLine[], method: r.method as PaymentMethod, status: r.status as BillingInvoice['status'],
  due_on: r.dueOn, paid_at: r.paidAt?.toISOString() ?? null, url: r.providerUrl,
});

/**
 * Subscription and billing (business 19.4): price per active SP, unlimited seats, trial of 14 days / 3 SPs, card via a
 * provider port or bank transfer with an invoice we issue. All amounts and limits come from `billing.*` config.
 */
@Injectable()
export class BillingService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: ConfigReader,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(HOSTED_BILLING) private readonly hosted: HostedBilling | null,
  ) {}

  pricing(today: string = sarajevoToday()): Pricing {
    const c = this.config;
    return {
      currency: 'BAM',
      price_per_active_sp: money(c.get<string>('billing.price_per_active_sp', today)),
      yearly_discount_pct: c.get<string>('billing.yearly_discount_pct', today),
      min_monthly: money(c.get<string>('billing.min_monthly', today)),
      trial_days: c.get<number>('billing.trial_days', today),
      trial_max_sps: c.get<number>('billing.trial_max_sps', today),
      grace_days: c.get<number>('billing.grace_days', today),
      transfer_due_days: c.get<number>('billing.transfer_due_days', today),
    };
  }

  /** The firm's subscription, created on first read with the trial (no card, full features). */
  async ensure(tx: Tx, firmId: string, actorId: string | null): Promise<SubRow> {
    const [existing] = await tx.select().from(schema.subscription).where(eq(schema.subscription.firmId, firmId));
    if (existing) return existing;
    const trialEndsAt = new Date(Date.now() + this.pricing().trial_days * 86_400_000);
    await tx.insert(schema.subscription).values({ firmId, trialEndsAt, createdBy: actorId, updatedBy: actorId }).onConflictDoNothing();
    const [row] = await tx.select().from(schema.subscription).where(eq(schema.subscription.firmId, firmId));
    return row!;
  }

  /** SPs counted for the next charge: those that are ACTIVE (PAUSED, DRAFT, CLOSED and ENDED are not billed). */
  async activeSps(tx: Tx): Promise<SpLine[]> {
    const rows = await tx.select({ id: schema.sp.id, name: schema.sp.name }).from(schema.sp).where(eq(schema.sp.status, 'ACTIVE')).orderBy(asc(schema.sp.name));
    return rows;
  }

  /** Amount of one period: SPs x price (x 12 less the yearly discount), never below the minimum. */
  chargeFor(count: number, interval: BillingInterval, p: Pricing): { unit: string; amount: string } {
    const monthly = Math.max(Number(mulMoney(p.price_per_active_sp, count)), Number(p.min_monthly));
    if (interval === 'MONTH') return { unit: p.price_per_active_sp, amount: money(monthly) };
    const gross = mulMoney(money(monthly), 12);
    return { unit: p.price_per_active_sp, amount: mulMoney(gross, (100 - Number(p.yearly_discount_pct)) / 100) };
  }

  async overview(ctx: ScopedContext): Promise<BillingOverview> {
    const sub = await this.ensure(ctx.tx, ctx.firmId, ctx.actor.id);
    return this.build(ctx.tx, ctx.firmId, sub);
  }

  private async build(tx: Tx, firmId: string, sub: SubRow, now: Date = new Date()): Promise<BillingOverview> {
    const p = this.pricing();
    const sps = await this.activeSps(tx);
    const charge = this.chargeFor(sps.length, sub.interval as BillingInterval, p);
    const [settings] = await tx.select({ closedAt: schema.firmSettings.closedAt }).from(schema.firmSettings).where(eq(schema.firmSettings.firmId, firmId));
    const invoices = await tx.select().from(schema.billingInvoice).where(eq(schema.billingInvoice.firmId, firmId)).orderBy(desc(schema.billingInvoice.periodStart), desc(schema.billingInvoice.createdAt));
    const monthStart = `${sarajevoToday().slice(0, 7)}-01`;
    const used = await tx.execute(sql`SELECT count(*)::int AS n FROM statement WHERE created_at >= ${monthStart}::date`);
    const emails = await tx.execute(sql`SELECT count(*)::int AS n FROM invoice_email WHERE status = 'SENT' AND sent_at >= ${monthStart}::date`);
    // Scanned pages from the credit ledger (business 9.2): this month's net SCAN - REFUND, this month's grant, and pack pages left.
    const period = monthStart.slice(0, 7);
    const ocr = await tx.execute(sql`SELECT
        coalesce(sum(-delta) FILTER (WHERE reason IN ('SCAN','REFUND') AND to_char(created_at AT TIME ZONE 'Europe/Sarajevo', 'YYYY-MM') = ${period}), 0)::int AS used,
        coalesce(sum(delta) FILTER (WHERE reason = 'PLAN_GRANT' AND period = ${period}), 0)::int AS granted,
        count(*) FILTER (WHERE reason = 'PLAN_GRANT' AND period = ${period})::int AS grants,
        greatest(coalesce(sum(delta) FILTER (WHERE bucket = 'PACK'), 0), 0)::int AS extra
      FROM credit_ledger WHERE firm_id = ${firmId}`);
    const o = ocr.rows[0] as { used: number; granted: number; grants: number; extra: number };
    const c = this.config;
    const today = sarajevoToday();
    const n = sps.length;
    return {
      subscription: {
        status: sub.status as SubscriptionStatus, method: sub.method as PaymentMethod | null, interval: sub.interval as BillingInterval,
        trial_ends_at: sub.trialEndsAt.toISOString(), trial_days_left: Math.max(0, daysBetween(now, sub.trialEndsAt)),
        current_period_start: sub.currentPeriodStart, current_period_end: sub.currentPeriodEnd, cancel_at_period_end: sub.cancelAtPeriodEnd,
        grace_ends_at: sub.graceEndsAt?.toISOString() ?? null,
        card_managed: sub.providerSubscriptionRef !== null && sub.status !== 'cancelled',
        read_only: readOnlyReason({ status: sub.status as SubscriptionStatus, trialEndsAt: sub.trialEndsAt, graceEndsAt: sub.graceEndsAt, closedAt: settings?.closedAt ?? null }, now) !== null,
        version: sub.version,
      },
      card_provider: this.hosted ? 'stripe' : 'stub',
      pricing: p,
      next_charge: { interval: sub.interval as BillingInterval, active_sps: sps, unit_price: charge.unit, amount: charge.amount },
      usage: {
        statements: { used: (used.rows[0] as { n: number }).n, allowance: n * c.get<number>('billing.per_sp.statements_per_month', today) },
        // Before the month's first scan there is no grant row yet: show what it will be.
        ocr_credits: {
          used: Number(o.used), extra: Number(o.extra),
          allowance: Number(o.grants) > 0 ? Number(o.granted) : n * c.get<number>('billing.per_sp.ocr_credits_per_month', today),
        },
        invoice_emails: { used: (emails.rows[0] as { n: number }).n, allowance: n * c.get<number>('billing.per_sp.invoice_emails_per_month', today) },
      },
      invoices: invoices.map(toInvoice),
    };
  }

  /** Trial rule (business 19.4, Q-BI-03): up to `trial_max_sps` SPs without a subscription; the next one asks to subscribe. */
  async assertCanAddSp(tx: Tx, firmId: string): Promise<void> {
    const [sub] = await tx.select({ status: schema.subscription.status }).from(schema.subscription).where(eq(schema.subscription.firmId, firmId));
    if (sub && sub.status !== 'trialing') return;
    const max = this.pricing().trial_max_sps;
    const r = await tx.execute(sql`SELECT count(*)::int AS n FROM sp WHERE status NOT IN ('ENDED','CLOSED')`);
    if ((r.rows[0] as { n: number }).n >= max) throw new AppError('TRIAL_SP_LIMIT', { max });
  }

  // ── plan changes ────────────────────────────────────────────────────────────────────────────
  async setPlan(ctx: ScopedContext, input: { method: PaymentMethod; interval: BillingInterval }): Promise<BillingOverview> {
    const sub = await this.ensure(ctx.tx, ctx.firmId, ctx.actor.id);
    const [settings] = await ctx.tx.select({ closedAt: schema.firmSettings.closedAt }).from(schema.firmSettings).where(eq(schema.firmSettings.firmId, ctx.firmId));
    if (settings?.closedAt) throw new AppError('INVALID_STATE');
    const before = { status: sub.status, method: sub.method, interval: sub.interval };
    // A card subscription at the provider is changed in the Billing Portal; a new one starts with Checkout.
    if (this.hosted && ((sub.providerSubscriptionRef && sub.status !== 'cancelled') || input.method === 'CARD')) throw new AppError('INVALID_STATE');

    if (sub.status === 'active') {
      // A switch of method or interval applies from the next period (business 19.4).
      await this.write(ctx.tx, sub, ctx.actor.id, { method: input.method, interval: input.interval, cancelAtPeriodEnd: false });
    } else {
      await this.startPeriod(ctx.tx, ctx.firmId, sub, ctx.actor.id, input, sarajevoToday());
    }
    const after = await this.get(ctx.tx, ctx.firmId);
    await recordAudit(ctx.tx, ctx, { action: 'billing.plan_set', entity: 'subscription', entityId: after.id, before, after: { status: after.status, method: after.method, interval: after.interval } });
    return this.build(ctx.tx, ctx.firmId, after);
  }

  /** Starts a billing period today: the invoice is issued and, for a card, charged at once. A declined card changes nothing. */
  private async startPeriod(
    tx: Tx, firmId: string, sub: SubRow, actorId: string | null, plan: { method: PaymentMethod; interval: BillingInterval }, start: string,
  ): Promise<void> {
    const p = this.pricing(start);
    const sps = await this.activeSps(tx);
    const charge = this.chargeFor(sps.length, plan.interval, p);
    const end = addDays(addMonths(start, plan.interval === 'YEAR' ? 12 : 1), -1);
    const number = await this.nextNumber(tx, firmId, start);
    let status: BillingInvoice['status'] = 'OPEN';
    let providerRef: string | null = null;
    if (plan.method === 'CARD') {
      const result = await this.provider.charge({ firmId, amount: charge.amount, currency: 'BAM', description: `${number} ${start}..${end}` });
      if (!result.ok) throw new AppError('PAYMENT_FAILED', { reason: result.reason });
      status = 'PAID';
      providerRef = result.ref;
    }
    await tx.insert(schema.billingInvoice).values({
      firmId, number, periodStart: start, periodEnd: end, activeSpCount: sps.length, unitPrice: charge.unit, amount: charge.amount, lines: sps,
      method: plan.method, status, dueOn: plan.method === 'CARD' ? start : addDays(start, p.transfer_due_days), paidAt: status === 'PAID' ? new Date() : null,
      providerRef, createdBy: actorId, updatedBy: actorId,
    });
    await this.write(tx, sub, actorId, {
      status: 'active', method: plan.method, interval: plan.interval, currentPeriodStart: start, currentPeriodEnd: end,
      cancelAtPeriodEnd: false, graceEndsAt: null, provider: this.provider.name,
    });
  }

  private async nextNumber(tx: Tx, firmId: string, date: string): Promise<string> {
    const year = date.slice(0, 4);
    const r = await tx.execute(sql`SELECT count(*)::int AS n FROM billing_invoice WHERE firm_id = ${firmId} AND number LIKE ${`${year}-%`}`);
    const n = (r.rows[0] as { n: number }).n + 1;
    return `${year}-${String(n).padStart(4, '0')}`;
  }

  private async get(tx: Tx, firmId: string): Promise<SubRow> {
    const [row] = await tx.select().from(schema.subscription).where(eq(schema.subscription.firmId, firmId));
    return row!;
  }

  async write(tx: Tx, sub: SubRow, actorId: string | null, values: Partial<typeof schema.subscription.$inferInsert>): Promise<void> {
    await tx.update(schema.subscription)
      .set({ ...values, version: sql`${schema.subscription.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(eq(schema.subscription.id, sub.id));
  }

  async cancel(ctx: ScopedContext): Promise<BillingOverview> {
    const sub = await this.ensure(ctx.tx, ctx.firmId, ctx.actor.id);
    if (sub.status === 'cancelled') throw new AppError('INVALID_STATE');
    if (sub.status === 'trialing') await this.write(ctx.tx, sub, ctx.actor.id, { status: 'cancelled' });
    else if (sub.cancelAtPeriodEnd) throw new AppError('INVALID_STATE');
    else {
      if (this.hosted && sub.providerSubscriptionRef) await this.hosted.setCancelAtPeriodEnd(sub.providerSubscriptionRef, true);
      await this.write(ctx.tx, sub, ctx.actor.id, { cancelAtPeriodEnd: true });
    }
    const after = await this.get(ctx.tx, ctx.firmId);
    await recordAudit(ctx.tx, ctx, { action: 'billing.cancelled', entity: 'subscription', entityId: after.id, before: { status: sub.status }, after: { status: after.status, cancel_at_period_end: after.cancelAtPeriodEnd } });
    return this.build(ctx.tx, ctx.firmId, after);
  }

  async resume(ctx: ScopedContext): Promise<BillingOverview> {
    const sub = await this.ensure(ctx.tx, ctx.firmId, ctx.actor.id);
    if (!(sub.status === 'active' && sub.cancelAtPeriodEnd)) throw new AppError('INVALID_STATE');
    if (this.hosted && sub.providerSubscriptionRef) await this.hosted.setCancelAtPeriodEnd(sub.providerSubscriptionRef, false);
    await this.write(ctx.tx, sub, ctx.actor.id, { cancelAtPeriodEnd: false });
    const after = await this.get(ctx.tx, ctx.firmId);
    await recordAudit(ctx.tx, ctx, { action: 'billing.resumed', entity: 'subscription', entityId: after.id });
    return this.build(ctx.tx, ctx.firmId, after);
  }

  /** Closing the firm cancels the subscription at period end (business 19.6). */
  async cancelForClosure(ctx: ScopedContext): Promise<void> {
    const sub = await this.ensure(ctx.tx, ctx.firmId, ctx.actor.id);
    if (sub.status === 'trialing') await this.write(ctx.tx, sub, ctx.actor.id, { status: 'cancelled' });
    else {
      if (this.hosted && sub.providerSubscriptionRef && !sub.cancelAtPeriodEnd) await this.hosted.setCancelAtPeriodEnd(sub.providerSubscriptionRef, true);
      await this.write(ctx.tx, sub, ctx.actor.id, { cancelAtPeriodEnd: true });
    }
  }

  // ── hosted card billing (Stripe) ────────────────────────────────────────────────────────────
  /** Billable quantity: the active SPs, never below what the monthly minimum charges. */
  private quantityFor(count: number, p: Pricing): number {
    return Math.max(1, count, Math.ceil(Number(p.min_monthly) / Number(p.price_per_active_sp)));
  }

  private webReturnUrl(env: Env, query: string): string {
    return `${env.WEB_ORIGINS[0]}/settings?tab=billing&${query}`;
  }

  /** The firm's provider customer, created on first use and remembered on the subscription. */
  private async customerFor(ctx: ScopedContext, sub: SubRow): Promise<string> {
    if (sub.providerCustomerRef) return sub.providerCustomerRef;
    const [firm] = await ctx.tx.select({ name: schema.firm.name }).from(schema.firm).where(eq(schema.firm.id, ctx.firmId));
    const id = await this.hosted!.ensureCustomer({ firmId: ctx.firmId, name: firm?.name ?? ctx.firmId, email: ctx.user.email });
    await this.write(ctx.tx, sub, ctx.actor.id, { providerCustomerRef: id, provider: this.provider.name });
    return id;
  }

  /** Card payment starts at Stripe Checkout; the webhook activates the subscription once it is paid. */
  async checkout(ctx: ScopedContext, input: { interval: BillingInterval }): Promise<{ url: string }> {
    if (!this.hosted) throw new AppError('INVALID_STATE');
    const sub = await this.ensure(ctx.tx, ctx.firmId, ctx.actor.id);
    const [settings] = await ctx.tx.select({ closedAt: schema.firmSettings.closedAt }).from(schema.firmSettings).where(eq(schema.firmSettings.firmId, ctx.firmId));
    if (settings?.closedAt || (sub.providerSubscriptionRef && sub.status !== 'cancelled')) throw new AppError('INVALID_STATE');
    if (input.interval === 'YEAR' && !ctx.env.STRIPE_PRICE_ID_YEARLY) throw new AppError('INVALID_STATE');
    const customerId = await this.customerFor(ctx, sub);
    const quantity = this.quantityFor((await this.activeSps(ctx.tx)).length, this.pricing());
    const session = await this.hosted.createCheckout({
      customerId, firmId: ctx.firmId, interval: input.interval, quantity,
      successUrl: this.webReturnUrl(ctx.env, 'checkout=success'), cancelUrl: this.webReturnUrl(ctx.env, 'checkout=cancelled'),
    });
    await recordAudit(ctx.tx, ctx, { action: 'billing.checkout_started', entity: 'subscription', entityId: sub.id, after: { interval: input.interval, quantity } });
    return session;
  }

  /** Billing Portal: card, invoices and cancellation of the card subscription. */
  async portal(ctx: ScopedContext): Promise<{ url: string }> {
    if (!this.hosted) throw new AppError('INVALID_STATE');
    const sub = await this.ensure(ctx.tx, ctx.firmId, ctx.actor.id);
    if (!sub.providerCustomerRef) throw new AppError('INVALID_STATE');
    return this.hosted.createPortal({ customerId: sub.providerCustomerRef, returnUrl: this.webReturnUrl(ctx.env, 'portal=returned') });
  }

  /**
   * Daily: pushes the active-SP count to every card subscription (applies from the next invoice) and mirrors recent Stripe
   * invoices, which catches webhooks that were missed. One firm failing does not stop the others.
   */
  async syncHosted(): Promise<number> {
    const hosted = this.hosted;
    if (!hosted) return 0;
    const subs = await this.db.runCrossFirm('billing provider sync', (tx) =>
      tx.select({ firmId: schema.subscription.firmId, sub: schema.subscription.providerSubscriptionRef, customer: schema.subscription.providerCustomerRef }).from(schema.subscription)
        .where(sql`${schema.subscription.providerSubscriptionRef} IS NOT NULL AND ${schema.subscription.status} IN ('active','past_due')`));
    let synced = 0;
    for (const s of subs) {
      try {
        await this.db.runInScope({ firmId: s.firmId, actor: SYSTEM }, async (tx) => {
          const p = this.pricing();
          const sps = await this.activeSps(tx);
          await hosted.setQuantity(s.sub!, this.quantityFor(sps.length, p));
          if (!s.customer) return;
          for (const inv of await hosted.listInvoices(s.customer)) {
            const status = mirrorStatus(inv.status);
            if (!status) continue;
            const m: MirrorInvoice = { id: inv.id, number: inv.number, status, total: inv.total, periodStart: inv.periodStart, periodEnd: inv.periodEnd, quantity: inv.quantity, unitAmount: inv.unitAmount, dueDate: inv.dueDate, created: inv.created, url: inv.hostedUrl };
            await mirrorInvoice(tx, s.firmId, m, sps, p.price_per_active_sp);
          }
        });
        synced++;
      } catch { /* retried at the next run; the webhook path keeps the state current meanwhile */ }
    }
    return synced;
  }

  // ── provider webhook ────────────────────────────────────────────────────────────────────────
  async webhook(ctx: PublicContext, event: { type: string; firm_id: string; invoice_number?: string | undefined }): Promise<void> {
    if (!this.provider.verifyWebhook(ctx.headers)) throw new AppError('FORBIDDEN');
    await this.db.runInScope({ firmId: event.firm_id, actor: SYSTEM }, async (tx) => {
      const [sub] = await tx.select().from(schema.subscription).where(eq(schema.subscription.firmId, event.firm_id));
      if (!sub) throw new AppError('NOT_FOUND');
      const audit = (extra: Record<string, unknown>) =>
        recordAudit(tx, { firmId: event.firm_id, actor: SYSTEM, requestId: ctx.requestId }, { action: `billing.${event.type}`, entity: 'subscription', entityId: sub.id, after: extra });
      const invoice = event.invoice_number
        ? (await tx.select().from(schema.billingInvoice).where(and(eq(schema.billingInvoice.firmId, event.firm_id), eq(schema.billingInvoice.number, event.invoice_number))))[0]
        : undefined;
      if (event.invoice_number && !invoice) throw new AppError('NOT_FOUND');

      if (event.type === 'payment_failed') {
        const grace = new Date(Date.now() + this.pricing().grace_days * 86_400_000);
        await this.write(tx, sub, null, { status: 'past_due', graceEndsAt: sub.graceEndsAt ?? grace });
        if (invoice) await tx.update(schema.billingInvoice).set({ status: 'FAILED', updatedAt: new Date() }).where(eq(schema.billingInvoice.id, invoice.id));
      } else if (event.type === 'payment_succeeded' || event.type === 'invoice_paid') {
        if (invoice) await tx.update(schema.billingInvoice).set({ status: 'PAID', paidAt: new Date(), updatedAt: new Date() }).where(eq(schema.billingInvoice.id, invoice.id));
        const open = await tx.execute(sql`SELECT count(*)::int AS n FROM billing_invoice WHERE firm_id = ${event.firm_id} AND status IN ('OPEN','FAILED') AND due_on < ${sarajevoToday()}::date`);
        if (sub.status === 'past_due' && (open.rows[0] as { n: number }).n === 0) await this.write(tx, sub, null, { status: 'active', graceEndsAt: null });
      } else if (event.type === 'subscription_cancelled') {
        await this.write(tx, sub, null, { status: 'cancelled' });
      }
      await audit({ invoice: event.invoice_number ?? null });
    });
  }

  // ── scheduled work (maintenance) ────────────────────────────────────────────────────────────
  /**
   * Rolls every subscription whose period has ended: cancelled at period end, or the next period is invoiced (card:
   * charged; a decline starts the grace period). Unpaid bank-transfer invoices past their due date start it too.
   */
  async rollPeriods(today: string = sarajevoToday()): Promise<number> {
    const firms = await this.db.runCrossFirm('billing period rollover', async (tx) => {
      const due = await tx.select({ firmId: schema.subscription.firmId }).from(schema.subscription)
        .where(sql`(${schema.subscription.status} = 'active' AND ${schema.subscription.providerSubscriptionRef} IS NULL AND ${schema.subscription.currentPeriodEnd} < ${today}::date)
          OR EXISTS (SELECT 1 FROM billing_invoice b WHERE b.firm_id = ${schema.subscription.firmId} AND b.status = 'OPEN' AND b.method = 'TRANSFER' AND b.due_on < ${today}::date AND ${schema.subscription.status} = 'active')`);
      return due.map((d) => d.firmId);
    });
    for (const firmId of firms) {
      await this.db.runInScope({ firmId, actor: SYSTEM }, async (tx) => {
        const sub = await this.get(tx, firmId);
        const ctx = { firmId, actor: SYSTEM, requestId: 'billing-job' };
        if (sub.status === 'active' && !sub.providerSubscriptionRef && sub.currentPeriodEnd && sub.currentPeriodEnd < today) {
          if (sub.cancelAtPeriodEnd) {
            await this.write(tx, sub, null, { status: 'cancelled' });
            await recordAudit(tx, ctx, { action: 'billing.ended', entity: 'subscription', entityId: sub.id });
            return;
          }
          try {
            await this.startPeriod(tx, firmId, sub, null, { method: sub.method as PaymentMethod, interval: sub.interval as BillingInterval }, addDays(sub.currentPeriodEnd, 1));
          } catch (err) {
            if (!(err instanceof AppError) || err.code !== 'PAYMENT_FAILED') throw err;
            await this.write(tx, sub, null, { status: 'past_due', graceEndsAt: new Date(Date.now() + this.pricing(today).grace_days * 86_400_000) });
            await recordAudit(tx, ctx, { action: 'billing.payment_failed', entity: 'subscription', entityId: sub.id });
            return;
          }
        }
        const [overdue] = await tx.select().from(schema.billingInvoice)
          .where(and(eq(schema.billingInvoice.firmId, firmId), eq(schema.billingInvoice.status, 'OPEN'), eq(schema.billingInvoice.method, 'TRANSFER'), sql`${schema.billingInvoice.dueOn} < ${today}::date`)).limit(1);
        if (overdue) {
          const fresh = await this.get(tx, firmId);
          if (fresh.status === 'active') {
            await this.write(tx, fresh, null, { status: 'past_due', graceEndsAt: new Date(`${addDays(overdue.dueOn, this.pricing(today).grace_days)}T00:00:00Z`) });
            await recordAudit(tx, ctx, { action: 'billing.transfer_overdue', entity: 'subscription', entityId: fresh.id, after: { invoice: overdue.number } });
          }
        }
      });
    }
    await this.syncHosted();
    return firms.length;
  }
}

