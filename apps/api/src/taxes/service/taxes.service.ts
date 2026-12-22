import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AppError, type Breakdown, type TaxAdvance, type TaxDetail, type TaxKind, type TaxRow, type TaxSummary, type TaxSyncOutput, type ListInput, type ListOutput,
} from '@sp/contracts';
import { sql, type Tx } from '@sp/db';
import { addMoney, applyCredits, monthStart, parseMoneyInput, subMoney, type Bracket, type LifecycleEvent } from '@sp/domain';
import { krSource } from '../../books/books.sql';
import { translate } from '@sp/messages';
import type { z } from 'zod';
import type { MarkTaxPaidSchema } from '@sp/contracts';
import { lockAuditChain, recordAudit } from '../../platform/audit';
import type { ScopedContext } from '../../platform/operations';
import { asAppError, RsConfig } from '../config/rs-config';
import { TaxClock } from '../config/clock';
import { TaxesRepository, type Clock, type ExistingObligation, type ObligationDraft } from '../repository/taxes.repository';
import { advanceFor, calculateYear } from './calculator';

export type TaxContext = Pick<ScopedContext, 'tx' | 'firmId' | 'actor' | 'requestId'>;

/** Data the SP must have before obligations can be calculated (business 05 step 1). */
export function missingForTaxes(sp: { registrationDate: string | null; activityType: string | null }): string[] {
  return [...(sp.registrationDate ? [] : ['registration_date']), ...(sp.activityType ? [] : ['activity_type'])];
}

@Injectable()
export class TaxesService {
  private readonly log = new Logger('TaxesService');
  private readonly listeners: ((ctx: TaxContext, spId: string) => Promise<void>)[] = [];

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
      bracket: sp.taxRegime === 'STANDARD' ? null : bracket, over_limit: sp.taxRegime === 'STANDARD' ? false : overLimit,
      missing: missingForTaxes(sp), count: Number(totals['count']),
      standard: sp.taxRegime === 'STANDARD' ? await this.standardSummary(ctx, spId, year, clock.today) : null,
    };
  }

  /** The akontacija in force and the year's estimate of a bigger SP (business 26.4). */
  private async standardSummary(ctx: ScopedContext, spId: string, year: number, today: string): Promise<NonNullable<TaxSummary['standard']>> {
    const to = today.slice(0, 4) === String(year) ? today : `${year}-12-31`;
    const cfg = this.config.asOf(to);
    let rate: string;
    let defaults: Record<string, string>;
    try {
      rate = cfg.get<string>('rs.income_tax.standard_rate');
      defaults = cfg.get<Record<string, string>>('books.kr.system_defaults');
    } catch (e) {
      throw asAppError(e);
    }
    const { income, recognized } = await this.repo.standardYtd(ctx.tx, spId, year, to, krSource(spId, defaults));
    const base = subMoney(income, recognized);
    const estimate = Number(base) > 0 ? (Math.round(Number(base) * Number(rate) * 100) / 100).toFixed(2) : '0.00';
    const adv = advanceFor((await this.repo.advances(ctx.tx, spId)).map((a) => ({ validFromMonth: a.valid_from_month, amount: a.amount, note: a.note })), to.slice(0, 7));
    const total = await ctx.tx.execute(sql`
      SELECT coalesce(sum(amount), 0)::numeric(14,2)::text AS t FROM tax_obligation
      WHERE sp_id = ${spId} AND kind = 'INCOME_TAX' AND period_year = ${year} AND breakdown->>'kind' = 'INCOME_TAX_ADVANCE'`);
    return {
      advance: adv?.amount ?? null, advance_from: adv?.validFromMonth ?? null, income, recognized_expenses: recognized, rate,
      estimate, advances_total: String((total.rows[0] as { t: string }).t),
    };
  }

  /* ---------- Akontacija schedule (business 26.4) ---------- */

  async advances(ctx: TaxContext, spId: string): Promise<{ items: TaxAdvance[] }> {
    return { items: await this.repo.advances(ctx.tx, spId) };
  }

  /** Sets the advance from a month and recalculates that year through the current one. Only for a bigger SP. */
  async setAdvance(ctx: TaxContext, spId: string, input: { valid_from_month: string; amount: string; note?: string | undefined }): Promise<{ items: TaxAdvance[] }> {
    const sp = await this.repo.sp(ctx.tx, spId);
    if (!sp) throw new AppError('NOT_FOUND');
    if (sp.taxRegime !== 'STANDARD') throw new AppError('INVALID_STATE');
    const amount = parseMoneyInput(input.amount);
    if (!amount) throw new AppError('VALIDATION_FAILED', undefined, { amount: 'settings.err_money' });
    const note = input.note && input.note.trim() ? input.note.trim() : null;
    await this.repo.upsertAdvance(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, { validFromMonth: input.valid_from_month, amount, note });
    await recordAudit(ctx.tx, ctx, { action: 'tax_advance.set', entity: 'sp', entityId: spId, spId, after: { valid_from_month: input.valid_from_month, amount, note } });
    await this.resyncFrom(ctx, spId, Number(input.valid_from_month.slice(0, 4)));
    return this.advances(ctx, spId);
  }

  async deleteAdvance(ctx: TaxContext, spId: string, id: string): Promise<{ items: TaxAdvance[] }> {
    const gone = await this.repo.deleteAdvance(ctx.tx, spId, id);
    if (!gone) throw new AppError('NOT_FOUND');
    await recordAudit(ctx.tx, ctx, { action: 'tax_advance.deleted', entity: 'sp', entityId: spId, spId, before: { valid_from_month: gone.validFromMonth } });
    await this.resyncFrom(ctx, spId, Number(gone.validFromMonth.slice(0, 4)));
    return this.advances(ctx, spId);
  }

  private async resyncFrom(ctx: TaxContext, spId: string, fromYear: number): Promise<void> {
    const thisYear = Number(this.clock.today().slice(0, 4));
    for (let y = fromYear; y <= thisYear; y++) await this.recalculate(ctx, spId, y);
  }

  /** The matching slice listens here: payments that came in before an obligation existed are looked at again (business 12.1.7). */
  onRecalculated(fn: (ctx: TaxContext, spId: string) => Promise<void>): void {
    this.listeners.push(fn);
  }

  /** `sync` on its own account (the button, the monthly run, a new advance): whoever waits for obligations is told. */
  async recalculate(ctx: TaxContext, spId: string, year: number): Promise<TaxSyncOutput> {
    const out = await this.sync(ctx, spId, year);
    if (out.created + out.updated > 0) for (const fn of this.listeners) await fn(ctx, spId);
    return out;
  }

  /**
   * `sync` around a bank import, which must not fail because a year has no legal configuration: such a year is skipped
   * and logged. Returns whether any obligation was created or changed; the caller decides what follows.
   */
  async ensureYears(ctx: TaxContext, spId: string, years: readonly number[]): Promise<boolean> {
    let changed = false;
    for (const year of [...new Set(years)].sort((a, b) => a - b)) {
      try {
        const out = await ctx.tx.transaction((inner) => this.sync({ ...ctx, tx: inner as unknown as Tx }, spId, year));
        if (out.created + out.updated > 0) changed = true;
      } catch (e) {
        if (!(e instanceof AppError) || e.code !== 'CONFIG_MISSING') throw e;
        this.log.warn(`obligations of ${year} for SP ${spId} skipped: no legal configuration (${JSON.stringify(e.params ?? null)})`);
      }
    }
    return changed;
  }

  /** The SP got the data its calculation was waiting for (business 05 step 1): every year with bank lines or income, and this one. */
  async recalculateAll(ctx: TaxContext, spId: string): Promise<void> {
    const thisYear = Number(this.clock.today().slice(0, 4));
    const years = (await this.repo.activeYears(ctx.tx, spId)).filter((y) => y <= thisYear);
    if (await this.ensureYears(ctx, spId, [...years, thisYear])) for (const fn of this.listeners) await fn(ctx, spId);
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
    let existing = await this.repo.existing(ctx.tx, spId, year);
    const incomeByMonth = await this.repo.monthlyIncome(ctx.tx, spId, year, { from: sp.registrationDate, to: close });
    const regimeByMonth = await this.repo.regimeByMonth(ctx.tx, spId, year);
    const advances = [...regimeByMonth.values()].includes('STANDARD')
      ? (await this.repo.advances(ctx.tx, spId)).map((a) => ({ validFromMonth: a.valid_from_month, amount: a.amount, note: a.note }))
      : [];

    let drafts: ObligationDraft[];
    try {
      const r = calculateYear({
        year, today: this.clock.today(), registrationDate: sp.registrationDate, events: lifecycle, incomeByMonth,
        taxMonthsWithRows: new Set(existing.filter((e) => e.kind === 'INCOME_TAX').map((e) => e.month)), config: this.config,
        regimeByMonth, advances,
      });
      drafts = r.drafts;
      out.over_limit = r.overLimit;
    } catch (e) {
      throw asAppError(e);
    }

    // Two imports at once must not create the same month twice. The audit chain's lock is the one every writer of the firm
    // takes in the end; taking it first keeps the order the same for all of them.
    if (drafts.some((d) => !existing.some((e) => e.kind === d.kind && e.month === d.month))) {
      await lockAuditChain(ctx.tx, ctx.firmId);
      existing = await this.repo.existing(ctx.tx, spId, year);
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

  /**
   * A bank line pays an obligation (business 15.3): a STATEMENT payment on the bank date, linked to the line's expense.
   * Idempotent per line. Returns the payment id, or undefined when the obligation no longer exists. An amount above
   * what is open is an overpayment: the excess becomes credit on the next month of the kind (Q-TX-02) through `sync`.
   */
  async payFromLine(ctx: TaxContext, spId: string, v: { obligationId: string; amount: string; paidOn: string; statementLineId: string; expenseId: string | null }): Promise<string | undefined> {
    const obligation = await this.repo.lockObligation(ctx.tx, spId, v.obligationId);
    if (!obligation || Number(v.amount) <= 0) return undefined;
    const existing = (await this.repo.payments(ctx.tx, v.obligationId)).find((p) => p.statement_line_id === v.statementLineId);
    if (existing) return existing.id;
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    const id = await this.repo.addPayment(ctx.tx, scope, { obligationId: v.obligationId, amount: v.amount, paidOn: v.paidOn, source: 'STATEMENT', statementLineId: v.statementLineId, expenseId: v.expenseId });
    await this.repo.refreshPaid(ctx.tx, scope, v.obligationId);
    await recordAudit(ctx.tx, ctx, { action: 'tax_obligation.paid', entity: 'tax_obligation', entityId: v.obligationId, spId, after: { payment_id: id, amount: v.amount, paid_on: v.paidOn, statement_line_id: v.statementLineId } });
    await this.sync(ctx, spId, obligation.year);
    return id;
  }

  /**
   * A bank line takes over a manual payment of the same amount (business 12.3.2 item 6): the payment becomes a STATEMENT
   * one dated on the bank date, and its expense moves to that date and links the line, so nothing is booked twice.
   * Returns what undo puts back, or undefined when no such manual payment exists any more.
   */
  async claimManualPayment(ctx: TaxContext, spId: string, v: { obligationId: string; amount: string; paidOn: string; statementLineId: string }): Promise<ClaimedPayment | undefined> {
    const obligation = await this.repo.lockObligation(ctx.tx, spId, v.obligationId);
    if (!obligation) return undefined;
    const manual = (await this.repo.payments(ctx.tx, v.obligationId))
      .find((p) => p.source === 'MANUAL' && !p.statement_line_id && Math.abs(Number(p.amount) - Number(v.amount)) <= 0.01);
    if (!manual) return undefined;
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    const expenseDate = manual.expenseId ? await this.repo.expenseDate(ctx.tx, manual.expenseId) : null;
    await this.repo.relinkPayment(ctx.tx, scope, manual.id, { source: 'STATEMENT', paidOn: v.paidOn, statementLineId: v.statementLineId });
    if (manual.expenseId) await this.repo.relinkExpense(ctx.tx, scope, manual.expenseId, { date: v.paidOn, statementLineId: v.statementLineId, source: 'STATEMENT' });
    await this.repo.refreshPaid(ctx.tx, scope, v.obligationId);
    await recordAudit(ctx.tx, ctx, { action: 'tax_obligation.payment_claimed', entity: 'tax_obligation', entityId: v.obligationId, spId, before: { payment_id: manual.id, paid_on: manual.paid_on }, after: { paid_on: v.paidOn, statement_line_id: v.statementLineId } });
    return { paymentId: manual.id, paidOn: manual.paid_on, expenseId: manual.expenseId, expenseDate };
  }

  /** Undoes `payFromLine` (the payment goes) or `claimManualPayment` (the manual payment and its expense come back as they were). */
  async releaseLinePayment(ctx: TaxContext, spId: string, v: { obligationId: string; paymentId: string; claimed?: ClaimedPayment | undefined }): Promise<void> {
    const obligation = await this.repo.lockObligation(ctx.tx, spId, v.obligationId);
    if (!obligation) return;
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    if (v.claimed) {
      await this.repo.relinkPayment(ctx.tx, scope, v.paymentId, { source: 'MANUAL', paidOn: v.claimed.paidOn, statementLineId: null });
      if (v.claimed.expenseId && v.claimed.expenseDate) await this.repo.relinkExpense(ctx.tx, scope, v.claimed.expenseId, { date: v.claimed.expenseDate, statementLineId: null, source: 'MANUAL' });
    } else {
      await this.repo.removePayment(ctx.tx, v.paymentId);
    }
    await this.repo.refreshPaid(ctx.tx, scope, v.obligationId);
    await recordAudit(ctx.tx, ctx, { action: 'tax_obligation.line_payment_undone', entity: 'tax_obligation', entityId: v.obligationId, spId, after: { payment_id: v.paymentId, claimed: !!v.claimed } });
    await this.sync(ctx, spId, obligation.year);
  }

  /** What the monthly overview row of an obligation mirrors (business 8, 15.3): paid so far and the last bank payment. */
  async paidState(ctx: TaxContext, spId: string, obligationId: string): Promise<{ paid: string; lastStatement: { paidOn: string; lineId: string } | null } | undefined> {
    if (!(await this.repo.lockObligation(ctx.tx, spId, obligationId))) return undefined;
    const payments = await this.repo.payments(ctx.tx, obligationId);
    const paid = addMoney(...payments.map((p) => p.amount));
    const last = payments.filter((p) => p.source === 'STATEMENT' && p.statement_line_id).at(-1);
    return { paid, lastStatement: last ? { paidOn: last.paid_on, lineId: last.statement_line_id! } : null };
  }
}

/** A manual payment a bank line took over, as it was before (for undo). */
export type ClaimedPayment = { paymentId: string; paidOn: string; expenseId: string | null; expenseDate: string | null };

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
