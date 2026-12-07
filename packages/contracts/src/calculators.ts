import { z } from 'zod';
import { MoneyStringSchema, SpParamsSchema } from './common';
import { defineOperation } from './operation';

/** Calculators (business 20): the RS small-sports-entrepreneur set. Formulas live in `@sp/domain`; values come from config. */
export const CALCULATOR_KINDS = ['limit', 'contributions', 'net', 'brackets'] as const;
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
export const CalculateInputSchema = z.discriminatedUnion('kind', [LimitInputSchema, ContributionsInputSchema, NetInputSchema, BracketsInputSchema]);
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
export const CalculateOutputSchema = z.discriminatedUnion('kind', [
  LimitResultSchema.extend({ kind: z.literal('limit') }),
  ContributionsResultSchema.extend({ kind: z.literal('contributions') }),
  NetResultSchema.extend({ kind: z.literal('net') }),
  BracketsResultSchema.extend({ kind: z.literal('brackets') }),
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
