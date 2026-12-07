import Decimal from 'decimal.js';
import { money } from '../money';

export type Bracket = { from: number; to: number; fixed?: number; rate?: number };

/** `cum(x)` of business 02 §2.4; `undefined` when x is above the last bracket (over limit: the MVP stops, slice 22). */
export function cumulativeTax(x: string, brackets: readonly Bracket[]): string | undefined {
  const v = new Decimal(x);
  if (v.lte(0)) return '0.00';
  // A bracket covers from < x <= to, except the first, which covers 0 <= x <= to (no gap, no overlap).
  const b = brackets.find((br) => (br.from === 0 ? v.lte(br.to) : v.gt(br.from) && v.lte(br.to)));
  if (!b) return undefined;
  if (b.fixed !== undefined) {
    if (b.from === 0) return money(Decimal.min(b.fixed, new Decimal(b.fixed).times(v).div(b.to)));
    return money(b.fixed);
  }
  return money(v.times(b.rate ?? 0));
}

export type MonthlyTax = { tax: string; cum_ytd: string; cum_prev: string; bracket: Bracket } | { overLimit: true };

/** monthly_tax = max(0, round2(cum(ytd) - cum(prev))). */
export function monthlyIncomeTax(ytd: string, prev: string, brackets: readonly Bracket[]): MonthlyTax {
  const cy = cumulativeTax(ytd, brackets);
  const cp = cumulativeTax(prev, brackets);
  if (cy === undefined || cp === undefined) return { overLimit: true };
  const bracket = brackets.find((br) => (br.from === 0 ? new Decimal(ytd).lte(br.to) : new Decimal(ytd).gt(br.from) && new Decimal(ytd).lte(br.to))) ?? brackets[0]!;
  const tax = Decimal.max(0, new Decimal(cy).minus(cp));
  return { tax: money(tax), cum_ytd: cy, cum_prev: cp, bracket };
}
