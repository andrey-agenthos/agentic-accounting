import Decimal from 'decimal.js';
import { daysInMonth } from './calendar';
import type { ConfigReader } from './config';
import type { Segment } from './segments';
import { money } from '../money';

export const CONTRIBUTION_LINES = ['PIO', 'ZO', 'ZZ', 'DZ'] as const;
export type ContributionLine = (typeof CONTRIBUTION_LINES)[number];
/** The rule set key of a segment: ADDITIONAL with an employed owner has its own share and no lines (Q-RS-04). */
export type RuleActivity = 'PRIMARY' | 'SUPPLEMENTARY' | 'ADDITIONAL' | 'ADDITIONAL_EMPLOYED';

export type ContributionRules = {
  rates: Record<ContributionLine, string>;
  baseShare: Record<RuleActivity, string>;
  lines: Record<RuleActivity, ContributionLine[]>;
  /** Average gross monthly salary of the reference year. */
  salary: string;
  salaryYear: number;
};

export type SegmentResult = {
  from: string;
  to: string;
  days: number;
  activity: RuleActivity;
  full_base: string;
  base: string;
  lines: { code: ContributionLine; rate: string; amount: string }[];
  total: string;
};
export type ContributionResult = { segments: SegmentResult[]; base: string; total: string; salary: string; salary_year: number };

export const ruleActivityOf = (s: Pick<Segment, 'activityType' | 'employedElsewhere'>): RuleActivity =>
  s.activityType === 'ADDITIONAL' && s.employedElsewhere ? 'ADDITIONAL_EMPLOYED' : s.activityType;

/** Reads the rules valid on the period's first day; the salary of year Y-1 is used for year Y (`reference_year_offset`). */
export function readContributionRules(cfg: ConfigReader, year: number): ContributionRules {
  const offset = cfg.get<number>('rs.salary.reference_year_offset');
  const salaryYear = year + offset;
  const acts: RuleActivity[] = ['PRIMARY', 'SUPPLEMENTARY', 'ADDITIONAL', 'ADDITIONAL_EMPLOYED'];
  return {
    rates: Object.fromEntries(CONTRIBUTION_LINES.map((l) => [l, cfg.get<string>(`rs.contributions.rate.${l.toLowerCase()}`)])) as Record<ContributionLine, string>,
    baseShare: Object.fromEntries(acts.map((a) => [a, cfg.get<string>(`rs.contributions.base_share.${a}`)])) as Record<RuleActivity, string>,
    lines: Object.fromEntries(acts.map((a) => [a, cfg.get<ContributionLine[]>(`rs.contributions.lines.${a}`)])) as Record<RuleActivity, ContributionLine[]>,
    salary: cfg.get<string>(`rs.salary.avg_gross_monthly.${salaryYear}`),
    salaryYear,
  };
}

/**
 * The formula of business 02 §2.3: full base = round2(salary x share), prorated by days AFTER rounding, each line
 * rounded on its own, the total is the sum of the rounded lines (never round2(base x 0.31)).
 */
export function calcContributions(year: number, month: number, segments: readonly Segment[], rules: ContributionRules): ContributionResult {
  const dim = daysInMonth(year, month);
  const results = segments.map<SegmentResult>((s) => {
    const activity = ruleActivityOf(s);
    const fullBase = money(new Decimal(rules.salary).times(rules.baseShare[activity]));
    const base = s.days === dim ? fullBase : money(new Decimal(fullBase).times(s.days).div(dim));
    const lines = rules.lines[activity].map((code) => ({ code, rate: rules.rates[code], amount: money(new Decimal(base).times(rules.rates[code])) }));
    const total = money(lines.reduce((sum, l) => sum.plus(l.amount), new Decimal(0)));
    return { from: s.from, to: s.to, days: s.days, activity, full_base: fullBase, base: lines.length ? base : '0.00', lines, total };
  });
  return {
    segments: results,
    base: money(results.reduce((sum, r) => sum.plus(r.base), new Decimal(0))),
    total: money(results.reduce((sum, r) => sum.plus(r.total), new Decimal(0))),
    salary: rules.salary,
    salary_year: rules.salaryYear,
  };
}
