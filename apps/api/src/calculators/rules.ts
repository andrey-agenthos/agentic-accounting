import { AppError, type CalculatorConfig } from '@sp/contracts';
import { ConfigMissing, type ConfigReader } from '@sp/db';
import { CalcConfigMissingError, type ContributionActivity, type RsRules, type TaxBracket } from '@sp/domain';

const ACTIVITIES: ContributionActivity[] = ['PRIMARY', 'SUPPLEMENTARY', 'ADDITIONAL', 'ADDITIONAL_EMPLOYED'];
const LINES = ['PIO', 'ZO', 'ZZ', 'DZ'] as const;

/** Config stores bracket amounts as plain numbers (taxes slice); the calculators work on decimal strings. */
const stringifyBracket = (b: Record<string, string | number | undefined>): TaxBracket => Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])) as TaxBracket;

/** Builds the rule set valid on a date from config keys (business 02.10). A missing key is an error, never a default. */
export function rsRulesAsOf(config: ConfigReader, asOf: string): RsRules {
  const salaries: Record<string, string> = {};
  for (const year of config.keysWithPrefix('rs.salary.avg_gross_monthly.', asOf)) {
    salaries[year] = config.get<string>(`rs.salary.avg_gross_monthly.${year}`, asOf);
  }
  return {
    small_sp: { annual_limit: config.get<string>('rs.small_sp.annual_limit', asOf) },
    income_tax: { brackets: config.get<Array<Record<keyof TaxBracket, string | number>>>('rs.income_tax.brackets', asOf).map(stringifyBracket) },
    contributions: {
      rates: Object.fromEntries(LINES.map((l) => [l, config.get<string>(`rs.contributions.rate.${l.toLowerCase()}`, asOf)])) as RsRules['contributions']['rates'],
      base_share: Object.fromEntries(ACTIVITIES.map((a) => [a, config.get<string>(`rs.contributions.base_share.${a}`, asOf)])) as RsRules['contributions']['base_share'],
      lines: Object.fromEntries(ACTIVITIES.map((a) => [a, config.get<RsRules['contributions']['lines'][ContributionActivity]>(`rs.contributions.lines.${a}`, asOf)])) as RsRules['contributions']['lines'],
    },
    salary: { avg_gross_monthly: salaries, reference_year_offset: config.get<number>('rs.salary.reference_year_offset', asOf) },
    bigger: {
      standard_rate: String(config.get<string>('rs.income_tax.standard_rate', asOf)),
      pdv_rate: String(config.get<string>('bih.pdv.rate', asOf)),
      pdv_threshold: String(config.get<string>('bih.pdv.threshold', asOf)),
      small_value_limit: String(config.get<string>('books.kss.small_value_limit', asOf)),
    },
  };
}

export function calculatorConfig(config: ConfigReader, today: string): CalculatorConfig {
  const rules = rsRulesAsOf(config, today);
  const offset = rules.salary.reference_year_offset;
  const years = Object.keys(rules.salary.avg_gross_monthly).map((y) => Number(y) - offset).sort((a, b) => b - a);
  return { as_of: today, year: Number(today.slice(0, 4)), rules, years };
}

/** Config problems surface as `CONFIG_MISSING` with the key, so an admin sees what to add (business AC-2.1.1). */
export function mapConfigError(err: unknown): never {
  if (err instanceof ConfigMissing || err instanceof CalcConfigMissingError) throw new AppError('CONFIG_MISSING', { key: err.key });
  throw err;
}
