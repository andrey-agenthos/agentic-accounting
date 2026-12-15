import Decimal from 'decimal.js';
import { calcVatMonth, depreciationMonths, yearlyDepreciation } from './books';
import { calcCumulativeTax, type RsRules } from './calculators';
import { money, type MoneyString } from './money';

/**
 * Calculators for bigger SPs and for the choice between the two categories (business 20.4). Pure functions like the
 * small-SP set: every rate and threshold comes in `rules`, read from config by the caller.
 */

const D = (v: string | number | Decimal): Decimal => new Decimal(v);
const round2 = (v: Decimal): Decimal => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const share = (part: Decimal, whole: Decimal): string => (whole.isZero() ? '0' : part.div(whole).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString());

// ── 5. Paušal or books (compare) ────────────────────────────────────────────────────────────────

export type CompareInput = { income: MoneyString; expenses: MoneyString };
export type CompareResult = {
  income: MoneyString;
  expenses: MoneyString;
  expense_share: string;
  /** Lump-sum tax on the income (02.4); null above the limit, where the small category is not available. */
  small_tax: MoneyString | null;
  small_available: boolean;
  profit: MoneyString;
  standard_rate: string;
  standard_tax: MoneyString;
  /** small − standard: positive means the books cost less tax. null when the small category is not available. */
  difference: MoneyString | null;
  better: 'SMALL' | 'STANDARD' | 'EQUAL';
  /** Recognised expenses at which both taxes are equal; above it the books cost less. null when there is none. */
  break_even_expenses: MoneyString | null;
  break_even_share: string | null;
};

/** Tax only: contributions are the same in both categories until the accountant says otherwise (Q-BK-03). */
export function compareCalculator(input: CompareInput, rules: RsRules): CompareResult {
  const income = D(input.income);
  const expenses = D(input.expenses);
  const rate = D(rules.bigger.standard_rate);
  const small = calcCumulativeTax(input.income, rules);
  const profit = Decimal.max(income.minus(expenses), 0);
  const standardTax = round2(profit.times(rate));
  const smallTax = small.tax === null ? null : D(small.tax);
  const difference = smallTax === null ? null : smallTax.minus(standardTax);
  const better = difference === null || difference.gt(0) ? 'STANDARD' : difference.lt(0) ? 'SMALL' : 'EQUAL';
  // standard = (income − e) × rate = small  ⇔  e = income − small / rate
  const breakEven = smallTax === null || rate.isZero() ? null : round2(income.minus(smallTax.div(rate)));
  const validBreakEven = breakEven !== null && breakEven.gte(0) ? breakEven : null;
  return {
    income: money(income), expenses: money(expenses), expense_share: share(expenses, income),
    small_tax: small.tax, small_available: !small.over_limit,
    profit: money(profit), standard_rate: rules.bigger.standard_rate, standard_tax: money(standardTax),
    difference: difference === null ? null : money(difference), better,
    break_even_expenses: validBreakEven === null ? null : money(validBreakEven),
    break_even_share: validBreakEven === null ? null : share(validBreakEven, income),
  };
}

// ── 6. Income tax of a bigger SP (estimate and akontacija) ──────────────────────────────────────

export type ProfitTaxInput = {
  income: MoneyString;
  /** Recognised expenses (KR column 14). */
  expenses: MoneyString;
  /** The figures cover January through this month (1-12). */
  through_month: number;
  advances_paid?: MoneyString | undefined;
};
export type ProfitTaxResult = {
  rate: string;
  profit: MoneyString;
  tax_to_date: MoneyString;
  through_month: number;
  projected_profit: MoneyString;
  projected_tax: MoneyString;
  advances_paid: MoneyString;
  /** projected tax − advances paid: positive is still to pay this year, negative is paid in advance. */
  balance: MoneyString;
  /** The balance spread over the months left; null in December. */
  suggested_advance: MoneyString | null;
  /** projected tax / 12, the default advance for next year (Q-BK-02). */
  next_year_advance: MoneyString;
};

/** 10 % (config) of income minus recognised expenses, projected linearly to December (business 26.4, "procjena"). */
export function profitTaxCalculator(input: ProfitTaxInput, rules: RsRules): ProfitTaxResult {
  const rate = D(rules.bigger.standard_rate);
  const profit = D(input.income).minus(input.expenses);
  const projected = round2(profit.times(12).div(input.through_month));
  const projectedTax = round2(Decimal.max(projected, 0).times(rate));
  const paid = D(input.advances_paid ?? '0');
  const balance = projectedTax.minus(paid);
  const left = 12 - input.through_month;
  return {
    rate: rules.bigger.standard_rate, profit: money(profit), tax_to_date: money(round2(Decimal.max(profit, 0).times(rate))),
    through_month: input.through_month, projected_profit: money(projected), projected_tax: money(projectedTax),
    advances_paid: money(paid), balance: money(balance),
    suggested_advance: left > 0 ? money(round2(Decimal.max(balance, 0).div(left))) : null,
    next_year_advance: money(round2(projectedTax.div(12))),
  };
}

// ── 7. PDV amount (net ↔ gross) ─────────────────────────────────────────────────────────────────

export type VatAmountInput = { amount: MoneyString; from: 'NET' | 'GROSS' };
export type VatAmountResult = { rate: string; net: MoneyString; vat: MoneyString; gross: MoneyString };

export function vatAmountCalculator(input: VatAmountInput, rules: RsRules): VatAmountResult {
  const rate = D(rules.bigger.pdv_rate);
  const amount = D(input.amount);
  const net = input.from === 'NET' ? round2(amount) : round2(amount.div(rate.plus(1)));
  const vat = input.from === 'NET' ? round2(net.times(rate)) : round2(amount).minus(net);
  return { rate: rules.bigger.pdv_rate, net: money(net), vat: money(vat), gross: money(net.plus(vat)) };
}

// ── 8. PDV of one month ─────────────────────────────────────────────────────────────────────────

export type VatMonthCalcInput = { output: MoneyString; input: MoneyString; adjustment?: MoneyString | undefined; credit_in?: MoneyString | undefined };
export type VatMonthCalcResult = {
  output: MoneyString; input: MoneyString; adjustment: MoneyString; credit_in: MoneyString;
  net: MoneyString; due: MoneyString; credit_out: MoneyString;
};

/** The monthly rule of 26.5.5: a positive balance is owed, a negative one carries to the next month. */
export function vatMonthCalculator(i: VatMonthCalcInput): VatMonthCalcResult {
  const adjustment = money(i.adjustment ?? '0');
  const creditIn = money(i.credit_in ?? '0');
  const r = calcVatMonth({ output: i.output, input: i.input, adjustment, creditIn });
  return { output: money(i.output), input: money(i.input), adjustment, credit_in: creditIn, net: r.net, due: r.due, credit_out: r.creditOut };
}

// ── 9. PDV threshold ────────────────────────────────────────────────────────────────────────────

export type VatThresholdInput = { collected: MoneyString; planned?: MoneyString | undefined };
type ThresholdState = { total: MoneyString; used_share: string; over: boolean; remaining: MoneyString };
export type VatThresholdResult = ThresholdState & { threshold: MoneyString; warn: boolean; after: ThresholdState | null };

/** Collected income against `bih.pdv.threshold`, as the limit calculator does for the small-SP limit (R-26.1.6). */
export function vatThresholdCalculator(input: VatThresholdInput, rules: RsRules): VatThresholdResult {
  const threshold = D(rules.bigger.pdv_threshold);
  const state = (v: Decimal): ThresholdState => ({
    total: money(v), used_share: share(v, threshold), over: v.gt(threshold), remaining: money(Decimal.max(threshold.minus(v), 0)),
  });
  const collected = D(input.collected);
  const planned = D(input.planned ?? '0');
  return {
    ...state(collected), threshold: money(threshold), warn: collected.div(threshold).gt('0.9'),
    after: planned.gt(0) ? state(collected.plus(planned)) : null,
  };
}

// ── 10. Depreciation schedule ───────────────────────────────────────────────────────────────────

export type DepreciationCalcInput = {
  value: MoneyString;
  acquired_year: number;
  acquired_month: number;
  life_years: number;
  /** Overrides 100 / life when given, e.g. "15.5". */
  rate_percent?: string | undefined;
};
export type DepreciationCalcResult = {
  rate_percent: string;
  /** Below `books.kss.small_value_limit` the item is expensed directly and kept out of the asset book (26.8). */
  small_value: boolean;
  small_value_limit: MoneyString;
  rows: { year: number; months: number; amount: MoneyString; accumulated: MoneyString; remaining: MoneyString }[];
};

/** Straight line from the month after acquisition until the value is written off (the asset-book rule of 26.8). */
export function depreciationCalculator(input: DepreciationCalcInput, rules: RsRules): DepreciationCalcResult {
  const rate = input.rate_percent !== undefined ? D(input.rate_percent) : D(100).div(input.life_years).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
  const ratePercent = rate.toString();
  const acquiredOn = `${input.acquired_year}-${String(input.acquired_month).padStart(2, '0')}-01`;
  const rows: DepreciationCalcResult['rows'] = [];
  let accumulated = D(0);
  const value = D(input.value);
  // 100 years is far past any rate the form accepts; the bound only keeps a zero rate from looping forever.
  for (let year = input.acquired_year; year < input.acquired_year + 100 && accumulated.lt(value) && rate.gt(0); year++) {
    const amount = D(yearlyDepreciation({ acquisitionValue: money(value), accumulated: money(accumulated), ratePercent, acquiredOn, disposedOn: null, year }));
    accumulated = accumulated.plus(amount);
    rows.push({
      year, months: depreciationMonths({ acquiredOn, disposedOn: null, year }), amount: money(amount),
      accumulated: money(accumulated), remaining: money(value.minus(accumulated)),
    });
  }
  return { rate_percent: ratePercent, small_value: value.lt(rules.bigger.small_value_limit), small_value_limit: money(rules.bigger.small_value_limit), rows };
}
