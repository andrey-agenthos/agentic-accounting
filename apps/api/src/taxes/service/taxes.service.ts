import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, type Breakdown, type TaxDetail, type TaxKind, type TaxRow, type TaxSummary, type TaxSyncOutput, type ListInput, type ListOutput,
} from '@sp/contracts';
import { addMoney, applyCredits, monthStart, subMoney, type Bracket, type LifecycleEvent } from '@sp/domain';
import { translate } from '@sp/messages';
import type { z } from 'zod';
import type { MarkTaxPaidSchema } from '@sp/contracts';
import { recordAudit } from '../../platform/audit';
import type { ScopedContext } from '../../platform/operations';
import { asAppError, RsConfig } from '../config/rs-config';
import { TaxClock } from '../config/clock';
import { TaxesRepository, type Clock, type ExistingObligation, type ObligationDraft } from '../repository/taxes.repository';
import { calculateYear } from './calculator';

export type TaxContext = Pick<ScopedContext, 'tx' | 'firmId' | 'actor' | 'requestId'>;

/** Data the SP must have before obligations can be calculated (business 05 step 1). */
export function missingForTaxes(sp: { registrationDate: string | null; activityType: string | null }): string[] {
  return [...(sp.registrationDate ? [] : ['registration_date']), ...(sp.activityType ? [] : ['activity_type'])];
}

@Injectable()
export class TaxesService {
  constructor(
    @Inject(TaxesRepository) private readonly repo: TaxesRepository,
    @Inject(RsConfig) private readonly config: RsConfig,
    @Inject(TaxClock) private readonly clock: TaxClock,
  ) {}

  /** The state clock of a request: today and the due-soon window valid today. */
  private clockFor(): Clock {
    const today = this.clock.today();
    try {
      return { today, dueSoonDays: this.config.asOf(today).get<number>('rs.obligations.due_soon_days') };
    } catch (e) {
      throw asAppError(e);
    }
  }

  clockNow(): Clock {
    return this.clockFor();
  }

  list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<TaxRow>> {
    return this.repo.list(ctx.tx, spId, input, this.clockFor());
  }

  async get(ctx: TaxContext, spId: string, id: string): Promise<TaxDetail> {
    const row = await this.repo.find(ctx.tx, spId, id, this.clockFor());
    if (!row) throw new AppError('NOT_FOUND');
    const payments = (await this.repo.payments(ctx.tx, id)).map(({ expenseId: _e, ...p }) => p);
    return { ...row, payments };
  }

  async summary(ctx: ScopedContext, spId: string, year: number, kind?: TaxKind): Promise<TaxSummary> {
    const clock = this.clockFor();
    const sp = await this.repo.sp(ctx.tx, spId);
    if (!sp) throw new AppError('NOT_FOUND');
    const { totals, next } = await this.repo.summary(ctx.tx, spId, year, clock, kind);
    const found = await this.repo.years(ctx.tx, spId);
    const currentYear = Number(clock.today.slice(0, 4));
    // The bracket card: collected income since 1 January against the brackets valid then.
    const income = await this.repo.monthlyIncome(ctx.tx, spId, year, { from: null, to: null });
    const ytd = [...income.values()].reduce((a, v) => addMoney(a, v), '0.00');
    let bracket: TaxSummary['bracket'] = null;
    let overLimit = false;
    try {
      const brackets = this.config.asOf(monthStart(year, 1)).get<Bracket[]>('rs.income_tax.brackets');
      const max = brackets[brackets.length - 1]!.to;
      overLimit = Number(ytd) > max;
      const b = brackets.find((x) => (x.from === 0 ? Number(ytd) <= x.to : Number(ytd) > x.from && Number(ytd) <= x.to));
      if (b) bracket = { ytd, from: b.from, to: b.to, rate: b.rate !== undefined ? String(b.rate) : null, fixed: b.fixed !== undefined ? String(b.fixed) : null };
    } catch (e) {
      throw asAppError(e);
    }
    return {
      year, years: [...new Set([currentYear, ...found])].sort((a, b) => b - a),
      owed_now: String(totals['owed_now']), paid_this_year: String(totals['paid']), total_this_year: String(totals['total']),
      next_deadline: next ? { due_date: String(next['due_date']), amount: String(next['amount']), kind: next['kind'] as TaxKind } : null,
      bracket, over_limit: overLimit, missing: missingForTaxes(sp), count: Number(totals['count']),
    };
  }

  /**
   * Creates the obligations that are missing and recalculates the unpaid ones (business 15.2). Paid obligations are
   * frozen: their `calculated_amount` still follows the inputs so the difference is shown. Overpayments roll forward
   * inside a kind (Q-TX-02). Safe to call at any time.
   */
  async sync(ctx: TaxContext, spId: string, year: number): Promise<TaxSyncOutput> {
    const sp = await this.repo.sp(ctx.tx, spId);
    if (!sp) throw new AppError('NOT_FOUND');
    const missing = missingForTaxes(sp);
    const out: TaxSyncOutput = { year, created: 0, updated: 0, frozen: 0, missing, over_limit: false };
    if (missing.length > 0 || !sp.registrationDate || !sp.activityType) return out;

    const events = await this.repo.events(ctx.tx, spId);
    const lifecycle = withInitialActivity(events, sp.registrationDate, sp.activityType as 'PRIMARY');
    const close = lifecycle.filter((e) => e.kind === 'CLOSE').map((e) => e.on).sort()[0] ?? null;
    const existing = await this.repo.existing(ctx.tx, spId, year);
    const incomeByMonth = await this.repo.monthlyIncome(ctx.tx, spId, year, { from: sp.registrationDate, to: close });

    let drafts: ObligationDraft[];
    try {
      const r = calculateYear({
        year, today: this.clock.today(), registrationDate: sp.registrationDate, events: lifecycle, incomeByMonth,
        taxMonthsWithRows: new Set(existing.filter((e) => e.kind === 'INCOME_TAX').map((e) => e.month)), config: this.config,
      });
      drafts = r.drafts;
      out.over_limit = r.overLimit;
    } catch (e) {
      throw asAppError(e);
    }

    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    for (const kind of ['CONTRIBUTIONS', 'INCOME_TAX'] as const) {
      const ofKind = drafts.filter((d) => d.kind === kind);
      const months = [...new Set([...ofKind.map((d) => d.month), ...existing.filter((e) => e.kind === kind).map((e) => e.month)])].sort((a, b) => a - b);
      const slots = months.map((m) => {
        const draft = ofKind.find((d) => d.month === m);
        const ex = existing.find((e) => e.kind === kind && e.month === m);
        return { m, draft, ex };
      });
      const credits = applyCredits(slots.map((s) => ({
        calculated: s.draft?.calculatedAmount ?? s.ex?.calculatedAmount ?? '0.00', paid: s.ex?.paidAmount ?? '0.00', frozen: s.ex?.frozen ?? false, amount: s.ex?.amount ?? '0.00',
      })));
      for (const [i, s] of slots.entries()) {
        const credit = credits[i]!;
        if (!s.draft) continue;
        if (!s.ex) {
          const id = await this.repo.insert(ctx.tx, scope, { ...s.draft, amount: credit.amount, calculatedAmount: credit.amount, creditApplied: credit.credit });
          out.created++;
          void id;
        } else if (s.ex.frozen) {
          out.frozen++;
          const net = subMoney(s.draft.calculatedAmount, s.ex.creditApplied);
          const calc = Number(net) < 0 ? '0.00' : net;
          if (calc !== s.ex.calculatedAmount) {
            await this.repo.update(ctx.tx, scope, s.ex.id, { calculatedAmount: calc });
            await this.logChange(ctx, spId, s.ex, calc, 'frozen');
            out.updated++;
          }
        } else if (changed(s.ex, s.draft, credit)) {
          await this.repo.update(ctx.tx, scope, s.ex.id, {
            amount: credit.amount, calculatedAmount: credit.amount, creditApplied: credit.credit, dueDate: s.draft.dueDate, breakdown: s.draft.breakdown, snapshot: s.draft.snapshot,
          });
          await this.logChange(ctx, spId, s.ex, credit.amount, 'unpaid');
          out.updated++;
        }
      }
    }
    if (out.created + out.updated > 0) {
      await recordAudit(ctx.tx, ctx, { action: 'tax_obligation.synced', entity: 'sp', entityId: spId, spId, after: { year, created: out.created, updated: out.updated } });
    }
    return out;
  }

  private logChange(ctx: TaxContext, spId: string, before: ExistingObligation, newAmount: string, mode: string): Promise<void> {
    return recordAudit(ctx.tx, ctx, {
      action: 'tax_obligation.recalculated', entity: 'tax_obligation', entityId: before.id, spId,
      before: { amount: before.amount, calculated_amount: before.calculatedAmount }, after: { amount: newAmount, mode },
    });
  }

  /** Manual "Označi kao plaćeno" (business 15.3): asks for date and amount; makes the expense on that date. */
  async markPaid(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof MarkTaxPaidSchema>): Promise<TaxDetail> {
    const before = await this.get(ctx, spId, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    if (Number(before.amount) <= 0) throw new AppError('INVALID_STATE');
    const amount = input.amount ?? before.remaining;
    if (Number(amount) <= 0) throw new AppError('INVALID_STATE');
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    const expenseId = await this.repo.insertExpense(ctx.tx, scope, {
      date: input.paid_on, amount, obligationId: id, klass: before.kind === 'CONTRIBUTIONS' ? 'CONTRIBUTION_PAYMENT' : 'INCOME_TAX_PAYMENT',
      title: translate('ba', before.kind === 'CONTRIBUTIONS' ? 'taxes.expense_title_contributions' : 'taxes.expense_title_income_tax', { month: String(before.period_month).padStart(2, '0'), year: before.period_year }),
    });
    const paymentId = await this.repo.addPayment(ctx.tx, scope, { obligationId: id, amount, paidOn: input.paid_on, source: 'MANUAL', expenseId });
    await this.repo.refreshPaid(ctx.tx, scope, id);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'tax_obligation.paid', entity: 'tax_obligation', entityId: id, spId, before, after: { payment_id: paymentId, amount, paid_on: input.paid_on } });
    await this.sync(ctx, spId, before.period_year);
    return this.get(ctx, spId, id);
  }

  /** A bank-detected payment is undone through its line decision (business 15.3), so only MANUAL payments go here. */
  async unmarkPaid(ctx: ScopedContext, spId: string, id: string, paymentId: string): Promise<TaxDetail> {
    const before = await this.get(ctx, spId, id);
    const payment = (await this.repo.payments(ctx.tx, id)).find((p) => p.id === paymentId);
    if (!payment) throw new AppError('NOT_FOUND');
    if (payment.source !== 'MANUAL') throw new AppError('INVALID_STATE');
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    await this.repo.removePayment(ctx.tx, paymentId);
    if (payment.expenseId) await this.repo.removeExpense(ctx.tx, payment.expenseId);
    await this.repo.refreshPaid(ctx.tx, scope, id);
    await recordAudit(ctx.tx, ctx, { action: 'tax_obligation.unpaid', entity: 'tax_obligation', entityId: id, spId, before, after: { payment_id: paymentId } });
    await this.sync(ctx, spId, before.period_year);
    return this.get(ctx, spId, id);
  }

  // ── Seams for the matching slice (business 15.3) ──────────────────────────────────────────

  /** The obligation a bank line pays: revenue code 712 → contributions, 713 → income tax, for a period. */
  async findForPeriod(ctx: TaxContext, spId: string, kind: TaxKind, year: number, month: number): Promise<{ id: string; remaining: string } | undefined> {
    const rows = await this.repo.existing(ctx.tx, spId, year);
    const row = rows.find((r) => r.kind === kind && r.month === month);
    return row ? { id: row.id, remaining: subMoney(row.amount, row.paidAmount) } : undefined;
  }

  /** Records a bank payment on an obligation. Idempotent per statement line. The expense is made by the matching slice. */
  async applyBankPayment(ctx: TaxContext, spId: string, v: { obligationId: string; amount: string; paidOn: string; statementLineId: string }): Promise<void> {
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    const existing = await this.repo.payments(ctx.tx, v.obligationId);
    if (existing.some((p) => p.statement_line_id === v.statementLineId)) return;
    await this.repo.addPayment(ctx.tx, scope, { obligationId: v.obligationId, amount: v.amount, paidOn: v.paidOn, source: 'STATEMENT', statementLineId: v.statementLineId });
    await this.repo.refreshPaid(ctx.tx, scope, v.obligationId);
    await recordAudit(ctx.tx, ctx, { action: 'tax_obligation.paid', entity: 'tax_obligation', entityId: v.obligationId, spId, after: v });
  }
}

/** The first ACTIVITY segment starts at registration when no event says otherwise. */
export function withInitialActivity(events: LifecycleEvent[], registrationDate: string, current: 'PRIMARY' | 'SUPPLEMENTARY' | 'ADDITIONAL'): LifecycleEvent[] {
  const activities = events.filter((e) => e.kind === 'ACTIVITY');
  if (activities.some((e) => e.on <= registrationDate)) return events;
  const first = activities.sort((a, b) => a.on.localeCompare(b.on))[0];
  const type = first && first.kind === 'ACTIVITY' ? first.activityType : current;
  return [{ kind: 'ACTIVITY', on: registrationDate, activityType: type }, ...events];
}

/** JSON with sorted keys: jsonb returns keys in its own order, so the plain string would differ for equal values. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

const changed = (ex: ExistingObligation, d: ObligationDraft, credit: { amount: string; credit: string }): boolean =>
  ex.amount !== credit.amount || canon(ex.breakdown) !== canon(d.breakdown);

export type { Breakdown };
