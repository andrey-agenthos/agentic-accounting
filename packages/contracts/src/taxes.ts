import { z } from 'zod';
import { IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

/** Taxes, contributions and the official forms 1002 / 1007 (business 15, 10). */
export const TAX_KINDS = ['CONTRIBUTIONS', 'INCOME_TAX'] as const;
export type TaxKind = (typeof TAX_KINDS)[number];
export const TAX_STATES = ['UPCOMING', 'OPEN', 'DUE_SOON', 'LATE', 'PAID_PARTLY', 'PAID'] as const;
export type TaxState = (typeof TAX_STATES)[number];
export const TAX_PAYMENT_SOURCES = ['MANUAL', 'STATEMENT'] as const;
export const FORM_CODES = ['1002', '1007'] as const;
export type FormCode = (typeof FORM_CODES)[number];
export const FORM_FORMATS = ['PDF', 'XML'] as const;
export type FormFormat = (typeof FORM_FORMATS)[number];
/** The form of a tax kind. */
export const FORM_OF_KIND: Record<TaxKind, FormCode> = { CONTRIBUTIONS: '1002', INCOME_TAX: '1007' };

const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ActivitySchema = z.enum(['PRIMARY', 'SUPPLEMENTARY', 'ADDITIONAL', 'ADDITIONAL_EMPLOYED']);

export const ContributionBreakdownSchema = z.object({
  kind: z.literal('CONTRIBUTIONS'),
  base: MoneyStringSchema,
  salary: MoneyStringSchema,
  salary_year: z.number().int(),
  /** The activity of the month; `MIXED` when it changed inside the month. */
  activity: z.union([ActivitySchema, z.literal('MIXED')]),
  prorated: z.boolean(),
  segments: z.array(z.object({
    from: DateSchema, to: DateSchema, days: z.number().int(), activity: ActivitySchema, full_base: MoneyStringSchema, base: MoneyStringSchema, total: MoneyStringSchema,
    lines: z.array(z.object({ code: z.enum(['PIO', 'ZO', 'ZZ', 'DZ']), rate: z.string(), amount: MoneyStringSchema })),
  })),
});
export const IncomeTaxBreakdownSchema = z.object({
  kind: z.literal('INCOME_TAX'),
  income: MoneyStringSchema,
  ytd: MoneyStringSchema,
  prev_ytd: MoneyStringSchema,
  cum_ytd: MoneyStringSchema,
  cum_prev: MoneyStringSchema,
  bracket: z.object({ from: z.number(), to: z.number(), fixed: z.number().optional(), rate: z.number().optional() }),
});
/**
 * Income tax of a `STANDARD` SP (business 26.4): the akontacija (monthly advance) of the schedule valid for the month,
 * not the brackets. `income` and `ytd` are still recorded so the row reads like the small SP's.
 */
export const IncomeTaxAdvanceBreakdownSchema = z.object({
  kind: z.literal('INCOME_TAX_ADVANCE'),
  advance: MoneyStringSchema,
  /** `YYYY-MM` of the schedule row used. */
  valid_from_month: z.string(),
  note: z.string().nullable(),
  income: MoneyStringSchema,
  ytd: MoneyStringSchema,
});
export const BreakdownSchema = z.discriminatedUnion('kind', [ContributionBreakdownSchema, IncomeTaxBreakdownSchema, IncomeTaxAdvanceBreakdownSchema]);
export type Breakdown = z.infer<typeof BreakdownSchema>;

export const TaxRowSchema = z.object({
  id: IdSchema,
  kind: z.enum(TAX_KINDS),
  period_year: z.number().int(),
  period_month: z.number().int().min(1).max(12),
  amount: MoneyStringSchema,
  calculated_amount: MoneyStringSchema,
  credit_applied: MoneyStringSchema,
  paid_amount: MoneyStringSchema,
  remaining: MoneyStringSchema,
  /** paid - calculated once frozen; overpaid > 0, still owed < 0; "0.00" when they agree. */
  difference: MoneyStringSchema,
  due_date: DateSchema,
  state: z.enum(TAX_STATES),
  days_late: z.number().int(),
  paid_on: DateSchema.nullable(),
  paid_source: z.enum(TAX_PAYMENT_SOURCES).nullable(),
  frozen: z.boolean(),
  /** Contributions: the base. Income tax: null. */
  base: MoneyStringSchema.nullable(),
  /** Income tax: income of the month and YTD. Contributions: null. */
  income: MoneyStringSchema.nullable(),
  ytd: MoneyStringSchema.nullable(),
  activity: z.string().nullable(),
  /** The running month is a preview ("procjena"). */
  preview: z.boolean(),
  version: z.number().int(),
});
export type TaxRow = z.infer<typeof TaxRowSchema>;

export const TaxPaymentSchema = z.object({
  id: IdSchema, amount: MoneyStringSchema, paid_on: DateSchema, source: z.enum(TAX_PAYMENT_SOURCES), statement_line_id: IdSchema.nullable(),
});
export const TaxDetailSchema = TaxRowSchema.extend({
  breakdown: BreakdownSchema,
  snapshot: z.record(z.string(), z.object({ value: z.unknown(), valid_from: z.string() })),
  payments: z.array(TaxPaymentSchema),
});
export type TaxDetail = z.infer<typeof TaxDetailSchema>;

export const TaxSummarySchema = z.object({
  year: z.number().int(),
  years: z.array(z.number().int()),
  /** Late and due soon, unpaid. */
  owed_now: MoneyStringSchema,
  next_deadline: z.object({ due_date: DateSchema, amount: MoneyStringSchema, kind: z.enum(TAX_KINDS) }).nullable(),
  paid_this_year: MoneyStringSchema,
  total_this_year: MoneyStringSchema,
  /** The bracket card (business 15.4): income since 1 January and the bracket it falls in. */
  bracket: z.object({ ytd: MoneyStringSchema, from: z.number(), to: z.number(), rate: z.string().nullable(), fixed: z.string().nullable() }).nullable(),
  over_limit: z.boolean(),
  /** Data the SP is missing before obligations can be calculated (registration date, activity type). */
  missing: z.array(z.string()),
  count: z.number().int(),
  /**
   * A `STANDARD` SP (business 26.4): the akontacija in force and the "procjena" of the year's tax,
   * `rs.income_tax.standard_rate` × (KPR col. 10 − KR col. 14) since 1 January. Null for a small SP.
   */
  standard: z.object({
    advance: MoneyStringSchema.nullable(),
    advance_from: z.string().nullable(),
    income: MoneyStringSchema,
    recognized_expenses: MoneyStringSchema,
    rate: z.string(),
    estimate: MoneyStringSchema,
    advances_total: MoneyStringSchema,
  }).nullable(),
});
export type TaxSummary = z.infer<typeof TaxSummarySchema>;

export const TaxSyncOutputSchema = z.object({ year: z.number().int(), created: z.number().int(), updated: z.number().int(), frozen: z.number().int(), missing: z.array(z.string()), over_limit: z.boolean() });
export type TaxSyncOutput = z.infer<typeof TaxSyncOutputSchema>;

export const TaxParamsSchema = SpParamsSchema.extend({ id: IdSchema });
export const TaxPaymentParamsSchema = TaxParamsSchema.extend({ paymentId: IdSchema });
const YearSchema = z.number().int().min(2000).max(2100);
export const MarkTaxPaidSchema = z.object({
  paid_on: DateSchema,
  /** Defaults to the whole remaining amount. */
  amount: z.string().regex(/^\d{1,12}\.\d{2}$/).refine((v) => Number(v) > 0).optional(),
  expected_version: z.number().int().min(1),
});

/* ---------------- Akontacija schedule (business 26.4, Q-BK-02) ---------------- */

const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'tax_advance.err_month' });
export const TaxAdvanceSchema = z.object({
  id: IdSchema,
  amount: MoneyStringSchema,
  valid_from_month: z.string(),
  note: z.string().nullable(),
  version: z.number().int(),
});
export type TaxAdvance = z.infer<typeof TaxAdvanceSchema>;
export const TaxAdvanceInputSchema = z.object({
  valid_from_month: MonthSchema,
  amount: z.string().trim().regex(/^\d{1,10}([.,]\d{1,2})?$/, { message: 'settings.err_money' }),
  note: z.string().trim().max(200).optional(),
});
const TaxAdvanceParams = SpParamsSchema.extend({ id: IdSchema });

export const TAX_LIST_FIELDS = {
  kind: { type: 'enum', filterable: true },
  period_year: { type: 'number', filterable: true },
  period_month: { type: 'number', sortable: true, filterable: true },
  amount: { type: 'money', sortable: true, filterable: true },
  paid_amount: { type: 'money', sortable: true, filterable: true },
  base: { type: 'money', sortable: true, filterable: true },
  income: { type: 'money', sortable: true, filterable: true },
  ytd: { type: 'money', sortable: true, filterable: true },
  due_date: { type: 'date', sortable: true, filterable: true },
  state: { type: 'enum', filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

export const taxesList = defineOperation({
  name: 'taxes.list', method: 'POST', path: '/sp/:spId/taxes/query', scope: 'sp', permission: 'taxes:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(TaxRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const taxesSummary = defineOperation({
  name: 'taxes.summary', method: 'POST', path: '/sp/:spId/taxes/summary', scope: 'sp', permission: 'taxes:read',
  params: SpParamsSchema, body: z.object({ year: YearSchema, kind: z.enum(TAX_KINDS).optional() }), output: TaxSummarySchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const taxesGet = defineOperation({
  name: 'taxes.get', method: 'GET', path: '/sp/:spId/taxes/:id', scope: 'sp', permission: 'taxes:read',
  params: TaxParamsSchema, output: TaxDetailSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
/** Idempotent: creates what is missing and recalculates what is unpaid, from the income book and the SP's history. */
export const taxesSync = defineOperation({
  name: 'taxes.sync', method: 'POST', path: '/sp/:spId/taxes/sync', scope: 'sp', permission: 'taxes:write',
  params: SpParamsSchema, body: z.object({ year: YearSchema }), output: TaxSyncOutputSchema, read: false,
  errors: ['CONFIG_MISSING', 'NOT_FOUND', 'FORBIDDEN'], events: ['tax_obligation.synced'],
});
export const taxesMarkPaid = defineOperation({
  name: 'taxes.mark_paid', method: 'POST', path: '/sp/:spId/taxes/:id/payments', scope: 'sp', permission: 'taxes:write',
  params: TaxParamsSchema, body: MarkTaxPaidSchema, output: TaxDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['tax_obligation.paid'],
});
/** Only a manual payment can be removed here; a bank-detected one is undone through its line decision. */
export const taxesUnmarkPaid = defineOperation({
  name: 'taxes.unmark_paid', method: 'DELETE', path: '/sp/:spId/taxes/:id/payments/:paymentId', scope: 'sp', permission: 'taxes:write',
  params: TaxPaymentParamsSchema, output: TaxDetailSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['tax_obligation.unpaid'],
});

/* ---------------- official forms ---------------- */

export const FormRowSchema = z.object({
  id: IdSchema,
  obligation_id: IdSchema,
  form: z.enum(FORM_CODES),
  kind: z.enum(TAX_KINDS),
  period_year: z.number().int(),
  period_month: z.number().int(),
  amount: MoneyStringSchema,
  state: z.enum(TAX_STATES),
  /** Data of the SP that the form needs and that is missing; the download is blocked while non-empty (10.4). */
  missing: z.array(z.string()),
  last_pdf_at: z.string().nullable(),
  last_xml_at: z.string().nullable(),
  /** The obligation changed after an XML was downloaded: offer the amended return (TIP_PRIJAVE = I). */
  changed_after_download: z.boolean(),
});
export type FormRow = z.infer<typeof FormRowSchema>;

export const FORM_LIST_FIELDS = {
  form: { type: 'enum', filterable: true },
  period_year: { type: 'number', filterable: true },
  period_month: { type: 'number', sortable: true, filterable: true },
  amount: { type: 'money', sortable: true, filterable: true },
  state: { type: 'enum', filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

export const FormDownloadInputSchema = z.object({
  obligation_id: IdSchema,
  format: z.enum(FORM_FORMATS),
  /** `I` is the amended return; only offered after an XML was downloaded and the obligation changed. */
  return_type: z.enum(['O', 'I']).default('O'),
});
export const FormFileSchema = z.object({
  filename: z.string(), content_type: z.string(), data_base64: z.string(), return_type: z.enum(['O', 'I']),
});
export type FormFile = z.infer<typeof FormFileSchema>;

export const formsList = defineOperation({
  name: 'forms.list', method: 'POST', path: '/sp/:spId/forms/query', scope: 'sp', permission: 'forms:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(FormRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const formsDownload = defineOperation({
  name: 'forms.download', method: 'POST', path: '/sp/:spId/forms/download', scope: 'sp', permission: 'forms:download',
  params: SpParamsSchema, body: FormDownloadInputSchema, output: FormFileSchema, read: false,
  errors: ['FORM_DATA_MISSING', 'CONFIG_MISSING', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['form.downloaded'],
});

/** The payment slips (uplatnice) of one obligation as a PDF (business 10.3): one slip per revenue code. */
export const FormSlipsInputSchema = z.object({ obligation_id: IdSchema });
export const formsSlips = defineOperation({
  name: 'forms.slips', method: 'POST', path: '/sp/:spId/forms/slips', scope: 'sp', permission: 'forms:download',
  params: SpParamsSchema, body: FormSlipsInputSchema, output: FormFileSchema, read: false,
  errors: ['FORM_DATA_MISSING', 'CONFIG_MISSING', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['form.downloaded'],
});

/**
 * One ZIP for several entrepreneurs' month (business 6.2, bulk "PDF ZIP / XML ZIP"): per entrepreneur a folder with the slips,
 * and the forms 1002 and 1007 for the obligations still open, plus the 1002 XML when `xml` is set. Entrepreneurs whose data
 * is missing are left out and counted in `skipped`; the member sees them in the overview with what is missing.
 */
export const FormsMonthZipInputSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  sp_ids: z.array(IdSchema).min(1).max(200),
  xml: z.boolean().default(false),
});
export const FormsMonthZipOutputSchema = z.object({
  filename: z.string(), content_type: z.string(), data_base64: z.string(),
  /** Entrepreneurs with at least one file in the archive. */
  included: z.number().int(),
  /** Entrepreneurs left out: nothing open for the month, no access, or data missing. */
  skipped: z.number().int(),
});
export type FormsMonthZipOutput = z.infer<typeof FormsMonthZipOutputSchema>;
export const formsMonthZip = defineOperation({
  name: 'forms.month_zip', method: 'POST', path: '/firm/forms/month-zip', scope: 'firm', permission: 'forms:download',
  body: FormsMonthZipInputSchema, output: FormsMonthZipOutputSchema, read: false,
  errors: ['VALIDATION_FAILED', 'INVALID_STATE', 'FORBIDDEN'], events: ['form.downloaded'],
});

/** The akontacija schedule of a `STANDARD` SP: the latest row from a month on sets that month's income tax. */
export const taxAdvancesList = defineOperation({
  name: 'tax_advances.list', method: 'GET', path: '/sp/:spId/tax-advances', scope: 'sp', permission: 'taxes:read',
  params: SpParamsSchema, output: z.object({ items: z.array(TaxAdvanceSchema) }), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
/** Sets the advance from a month (replacing a row of the same month) and recalculates the year of that month. */
export const taxAdvancesSet = defineOperation({
  name: 'tax_advances.set', method: 'POST', path: '/sp/:spId/tax-advances', scope: 'sp', permission: 'taxes:write',
  params: SpParamsSchema, body: TaxAdvanceInputSchema, output: z.object({ items: z.array(TaxAdvanceSchema) }), read: false,
  errors: ['VALIDATION_FAILED', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN', 'CONFIG_MISSING'], events: ['tax_advance.set'],
});
export const taxAdvancesDelete = defineOperation({
  name: 'tax_advances.delete', method: 'DELETE', path: '/sp/:spId/tax-advances/:id', scope: 'sp', permission: 'taxes:write',
  params: TaxAdvanceParams, output: z.object({ items: z.array(TaxAdvanceSchema) }), read: false,
  errors: ['NOT_FOUND', 'FORBIDDEN', 'CONFIG_MISSING'], events: ['tax_advance.deleted'],
});
