import Decimal from 'decimal.js';
import { money, type MoneyString } from './money';

/**
 * RS sole-proprietor calculators (business 20). Pure functions: every rate, bracket, limit and salary is passed in
 * as `RsRules` (read from config by the caller), never imported (tech spec 01 §1.3).
 */

export type CalcContributionLine = 'PIO' | 'ZO' | 'ZZ' | 'DZ';
export type ContributionActivity = 'PRIMARY' | 'SUPPLEMENTARY' | 'ADDITIONAL' | 'ADDITIONAL_EMPLOYED';

/** `rs.income_tax.brackets`: a bracket covers `from < x <= to` (the first covers `0 <= x <= to`). */
export type TaxBracket = { from: string; to: string; fixed?: string; rate?: string };

export type RsRules = {
  small_sp: { annual_limit: string };
  income_tax: { brackets: TaxBracket[] };
  contributions: {
    rates: Record<CalcContributionLine, string>;
    base_share: Record<ContributionActivity, string>;
    lines: Record<ContributionActivity, CalcContributionLine[]>;
  };
  salary: {
    /** `rs.salary.avg_gross_monthly.<YEAR>`. */
    avg_gross_monthly: Record<string, string>;
    /** `rs.salary.reference_year_offset`: tax year Y uses the salary of year Y + offset. */
    reference_year_offset: number;
  };
  /** Bigger SPs and PDV (business 20.4, 26): `rs.income_tax.standard_rate`, `bih.pdv.rate`, `bih.pdv.threshold`, `books.kss.small_value_limit`. */
  bigger: { standard_rate: string; pdv_rate: string; pdv_threshold: string; small_value_limit: string };
};

/** Thrown when a needed config value does not exist; never replaced by a fallback (business 2.1). */
export class CalcConfigMissingError extends Error {
  constructor(readonly key: string) {
    super(`CONFIG_MISSING ${key}`);
  }
}

const D = (v: string | number | Decimal): Decimal => new Decimal(v);
const round2 = (v: Decimal): Decimal => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

function maxBound(brackets: readonly TaxBracket[]): Decimal {
  return brackets.reduce((m, b) => Decimal.max(m, D(b.to)), D(0));
}

/** The bracket containing `x` (x > 0), or undefined above the last one. */
export function bracketFor(x: Decimal, brackets: readonly TaxBracket[]): TaxBracket | undefined {
  return brackets.find((b) => (D(b.from).isZero() ? x.gte(0) : x.gt(b.from)) && x.lte(b.to));
}

/**
 * Cumulative income tax on a year-to-date collected income (business 2.4 `cum(x)`). `over_limit` means the income is
 * above the last bracket: the MVP stops calculating (no wrong number), `tax` is then null.
 */
export function calcCumulativeTax(income: MoneyString, rules: Pick<RsRules, 'income_tax'>): { tax: MoneyString | null; over_limit: boolean; bracket: TaxBracket | null } {
  const x = D(income);
  if (x.lte(0)) return { tax: '0.00', over_limit: false, bracket: null };
  const bracket = bracketFor(x, rules.income_tax.brackets);
  if (!bracket) return { tax: null, over_limit: true, bracket: null };
  if (bracket.fixed !== undefined) {
    const fixed = D(bracket.fixed);
    // The first bracket is a linear ramp (2% of x up to the fixed amount); later fixed brackets are flat.
    const tax = D(bracket.from).isZero() ? round2(Decimal.min(fixed, fixed.times(x).div(bracket.to))) : round2(fixed);
    return { tax: tax.toFixed(2), over_limit: false, bracket };
  }
  return { tax: round2(x.times(bracket.rate ?? '0')).toFixed(2), over_limit: false, bracket };
}

// ── 1. Limit ────────────────────────────────────────────────────────────────────────────────────

export type LimitInput = { collected: MoneyString; planned?: MoneyString | undefined };
export type LimitResult = {
  limit: MoneyString;
  /** Share of the limit used by `collected`, 0..n (0.48 = 48 %). */
  used_share: string;
  over_limit: boolean;
  /** Above 90 % the bar turns red. */
  warn: boolean;
  remaining: MoneyString;
  tax_now: MoneyString | null;
  after: null | {
    total: MoneyString;
    used_share: string;
    over_limit: boolean;
    tax: MoneyString | null;
    extra_tax: MoneyString | null;
    remaining: MoneyString;
  };
};

export function limitCalculator(input: LimitInput, rules: RsRules): LimitResult {
  const limit = D(rules.small_sp.annual_limit);
  const collected = D(input.collected);
  const share = (v: Decimal) => v.div(limit).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString();
  const remaining = (v: Decimal) => money(Decimal.max(limit.minus(v), 0));
  const now = calcCumulativeTax(input.collected, rules);
  const result: LimitResult = {
    limit: money(limit), used_share: share(collected), over_limit: collected.gt(limit), warn: collected.div(limit).gt('0.9'),
    remaining: remaining(collected), tax_now: now.tax, after: null,
  };
  if (input.planned !== undefined && D(input.planned).gt(0)) {
    const total = collected.plus(input.planned);
    const tax = calcCumulativeTax(money(total), rules);
    result.after = {
      total: money(total), used_share: share(total), over_limit: total.gt(limit), tax: tax.tax,
      extra_tax: tax.tax !== null && now.tax !== null ? money(D(tax.tax).minus(now.tax)) : null,
      remaining: remaining(total),
    };
  }
  return result;
}

// ── 2. Contributions ────────────────────────────────────────────────────────────────────────────

export function salaryFor(year: number, rules: Pick<RsRules, 'salary'>): { reference_year: number; salary: MoneyString } {
  const reference = year + rules.salary.reference_year_offset;
  const salary = rules.salary.avg_gross_monthly[String(reference)];
  if (salary === undefined) throw new CalcConfigMissingError(`rs.salary.avg_gross_monthly.${reference}`);
  return { reference_year: reference, salary: money(salary) };
}

export type ContributionsInput = { activity: ContributionActivity; months: number; year: number };
export type ContributionsResult = {
  year: number;
  reference_year: number;
  salary: MoneyString;
  base_share: string;
  base: MoneyString;
  lines: { code: CalcContributionLine; rate: string; amount: MoneyString }[];
  monthly_total: MoneyString;
  months: number;
  total: MoneyString;
};

/** Business 2.3: `base = round2(S x share)`, each line `round2(base x rate)`, total = sum of the rounded lines. */
export function contributionsCalculator(input: ContributionsInput, rules: RsRules): ContributionsResult {
  const { reference_year, salary } = salaryFor(input.year, rules);
  const share = rules.contributions.base_share[input.activity];
  const base = round2(D(salary).times(share));
  const lines = rules.contributions.lines[input.activity].map((code) => {
    const rate = rules.contributions.rates[code];
    return { code, rate, amount: round2(base.times(rate)) };
  });
  const monthly = lines.reduce((s, l) => s.plus(l.amount), D(0));
  return {
    year: input.year, reference_year, salary, base_share: share, base: money(base),
    lines: lines.map((l) => ({ code: l.code, rate: l.rate, amount: money(l.amount) })),
    monthly_total: money(monthly), months: input.months, total: money(monthly.times(input.months)),
  };
}

// ── 3. Net (take-home, an estimate) ─────────────────────────────────────────────────────────────

export type NetInput = {
  income: MoneyString;
  /** First month of activity in the year (1-12); contributions run from here to `end_month`. */
  start_month: number;
  end_month: number;
  expenses?: MoneyString | undefined;
  activity: ContributionActivity;
  year: number;
};
export type NetResult = {
  income: MoneyString;
  tax: MoneyString | null;
  over_limit: boolean;
  contributions: MoneyString;
  contribution_months: number;
  expenses: MoneyString;
  /** null when the income is above the limit (no tax can be computed). */
  net: MoneyString | null;
  limit_share: string;
};

export function netCalculator(input: NetInput, rules: RsRules): NetResult {
  const months = Math.max(0, input.end_month - input.start_month + 1);
  const contributions = contributionsCalculator({ activity: input.activity, months, year: input.year }, rules);
  const tax = calcCumulativeTax(input.income, rules);
  const expenses = D(input.expenses ?? '0');
  return {
    income: money(input.income), tax: tax.tax, over_limit: tax.over_limit, contributions: contributions.total,
    contribution_months: months, expenses: money(expenses),
    net: tax.tax === null ? null : money(D(input.income).minus(tax.tax).minus(contributions.total).minus(expenses)),
    limit_share: D(input.income).div(rules.small_sp.annual_limit).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString(),
  };
}

// ── 4. Brackets ─────────────────────────────────────────────────────────────────────────────────

export type BracketRow = {
  from: MoneyString;
  to: MoneyString;
  kind: 'FIXED' | 'RATE';
  fixed: MoneyString | null;
  rate: string | null;
  /** Cumulative tax at the top of the bracket. */
  tax_at_top: MoneyString;
  applicable: boolean;
};
export type BracketsResult = { rows: BracketRow[]; tax: MoneyString | null; over_limit: boolean; max: MoneyString };

export function bracketsCalculator(input: { income: MoneyString }, rules: RsRules): BracketsResult {
  const x = D(input.income);
  const current = calcCumulativeTax(input.income, rules);
  const rows = rules.income_tax.brackets.map((b) => ({
    from: money(b.from), to: money(b.to),
    kind: b.fixed !== undefined ? ('FIXED' as const) : ('RATE' as const),
    fixed: b.fixed !== undefined ? money(b.fixed) : null, rate: b.rate ?? null,
    tax_at_top: calcCumulativeTax(money(b.to), rules).tax ?? '0.00',
    applicable: x.gt(0) && current.bracket === b,
  }));
  return { rows, tax: current.tax, over_limit: current.over_limit, max: money(maxBound(rules.income_tax.brackets)) };
}
