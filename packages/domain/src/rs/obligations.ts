import Decimal from 'decimal.js';
import { daysBetween } from './calendar';

export const OBLIGATION_STATES = ['UPCOMING', 'OPEN', 'DUE_SOON', 'LATE', 'PAID_PARTLY', 'PAID'] as const;
export type ObligationState = (typeof OBLIGATION_STATES)[number];
/** Payments within this many KM of the amount count as paid. */
export const PAID_TOLERANCE = '0.01';

/** Business 02 §2.5, evaluated against "today" in Europe/Sarajevo (the caller supplies it). */
export function obligationState(v: { amount: string; paid: string; due: string; monthEnd: string; today: string; dueSoonDays: number }): ObligationState {
  const amount = new Decimal(v.amount);
  const paid = new Decimal(v.paid);
  if (amount.lte(0) || paid.gte(amount.minus(PAID_TOLERANCE))) return 'PAID';
  if (paid.gt(0)) return 'PAID_PARTLY';
  if (v.today <= v.monthEnd) return 'UPCOMING';
  if (v.today > v.due) return 'LATE';
  if (daysBetween(v.today, v.due) <= v.dueSoonDays) return 'DUE_SOON';
  return 'OPEN';
}

/**
 * Overpayments roll forward month by month inside one kind (decided Q-TX-02): a payment above the amount lowers the
 * next obligations. `slots` are in period order; a slot with `frozen` keeps its amount and only produces credit.
 */
export function applyCredits(slots: readonly { calculated: string; paid: string; frozen: boolean; amount: string }[]): { amount: string; credit: string; creditFrom: number | null }[] {
  let carry = new Decimal(0);
  let from: number | null = null;
  return slots.map((s, i) => {
    if (s.frozen) {
      const over = Decimal.max(0, new Decimal(s.paid).minus(s.amount));
      if (over.gt(0)) { carry = carry.plus(over); from = i; }
      return { amount: s.amount, credit: '0.00', creditFrom: null };
    }
    const calc = new Decimal(s.calculated);
    const used = Decimal.min(carry, calc);
    carry = carry.minus(used);
    return { amount: calc.minus(used).toFixed(2), credit: used.toFixed(2), creditFrom: used.gt(0) ? from : null };
  });
}
