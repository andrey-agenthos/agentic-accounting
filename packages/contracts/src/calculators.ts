import { z } from 'zod';
import { PDV_STATUSES, TAX_REGIMES, type PdvStatus, type TaxRegime } from './books';
import { MoneyStringSchema, SpParamsSchema } from './common';
import { defineOperation } from './operation';

/** Calculators (business 20): the RS small-SP set and the bigger-SP set (20.4). Formulas live in `@sp/domain`; values come from config. */
export const CALCULATOR_KINDS = ['limit', 'contributions', 'net', 'brackets', 'compare', 'profit_tax', 'vat_amount', 'vat_month', 'vat_threshold', 'depreciation'] as const;
export type CalculatorKind = (typeof CALCULATOR_KINDS)[number];

/**
 * The calculators that apply to an SP (business 20.4): a small SP gets the lump-sum set and the comparison; a bigger
 * SP gets the profit-tax set, the PDV calculators of its PDV status and depreciation. The firm page shows all of them.
 */
export function calculatorsFor(sp: { tax_regime: TaxRegime; pdv_status: PdvStatus }): readonly CalculatorKind[] {
  if (sp.tax_regime === 'SMALL_LUMP_SUM') return ['limit', 'contributions', 'net', 'brackets', 'compare'];
  if (sp.pdv_status === 'IN_PDV') return ['contributions', 'profit_tax', 'vat_amount', 'vat_month', 'depreciation'];
  return ['contributions', 'profit_tax', 'compare', 'vat_threshold', 'depreciation'];
}
export const CONTRIBUTION_ACTIVITIES = ['PRIMARY', 'SUPPLEMENTARY', 'ADDITIONAL', 'ADDITIONAL_EMPLOYED'] as const;
const ContributionLineSchema = z.enum(['PIO', 'ZO', 'ZZ', 'DZ']);
const Decimal = z.string().regex(/^\d+(\.\d+)?$/);

const BracketSchema = z.object({ from: z.string(), to: z.string(), fixed: z.string().optional(), rate: z.string().optional() });
export const RsRulesSchema = z.object({
  small_sp: z.object({ annual_limit: z.string() }),
  income_tax: z.object({ brackets: z.array(BracketSchema) }),
  contributions: z.object({
    rates: z.record(ContributionLineSchema, z.string()),
    base_share: z.record(z.enum(CONTRIBUTION_ACTIVITIES), z.string()),
    lines: z.record(z.enum(CONTRIBUTION_ACTIVITIES), z.array(ContributionLineSchema)),
  }),
  salary: z.object({ avg_gross_monthly: z.record(z.string(), z.string()), reference_year_offset: z.number().int() }),
  bigger: z.object({ standard_rate: z.string(), pdv_rate: z.string(), pdv_threshold: z.string(), small_value_limit: z.string() }),
});

export const CalculatorConfigSchema = z.object({
  as_of: z.string(),
  year: z.number().int(),
  rules: RsRulesSchema,
  /** Years whose contributions can be calculated (the reference-year salary exists). */
  years: z.array(z.number().int()),
});
export type CalculatorConfig = z.infer<typeof CalculatorConfigSchema>;

export const SpCalculatorContextSchema = z.object({
  activity_type: z.enum(CONTRIBUTION_ACTIVITIES).nullable(),
  /** The SP's category and PDV status today: they pick the calculators shown (`calculatorsFor`). */
  tax_regime: z.enum(TAX_REGIMES),
  pdv_status: z.enum(PDV_STATUSES),
  year: z.number().int(),
  /** Collected income this year (the income book once it exists; paid invoices until then). */
  ytd_collected: MoneyStringSchema,
});

const money = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/);
export const LimitInputSchema = z.object({ kind: z.literal('limit'), collected: money, planned: money.optional() });
export const ContributionsInputSchema = z.object({
  kind: z.literal('contributions'), activity: z.enum(CONTRIBUTION_ACTIVITIES), months: z.number().int().min(1).max(12), year: z.number().int().min(2000).max(2100),
});
export const NetInputSchema = z.object({
  kind: z.literal('net'), income: money, start_month: z.number().int().min(1).max(12), end_month: z.number().int().min(1).max(12),
  expenses: money.optional(), activity: z.enum(CONTRIBUTION_ACTIVITIES), year: z.number().int().min(2000).max(2100),
}).refine((v) => v.end_month >= v.start_month, { path: ['end_month'], message: 'settings.err_months' });
export const BracketsInputSchema = z.object({ kind: z.literal('brackets'), income: money });
const signedMoney = z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/);
const month = z.number().int().min(1).max(12);
export const CompareInputSchema = z.object({ kind: z.literal('compare'), income: money, expenses: money });
export const ProfitTaxInputSchema = z.object({ kind: z.literal('profit_tax'), income: money, expenses: money, through_month: month, advances_paid: money.optional() });
export const VatAmountInputSchema = z.object({ kind: z.literal('vat_amount'), amount: money, from: z.enum(['NET', 'GROSS']) });
export const VatMonthInputSchema = z.object({ kind: z.literal('vat_month'), output: money, input: money, adjustment: signedMoney.optional(), credit_in: money.optional() });
export const VatThresholdInputSchema = z.object({ kind: z.literal('vat_threshold'), collected: money, planned: money.optional() });
export const DepreciationInputSchema = z.object({
  kind: z.literal('depreciation'), value: money, acquired_year: z.number().int().min(1950).max(2100), acquired_month: month,
  life_years: z.number().int().min(1).max(100), rate_percent: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).refine((v) => Number(v) > 0 && Number(v) <= 100, 'calculators.err_rate').optional(),
});
export const CalculateInputSchema = z.discriminatedUnion('kind', [
  LimitInputSchema, ContributionsInputSchema, NetInputSchema, BracketsInputSchema,
  CompareInputSchema, ProfitTaxInputSchema, VatAmountInputSchema, VatMonthInputSchema, VatThresholdInputSchema, DepreciationInputSchema,
]);
export type CalculateInput = z.infer<typeof CalculateInputSchema>;

const nullableMoney = MoneyStringSchema.nullable();
export const LimitResultSchema = z.object({
  limit: MoneyStringSchema, used_share: Decimal, over_limit: z.boolean(), warn: z.boolean(), remaining: MoneyStringSchema, tax_now: nullableMoney,
  after: z.object({
    total: MoneyStringSchema, used_share: Decimal, over_limit: z.boolean(), tax: nullableMoney, extra_tax: nullableMoney, remaining: MoneyStringSchema,
  }).nullable(),
});
export const ContributionsResultSchema = z.object({
  year: z.number().int(), reference_year: z.number().int(), salary: MoneyStringSchema, base_share: z.string(), base: MoneyStringSchema,
  lines: z.array(z.object({ code: ContributionLineSchema, rate: z.string(), amount: MoneyStringSchema })),
  monthly_total: MoneyStringSchema, months: z.number().int(), total: MoneyStringSchema,
});
export const NetResultSchema = z.object({
  income: MoneyStringSchema, tax: nullableMoney, over_limit: z.boolean(), contributions: MoneyStringSchema, contribution_months: z.number().int(),
  expenses: MoneyStringSchema, net: nullableMoney, limit_share: Decimal,
});
export const BracketsResultSchema = z.object({
  rows: z.array(z.object({
    from: MoneyStringSchema, to: MoneyStringSchema, kind: z.enum(['FIXED', 'RATE']), fixed: nullableMoney, rate: z.string().nullable(),
    tax_at_top: MoneyStringSchema, applicable: z.boolean(),
  })),
  tax: nullableMoney, over_limit: z.boolean(), max: MoneyStringSchema,
});
export const CompareResultSchema = z.object({
  income: MoneyStringSchema, expenses: MoneyStringSchema, expense_share: Decimal, small_tax: nullableMoney, small_available: z.boolean(),
  profit: MoneyStringSchema, standard_rate: z.string(), standard_tax: MoneyStringSchema, difference: MoneyStringSchema.nullable(),
  better: z.enum(['SMALL', 'STANDARD', 'EQUAL']), break_even_expenses: nullableMoney, break_even_share: Decimal.nullable(),
});
export const ProfitTaxResultSchema = z.object({
  rate: z.string(), profit: MoneyStringSchema, tax_to_date: MoneyStringSchema, through_month: z.number().int(), projected_profit: MoneyStringSchema,
  projected_tax: MoneyStringSchema, advances_paid: MoneyStringSchema, balance: MoneyStringSchema, suggested_advance: nullableMoney, next_year_advance: MoneyStringSchema,
});
export const VatAmountResultSchema = z.object({ rate: z.string(), net: MoneyStringSchema, vat: MoneyStringSchema, gross: MoneyStringSchema });
export const VatMonthResultSchema = z.object({
  output: MoneyStringSchema, input: MoneyStringSchema, adjustment: MoneyStringSchema, credit_in: MoneyStringSchema, net: MoneyStringSchema, due: MoneyStringSchema, credit_out: MoneyStringSchema,
});
const ThresholdStateSchema = z.object({ total: MoneyStringSchema, used_share: Decimal, over: z.boolean(), remaining: MoneyStringSchema });
export const VatThresholdResultSchema = ThresholdStateSchema.extend({ threshold: MoneyStringSchema, warn: z.boolean(), after: ThresholdStateSchema.nullable() });
export const DepreciationResultSchema = z.object({
  rate_percent: z.string(), small_value: z.boolean(), small_value_limit: MoneyStringSchema,
  rows: z.array(z.object({ year: z.number().int(), months: z.number().int(), amount: MoneyStringSchema, accumulated: MoneyStringSchema, remaining: MoneyStringSchema })),
});
export const CalculateOutputSchema = z.discriminatedUnion('kind', [
  LimitResultSchema.extend({ kind: z.literal('limit') }),
  ContributionsResultSchema.extend({ kind: z.literal('contributions') }),
  NetResultSchema.extend({ kind: z.literal('net') }),
  BracketsResultSchema.extend({ kind: z.literal('brackets') }),
  CompareResultSchema.extend({ kind: z.literal('compare') }),
  ProfitTaxResultSchema.extend({ kind: z.literal('profit_tax') }),
  VatAmountResultSchema.extend({ kind: z.literal('vat_amount') }),
  VatMonthResultSchema.extend({ kind: z.literal('vat_month') }),
  VatThresholdResultSchema.extend({ kind: z.literal('vat_threshold') }),
  DepreciationResultSchema.extend({ kind: z.literal('depreciation') }),
]);
export type CalculateOutput = z.infer<typeof CalculateOutputSchema>;

export const calculatorsConfig = defineOperation({
  name: 'calculators.config', method: 'GET', path: '/calculators/config', scope: 'user', output: CalculatorConfigSchema, read: true,
  errors: ['UNAUTHENTICATED', 'CONFIG_MISSING'],
});
export const calculatorsCalculate = defineOperation({
  name: 'calculators.calculate', method: 'POST', path: '/calculators/calculate', scope: 'user', body: CalculateInputSchema, output: CalculateOutputSchema, read: true,
  errors: ['VALIDATION_FAILED', 'CONFIG_MISSING', 'UNAUTHENTICATED'],
});
export const calculatorsSpContext = defineOperation({
  name: 'calculators.sp_context', method: 'GET', path: '/sp/:spId/calculators/context', scope: 'sp', permission: 'calculators:use',
  params: SpParamsSchema, output: SpCalculatorContextSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
