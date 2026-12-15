import type { Breakdown, TaxKind } from '@sp/contracts';
import {
  buildSegments, calcContributions, dueDate, daysInMonth, monthStart, monthlyIncomeTax, readContributionRules,
  type Bracket, type ConfigReader, type LifecycleEvent, type RuleActivity,
} from '@sp/domain';
import type { RsConfig } from '../config/rs-config';
import type { ObligationDraft } from '../repository/taxes.repository';

export type CalcInput = {
  year: number;
  /** ISO date; months starting after it are not calculated. */
  today: string;
  registrationDate: string;
  events: readonly LifecycleEvent[];
  /** Collected income per month inside the SP's active window (business 02 §2.3a). */
  incomeByMonth: ReadonlyMap<number, string>;
  /** Months that already have an income-tax row: they are recalculated even when income dropped to zero. */
  taxMonthsWithRows: ReadonlySet<number>;
  config: RsConfig;
  /** Tax regime of each month (the state on its last day, R-26.1.3); a month missing here is `SMALL_LUMP_SUM`. */
  regimeByMonth?: ReadonlyMap<number, 'SMALL_LUMP_SUM' | 'STANDARD'>;
  /** The akontacija schedule of the SP, any order (business 26.4). */
  advances?: readonly Advance[];
};

export type Advance = { validFromMonth: string; amount: string; note: string | null };

/** The schedule row in force in `YYYY-MM`: the latest that starts on or before it. */
export function advanceFor(advances: readonly Advance[], period: string): Advance | null {
  return [...advances].filter((a) => a.validFromMonth <= period).sort((a, b) => (a.validFromMonth < b.validFromMonth ? 1 : -1))[0] ?? null;
}

const due = (config: RsConfig, cfg: ConfigReader, year: number, month: number, dayKey: string): string => {
  const ny = month === 12 ? year + 1 : year;
  // Holidays of the due date's year (December pays in January of the next year).
  return dueDate(year, month, cfg.get<number>(dayKey), config.dueShift(cfg), config.holidays(ny));
};

/**
 * Pure calculation of one year of contribution and income-tax obligations (business 15.2). Throws
 * `ConfigMissingError` when a rule is missing for a period; it never uses another year's value.
 */
export function calculateYear(input: CalcInput): { drafts: ObligationDraft[]; overLimit: boolean } {
  const { year, today, config } = input;
  const drafts: ObligationDraft[] = [];
  let overLimit = false;
  let prevYtd = '0.00';
  let ytd = '0.00';
  for (let month = 1; month <= 12; month++) {
    const start = monthStart(year, month);
    if (start > today) break;
    const cfg = config.asOf(start);

    const segments = buildSegments({ year, month, registrationDate: input.registrationDate, events: input.events });
    if (segments.length > 0) {
      const rules = readContributionRules(cfg, year);
      const r = calcContributions(year, month, segments, rules);
      const kinds = new Set(r.segments.map((s) => s.activity));
      const activity: RuleActivity | 'MIXED' = kinds.size === 1 ? r.segments[0]!.activity : 'MIXED';
      const dueOn = due(config, cfg, year, month, 'rs.contributions.due_day');
      const breakdown: Breakdown = {
        kind: 'CONTRIBUTIONS', base: r.base, salary: r.salary, salary_year: r.salary_year, activity,
        prorated: r.segments.length !== 1 || r.segments[0]!.days !== daysInMonth(year, month), segments: r.segments,
      };
      drafts.push({ kind: 'CONTRIBUTIONS', year, month, amount: r.total, calculatedAmount: r.total, creditApplied: '0.00', dueDate: dueOn, breakdown, snapshot: cfg.snapshot() });
    }

    const income = input.incomeByMonth.get(month) ?? '0.00';
    prevYtd = ytd;
    ytd = addCents(ytd, income);
    if (input.regimeByMonth?.get(month) === 'STANDARD') {
      // A bigger SP pays the akontacija of its schedule; no brackets and no 100,000 limit (business 26.4, R-26.1.5).
      const period = `${year}-${String(month).padStart(2, '0')}`;
      const adv = advanceFor(input.advances ?? [], period);
      if (adv || input.taxMonthsWithRows.has(month)) {
        const amount = adv ? Number(adv.amount).toFixed(2) : '0.00';
        const taxCfg = config.asOf(start);
        const dueOn = due(config, taxCfg, year, month, 'rs.income_tax.due_day');
        const breakdown: Breakdown = { kind: 'INCOME_TAX_ADVANCE', advance: amount, valid_from_month: adv?.validFromMonth ?? period, note: adv?.note ?? null, income, ytd };
        drafts.push({ kind: 'INCOME_TAX', year, month, amount, calculatedAmount: amount, creditApplied: '0.00', dueDate: dueOn, breakdown, snapshot: taxCfg.snapshot() });
      }
      continue;
    }
    if (!overLimit && (Number(income) > 0 || input.taxMonthsWithRows.has(month))) {
      const taxCfg = config.asOf(start);
      const brackets = taxCfg.get<Bracket[]>('rs.income_tax.brackets');
      const t = monthlyIncomeTax(ytd, prevYtd, brackets);
      if ('overLimit' in t) {
        overLimit = true;
      } else {
        const dueOn = due(config, taxCfg, year, month, 'rs.income_tax.due_day');
        const breakdown: Breakdown = { kind: 'INCOME_TAX', income, ytd, prev_ytd: prevYtd, cum_ytd: t.cum_ytd, cum_prev: t.cum_prev, bracket: t.bracket };
        drafts.push({ kind: 'INCOME_TAX', year, month, amount: t.tax, calculatedAmount: t.tax, creditApplied: '0.00', dueDate: dueOn, breakdown, snapshot: taxCfg.snapshot() });
      }
    }
  }
  return { drafts, overLimit };
}

const addCents = (a: string, b: string): string => ((Math.round(Number(a) * 100) + Math.round(Number(b) * 100)) / 100).toFixed(2);

export type { TaxKind };
