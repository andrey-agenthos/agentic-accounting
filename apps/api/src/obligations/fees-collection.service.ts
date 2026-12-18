import { Inject, Injectable } from '@nestjs/common';
import {
  AppError,
  type FeeCollectionRow, type FeeCollectionSummary, type FeeLedger, type FeeLedgerItem, type FeeRecordPaymentOutput, type FeeState, type ListInput, type ListOutput,
} from '@sp/contracts';
import { newId } from '@sp/db';
import { addMoney, compareMoney, subMoney } from '@sp/domain';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { FeesCollectionRepository, type CollectionParams } from './fees-collection.repository';
import { addMonths, currentMonth, todayIso } from './months';
import { ObligationsService } from './obligations.service';

const ZERO = '0.00';

/** State of one charge in the ledger (business 29.5); same rules as the list's SQL. */
function stateOf(c: { status: string; amount: string; paid_amount: string; due_date: string; statements_through: string | null }, today: string): FeeState {
  if (c.status === 'WAIVED') return 'WAIVED';
  if (c.status === 'PAID') return 'PAID';
  if (compareMoney(c.paid_amount, ZERO) > 0) return 'PAID_PARTLY';
  if (c.due_date >= today) return 'NOT_DUE';
  if (!c.statements_through || c.statements_through < c.due_date) return 'NOT_CONFIRMED';
  return 'LATE';
}
const openOf = (c: { status: string; amount: string; paid_amount: string }) => (c.status === 'OPEN' || c.status === 'PAID_PARTLY' ? subMoney(c.amount, c.paid_amount) : ZERO);

/**
 * Naplata (business 29, tech 16): who paid the firm, who owes, what comes in. Reads only; the one new write is a
 * payment split over the open charges, made of the same manual payments "Označi kao plaćeno" makes.
 */
@Injectable()
export class FeesCollectionService {
  constructor(
    @Inject(FeesCollectionRepository) private readonly repo: FeesCollectionRepository,
    @Inject(ObligationsService) private readonly obligations: ObligationsService,
  ) {}

  /** An accountant sees Naplata only while the firm allows it, and then only assigned SPs (business 29.3). */
  private async params(ctx: ScopedContext, month: string): Promise<CollectionParams> {
    if (ctx.role === 'ACCOUNTANT' && !(await this.repo.accountantsSeeCollection(ctx.tx))) throw new AppError('FORBIDDEN');
    return { month, today: todayIso(), assignedTo: ctx.role === 'ACCOUNTANT' ? ctx.user.id : undefined };
  }

  async summary(ctx: ScopedContext, month: string): Promise<FeeCollectionSummary> {
    const p = await this.params(ctx, month);
    // One transaction, one connection: the reads run one after another.
    const totals = await this.repo.totals(ctx.tx, p);
    const cash = await this.repo.cashIn(ctx.tx, p);
    const hasCharges = await this.repo.hasCharges(ctx.tx, p);
    const trendRows = await this.repo.trend(ctx.tx, p, addMonths(month, -11));
    // A month with no charge yet that is not in the past is projected from the schedules (R-29.7).
    const projected = !hasCharges && month >= currentMonth();
    const projection = projected ? await this.repo.projection(ctx.tx, p) : null;
    const dueDay = projected ? await this.repo.feeDueDay(ctx.tx) : 0;
    const trend = Array.from({ length: 12 }, (_, k) => {
      const m = addMonths(month, k - 11);
      const t = trendRows.get(m);
      return { month: m, expected: t?.expected ?? ZERO, collected: t?.collected ?? ZERO };
    });
    if (projection) trend[11] = { month, expected: projection.expected, collected: ZERO };
    return {
      month, service_month: addMonths(month, -1), projected,
      due_date: projected ? `${month}-${String(Math.min(dueDay, 28)).padStart(2, '0')}` : totals.due_date,
      expected: projection ? projection.expected : totals.expected, expected_sps: projection ? projection.sps : totals.expected_sps,
      collected: totals.collected, remaining: totals.remaining, arrears: totals.arrears, arrears_sps: totals.arrears_sps,
      owed: totals.owed, owed_sps: totals.owed_sps, cash_in: cash.amount, cash_in_count: cash.count,
      not_confirmed_sps: totals.not_confirmed_sps, no_fee_sps: totals.no_fee_sps, aging: totals.aging, trend,
    };
  }

  async list(ctx: ScopedContext, input: ListInput & { month: string }): Promise<ListOutput<FeeCollectionRow>> {
    const { month, ...list } = input;
    return this.repo.list(ctx.tx, await this.params(ctx, month), list);
  }

  async ledger(ctx: ScopedContext, spId: string): Promise<FeeLedger> {
    await this.params(ctx, currentMonth());
    const now = currentMonth();
    const head = await this.repo.spHeader(ctx.tx, spId, now);
    if (!head) throw new AppError('NOT_FOUND');
    const today = todayIso();
    const charges = await this.repo.charges(ctx.tx, spId);
    let balance = ZERO;
    let charged = ZERO;
    let paid = ZERO;
    let waived = ZERO;
    const items: FeeLedgerItem[] = charges.map((c) => {
      const open = openOf(c);
      balance = addMoney(balance, open);
      paid = addMoney(paid, c.paid_amount);
      if (c.status === 'WAIVED') waived = addMoney(waived, subMoney(c.amount, c.paid_amount));
      else charged = addMoney(charged, c.amount);
      const { status: _s, statements_through: _t, ...rest } = c;
      return { ...rest, state: stateOf(c, today), balance };
    });
    const fee = head.fee !== null && compareMoney(head.fee, ZERO) > 0 ? { amount: head.fee, from_month: await this.repo.feeFrom(ctx.tx, spId, now) } : null;
    return { sp_id: spId, sp_name: head.name, current_fee: fee, totals: { charged, paid, waived, owed: balance }, items: items.reverse() };
  }

  /**
   * "Evidentiraj uplatu" (business 29.8): the amount goes to the open charges oldest first. Each part is a manual
   * payment on its charge, exactly as "Označi kao plaćeno" makes it, so Pregled, the email and the ledger agree.
   */
  async recordPayment(ctx: ScopedContext, spId: string, input: { amount: string; paid_on: string; note?: string | undefined; preview?: boolean | undefined }): Promise<FeeRecordPaymentOutput> {
    await this.params(ctx, currentMonth());
    if (compareMoney(input.amount, ZERO) <= 0) throw new AppError('VALIDATION_FAILED', undefined, { amount: 'fees.err_amount' });
    if (input.paid_on > todayIso()) throw new AppError('VALIDATION_FAILED', undefined, { paid_on: 'fees.err_future_date' });
    const open = await this.repo.openCharges(ctx.tx, spId);
    const owed = addMoney(ZERO, ...open.map((c) => c.open));
    if (compareMoney(input.amount, owed) > 0) throw new AppError('VALIDATION_FAILED', { owed }, { amount: 'fees.err_exceeds_debt' });
    let left = addMoney(input.amount);
    const allocation: FeeRecordPaymentOutput['allocation'] = [];
    for (const c of open) {
      if (compareMoney(left, ZERO) <= 0) break;
      const part = compareMoney(left, c.open) >= 0 ? c.open : left;
      allocation.push({ obligation_id: c.id, period: c.period, amount: part, settles: compareMoney(part, c.open) >= 0 });
      left = subMoney(left, part);
    }
    const out = { allocation, owed_before: owed, owed_after: subMoney(owed, input.amount) };
    if (input.preview) return out;
    const scope = { firmId: ctx.firmId, actorId: ctx.user.id };
    const allocationId = newId();
    const versions = new Map(open.map((c) => [c.id, c.version]));
    for (const a of allocation) {
      // The charges were locked above, so the version read there is current.
      await this.obligations.markPaid(ctx, spId, a.obligation_id, { paid_on: input.paid_on, amount: a.amount, expected_version: versions.get(a.obligation_id)! }, { note: input.note?.trim() || null, allocationId });
    }
    await recordAudit(ctx.tx, ctx, { action: 'fee.payment_recorded', entity: 'sp', entityId: spId, spId, after: { amount: input.amount, paid_on: input.paid_on, allocation } });
    return out;
  }

  /** Bulk "Označi kao plaćeno": the charge due in C of each selected SP, the whole remaining amount (business 29.4.2). */
  async markPaidBulk(ctx: ScopedContext, input: { month: string; sp_ids: string[]; paid_on: string }): Promise<{ paid: number; skipped: number }> {
    const p = await this.params(ctx, input.month);
    if (input.paid_on > todayIso()) throw new AppError('VALIDATION_FAILED', undefined, { paid_on: 'fees.err_future_date' });
    const charges = await this.repo.openChargesDueIn(ctx.tx, p, input.sp_ids);
    for (const c of charges) await this.obligations.markPaid(ctx, c.sp_id, c.id, { paid_on: input.paid_on, expected_version: c.version });
    return { paid: new Set(charges.map((c) => c.sp_id)).size, skipped: input.sp_ids.length - new Set(charges.map((c) => c.sp_id)).size };
  }
}

