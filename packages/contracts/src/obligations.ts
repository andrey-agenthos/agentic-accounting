import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { PDV_STATUSES, TAX_REGIMES } from './books';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';
import { AtRiskSchema, MONTH_BUCKETS, MonthStepsSchema, TASK_SEVERITIES, TASK_STEPS, TaskParamsSchema, type MonthTaskCode } from './month-tasks';

const msg = (k: MessageKey) => ({ message: k });

/** Obligations, service fee, monthly overview and email run (business 06, 08) and the SP dashboard (07). */

/** Order everywhere (business 26.5.6): tax, contributions, PDV, fee. */
export const OBLIGATION_KINDS = ['INCOME_TAX', 'CONTRIBUTIONS', 'VAT', 'SERVICE_FEE'] as const;
export type ObligationKind = (typeof OBLIGATION_KINDS)[number];
export const OBLIGATION_STATUSES = ['OPEN', 'PAID', 'PAID_PARTLY', 'WAIVED'] as const;
export type ObligationStatus = (typeof OBLIGATION_STATUSES)[number];
export const EMAIL_STATUSES = ['NOT_SENT', 'QUEUED', 'SENT', 'FAILED'] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];
/** Why an SP is or is not in the "Pošalji svima" run (business 8.2). */
export const READINESS = ['OVER_LIMIT', 'READY', 'ALREADY_SENT', 'NO_EMAIL', 'MISSING_STATEMENT', 'OPEN_QUESTIONS', 'MISSING_DATA', 'NOTHING_TO_PAY'] as const;
export type Readiness = (typeof READINESS)[number];
/**
 * The state of an entrepreneur's month (business 6.2.1): the first step not done. It never names a channel; being
 * notified is not the end of a month.
 */
export const OVERVIEW_STATES = ['blocked', 'ready', 'late', 'notified', 'unfiled', 'done'] as const;
export type OverviewState = (typeof OVERVIEW_STATES)[number];
/**
 * What is open for an entrepreneur and month (business 6.2.1, 28.5): the month's tasks, `MONTH_TASKS` of business 28.5.2.
 * Built once, in the overview's month query (tech 13.8).
 */
export const OVERVIEW_ISSUE_CODES = [
  'missing_statement', 'open_lines', 'missing_data', 'ready_to_send', 'send_failed', 'changed_after_send', 'obligations_due',
  'tax_unfiled', 'contributions_unfiled', 'vat_unfiled', 'over_limit',
] as const satisfies readonly MonthTaskCode[];
export type OverviewIssueCode = (typeof OVERVIEW_ISSUE_CODES)[number];
export const OverviewIssueSchema = z.object({
  code: z.enum(OVERVIEW_ISSUE_CODES),
  /** The step the task belongs to (`prepare` stops the send), from `MONTH_TASKS`. */
  step: z.enum(TASK_STEPS),
  /** The deadline (a date), or null for a task with none. Urgency is this date (R-28.1). */
  due: z.string().nullable(),
  /** Derived from `due` by `severityFromDue`; never set by hand. */
  severity: z.enum(TASK_SEVERITIES),
  /** Units behind the sentence (lines, obligations); 1 for a state. Counts and badges count tasks, not this. */
  count: z.number().int(),
  /** What the sentence names: `missing` (fields), `amount`. */
  params: TaskParamsSchema,
  /** The legal date the task puts at risk and what it is (R-28.19); `due` is its date. Null when there is none (limit). */
  at_risk: AtRiskSchema.nullable(),
  /** "Iznos" (R-28.23): the unpaid sum the task puts at risk, a decimal string; null when none (limit). */
  amount: z.string().nullable(),
  /** The sum is only the known part: income tax cannot be computed yet (no statement). Shown with "+". */
  amount_partial: z.boolean(),
});
export type OverviewIssue = z.infer<typeof OverviewIssueSchema>;
/** The returns the firm marks filed per month (business 6.2.1): 1007 and 1002. */
export const FILING_KINDS = ['INCOME_TAX', 'CONTRIBUTIONS', 'VAT'] as const;
export type FilingKind = (typeof FILING_KINDS)[number];

/** Small-entrepreneur income limit in KM (business 02; read from config once the settings slice exists). */
export const SMALL_LIMIT = '100000.00';

export const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, msg('common.required'));
const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg('common.required'));
const nullableMoney = MoneyStringSchema.nullable();
const StatusSchema = z.enum(OBLIGATION_STATUSES).nullable();

/* ---------------- obligations ---------------- */

export const ObligationRowSchema = z.object({
  id: IdSchema,
  period: MonthSchema,
  kind: z.enum(OBLIGATION_KINDS),
  amount: MoneyStringSchema,
  paid_amount: MoneyStringSchema,
  remaining: MoneyStringSchema,
  status: z.enum(OBLIGATION_STATUSES),
  due_date: DateSchema,
  paid_on: DateSchema.nullable(),
  paid_via: z.enum(['MANUAL', 'STATEMENT']).nullable(),
  waived_reason: z.string().nullable(),
  /** Days past the due date while unpaid; 0 otherwise. */
  days_late: z.number().int(),
  version: z.number().int(),
});
export type ObligationRow = z.infer<typeof ObligationRowSchema>;

export const ObligationsInputSchema = z.object({ month: MonthSchema.optional() });
export const ObligationsOutputSchema = z.object({ items: z.array(ObligationRowSchema) });
export const ObligationParamsSchema = SpParamsSchema.extend({ id: IdSchema });

export const MarkPaidSchema = z.object({
  paid_on: DateSchema,
  /** Defaults to the whole remaining amount; a smaller one leaves the charge PAID_PARTLY. */
  amount: MoneyStringSchema.optional(),
  expected_version: z.number().int().min(1),
});
export const UnmarkPaidSchema = z.object({ expected_version: z.number().int().min(1) });
export const WaiveSchema = z.object({ reason: z.string().trim().min(1, msg('common.required')).max(300), expected_version: z.number().int().min(1) });

/** `sp_ids` narrows the run to those entrepreneurs (those the member cannot see are skipped); without it the whole firm. */
export const GenerateSchema = z.object({ month: MonthSchema, sp_ids: z.array(IdSchema).max(500).optional() });
export const GenerateOutputSchema = z.object({ month: MonthSchema, created: z.number().int(), updated: z.number().int(), sps: z.number().int() });

/* ---------------- service fee ---------------- */

export const FeeScheduleItemSchema = z.object({ id: IdSchema, amount: MoneyStringSchema, valid_from_month: MonthSchema, valid_to_month: MonthSchema.nullable() });
export type FeeScheduleItem = z.infer<typeof FeeScheduleItemSchema>;
export const FeeScheduleOutputSchema = z.object({ items: z.array(FeeScheduleItemSchema) });
export const FeeScheduleSetSchema = z.object({ amount: z.string().regex(/^\d{1,12}\.\d{2}$/, msg('invoice_form.err_price')), valid_from_month: MonthSchema });

export const FeeReportRowSchema = z.object({ sp_id: IdSchema, sp_name: z.string(), charged: MoneyStringSchema, paid: MoneyStringSchema, open: MoneyStringSchema, status: StatusSchema });
export const FeeReportOutputSchema = z.object({ month: MonthSchema, items: z.array(FeeReportRowSchema), charged: MoneyStringSchema, paid: MoneyStringSchema, open: MoneyStringSchema });

/* ---------------- monthly overview ---------------- */

export const OverviewRowSchema = z.object({
  id: IdSchema,
  name: z.string(),
  jib: z.string().nullable(),
  owner: z.string(),
  activity_type: z.enum(['PRIMARY', 'SUPPLEMENTARY', 'ADDITIONAL']).nullable(),
  tax_regime: z.enum(TAX_REGIMES),
  pdv_status: z.enum(PDV_STATUSES),
  sp_status: z.string(),
  income: MoneyStringSchema,
  expenses: MoneyStringSchema,
  difference: MoneyStringSchema,
  invoices_issued: z.number().int(),
  invoices_issued_amount: MoneyStringSchema,
  invoices_paid: z.number().int(),
  invoices_paid_amount: MoneyStringSchema,
  limit_ytd: MoneyStringSchema,
  limit_percent: z.number().int(),
  income_tax: MoneyStringSchema,
  income_tax_status: StatusSchema,
  contributions: MoneyStringSchema,
  contributions_status: StatusSchema,
  /** PDV of the month (business 26.5); 0.00 for an SP not in PDV. */
  vat: MoneyStringSchema,
  vat_status: StatusSchema,
  service_fee: MoneyStringSchema,
  service_fee_status: StatusSchema,
  /** What is still unpaid of this month's tax, contributions and fee: the items of `total_due` with `arrears`. */
  income_tax_unpaid: MoneyStringSchema,
  contributions_unpaid: MoneyStringSchema,
  vat_unpaid: MoneyStringSchema,
  service_fee_unpaid: MoneyStringSchema,
  /** Unpaid obligations of earlier months. */
  arrears: MoneyStringSchema,
  /** Unpaid tax + contributions + fee of the month plus arrears. */
  total_due: MoneyStringSchema,
  statements_through: DateSchema.nullable(),
  statements_ok: z.boolean(),
  /** The day until which the month's statement is expected by email (business 30.4, R-30.8); null outside the arrival window: no statement is expected, or it is a task. */
  statement_expected_until: z.string().nullable(),
  review_count: z.number().int(),
  /** The forwarded subset of `review_count`: waiting on the entrepreneur. */
  waiting_sp_count: z.number().int(),
  /** Unpaid obligations of this or an earlier month past their due date. */
  late_count: z.number().int(),
  tax_filed: z.boolean(),
  contributions_filed: z.boolean(),
  /** "PDV prijava predata" (26.5.6); meaningful only for an SP in PDV. */
  vat_filed: z.boolean(),
  /** Tasks open for the member (rows, not units; forwarded lines excluded): the "Čeka vas" column (business 28.6). */
  open_count: z.number().int(),
  /** The four steps of the month with their state, deadline and open tasks (business 28.3, 28.4). */
  steps: MonthStepsSchema,
  /** Every task open for the month, latest deadline last (business 28.5). */
  issues: z.array(OverviewIssueSchema),
  email_status: z.enum(EMAIL_STATUSES),
  email_sent_at: z.string().nullable(),
  /** The month's obligations changed after the email went out (business 8.4). */
  changed_after_send: z.boolean(),
  state: z.enum(OVERVIEW_STATES),
  readiness: z.enum(READINESS),
  /** The SP's YTD collected income passed the limit by the end of this month (business 22.2): shown as "Preko limita". */
  over_limit: z.boolean(),
  /** Where the SP stands in the month for the progress line of "Čeka vas" (business 28.13.6, R-28.28). */
  bucket: z.enum(MONTH_BUCKETS),
});
export type OverviewRow = z.infer<typeof OverviewRowSchema>;

export const OverviewListInputSchema = ListInputSchema.extend({ month: MonthSchema });
export type OverviewListInput = z.infer<typeof OverviewListInputSchema>;
export const OverviewGetSchema = z.object({ month: MonthSchema });

export const OVERVIEW_LIST_FIELDS = {
  name: { type: 'text', sortable: true, filterable: true },
  activity_type: { type: 'enum', sortable: true, filterable: true },
  tax_regime: { type: 'enum', sortable: true, filterable: true },
  pdv_status: { type: 'enum', sortable: true, filterable: true },
  state: { type: 'enum', sortable: true, filterable: true },
  bucket: { type: 'enum', sortable: true, filterable: true },
  sp_status: { type: 'enum', sortable: true, filterable: true },
  prepare_state: { type: 'enum', sortable: true, filterable: true },
  pay_state: { type: 'enum', sortable: true, filterable: true },
  statement_expected_until: { type: 'date', sortable: true, filterable: true },
  statements_through: { type: 'date', sortable: true, filterable: true },
  pay_due: { type: 'date', sortable: true, filterable: true },
  email_sent_at: { type: 'date', sortable: true, filterable: true },
  readiness: { type: 'enum', sortable: true, filterable: true },
  email_status: { type: 'enum', sortable: true, filterable: true },
  income: { type: 'money', sortable: true, filterable: true },
  expenses: { type: 'money', sortable: true, filterable: true },
  difference: { type: 'money', sortable: true, filterable: true },
  invoices_issued: { type: 'number', sortable: true, filterable: true },
  invoices_paid: { type: 'number', sortable: true, filterable: true },
  income_tax: { type: 'money', sortable: true, filterable: true },
  contributions: { type: 'money', sortable: true, filterable: true },
  vat: { type: 'money', sortable: true, filterable: true },
  service_fee: { type: 'money', sortable: true, filterable: true },
  income_tax_unpaid: { type: 'money', sortable: true, filterable: true },
  contributions_unpaid: { type: 'money', sortable: true, filterable: true },
  vat_unpaid: { type: 'money', sortable: true, filterable: true },
  service_fee_unpaid: { type: 'money', sortable: true, filterable: true },
  arrears: { type: 'money', sortable: true, filterable: true },
  total_due: { type: 'money', sortable: true, filterable: true },
  limit_percent: { type: 'number', sortable: true, filterable: true },
  review_count: { type: 'number', sortable: true, filterable: true },
  open_count: { type: 'number', sortable: true, filterable: true },
  tax_filed: { type: 'boolean', sortable: true, filterable: true },
  contributions_filed: { type: 'boolean', sortable: true, filterable: true },
  vat_filed: { type: 'boolean', sortable: true, filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

export const OverviewSetFilingSchema = z.object({
  month: MonthSchema,
  sp_ids: z.array(IdSchema).min(1).max(500),
  kind: z.enum(FILING_KINDS),
  filed: z.boolean(),
});
export type OverviewSetFiling = z.infer<typeof OverviewSetFilingSchema>;

/* ---------------- email run ---------------- */

export const EmailPreviewLineSchema = z.object({ kind: z.enum(OBLIGATION_KINDS), period: MonthSchema, amount: MoneyStringSchema, due_date: DateSchema, arrears: z.boolean() });
/** The email body exactly as sent: paragraphs of lines and tables (business 8.3: the obligations are a table). */
export const EmailBodyBlockSchema = z.union([
  z.object({ lines: z.array(z.string()) }),
  z.object({ table: z.object({ head: z.array(z.string()), rows: z.array(z.array(z.string())), foot: z.array(z.string()).optional(), align: z.array(z.enum(['left', 'right'])) }) }),
]);
export type EmailBodyBlock = z.infer<typeof EmailBodyBlockSchema>;
/** A file that goes with the email; `data_base64` lets the preview open it. */
export const EmailFileSchema = z.object({ filename: z.string(), content_type: z.string(), size: z.number().int().nonnegative(), data_base64: z.string() });
export type EmailFile = z.infer<typeof EmailFileSchema>;
export const EmailPreviewSchema = z.object({
  to: z.array(z.string()),
  subject: z.string(),
  text: z.string(),
  blocks: z.array(EmailBodyBlockSchema),
  attachments: z.array(EmailFileSchema),
  /** SP data the payment slips need and that is not filled in: the email goes without the slips until it is. */
  attachments_missing: z.array(z.string()),
  lines: z.array(EmailPreviewLineSchema),
  month_amount: MoneyStringSchema,
  total: MoneyStringSchema,
});
export type EmailPreview = z.infer<typeof EmailPreviewSchema>;

export const EmailRunStartSchema = z.object({
  month: MonthSchema,
  /** Omit for "everyone ready". */
  sp_ids: z.array(IdSchema).min(1).max(500).optional(),
  /** "Pošalji ponovo": include SPs already sent for the month. */
  resend: z.boolean().default(false),
});
export const EmailRunItemSchema = z.object({
  sp_id: IdSchema, sp_name: z.string(), status: z.enum(['QUEUED', 'SENT', 'FAILED']), attempts: z.number().int(), last_error: z.string().nullable(),
  sent_at: z.string().nullable(), total: MoneyStringSchema,
});
export const EmailRunStatusSchema = z.object({
  month: MonthSchema, queued: z.number().int(), sent: z.number().int(), failed: z.number().int(), total_amount: MoneyStringSchema,
  /** Present while a run is in flight or finished for the month. */
  items: z.array(EmailRunItemSchema),
});
export type EmailRunStatus = z.infer<typeof EmailRunStatusSchema>;
export const EmailRunMonthSchema = z.object({ month: MonthSchema });
export const EmailRunStartOutputSchema = z.object({ queued: z.number().int(), skipped: z.number().int(), total_amount: MoneyStringSchema });

/* ---------------- SP dashboard ---------------- */

export const ATTENTION_KINDS = [
  'OBLIGATION_LATE', 'OBLIGATION_DUE_SOON', 'REVIEW_OPEN', 'STATEMENT_MISSING', 'INVOICES_OVERDUE', 'INVOICES_NOT_SENT', 'EXPENSES_UNCATEGORIZED',
  'LIMIT_THRESHOLD', 'SP_DATA_MISSING', 'RATE_MISSING',
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];
export const LIMIT_STATES = ['SAFE', 'NEAR', 'PROJECTED_OVER', 'OVER'] as const;

export const DashboardInputSchema = z.object({ month: MonthSchema.optional() });
export const DashboardSchema = z.object({
  today: DateSchema,
  month: MonthSchema,
  sp: z.object({ name: z.string(), owner_name: z.string(), activity_code: z.string().nullable(), municipality: z.string().nullable(), small_entrepreneur: z.boolean(), tax_regime: z.enum(TAX_REGIMES), pdv_status: z.enum(PDV_STATUSES) }),
  hero: z.object({ income: MoneyStringSchema, expenses: MoneyStringSchema, difference: MoneyStringSchema }),
  limit: z.object({
    ytd: MoneyStringSchema, limit: MoneyStringSchema, percent: z.number(), remaining: MoneyStringSchema,
    /** From day 31 of the year; null before. */
    projected: nullableMoney, state: z.enum(LIMIT_STATES),
  }),
  attention: z.array(z.object({
    kind: z.enum(ATTENTION_KINDS), count: z.number().int(), amount: nullableMoney,
    /** Free parameters of the message (a period, days late, the oldest age). */
    params: z.record(z.string(), z.union([z.string(), z.number()])),
  })),
  receivables: z.object({
    total: MoneyStringSchema, count: z.number().int(), in_time: MoneyStringSchema, late_1_30: MoneyStringSchema, late_30_plus: MoneyStringSchema,
    oldest_days: z.number().int(),
    top: z.array(z.object({ id: IdSchema, number: z.string().nullable(), customer: z.string(), amount: MoneyStringSchema, currency: z.string(), days_late: z.number().int() })),
  }),
  monthly: z.array(z.object({ month: MonthSchema, income: MoneyStringSchema, expenses: MoneyStringSchema, ytd: MoneyStringSchema })),
  /** Top 5 customers of the year (name null = income without a customer); everything else is `by_customer_others`. */
  by_customer: z.array(z.object({ customer_id: IdSchema.nullable(), name: z.string().nullable(), total: MoneyStringSchema })),
  by_customer_others: MoneyStringSchema,
  by_category: z.array(z.object({ category: z.string().nullable(), name_ba: z.string().nullable(), name_en: z.string().nullable(), total: MoneyStringSchema })),
  year: z.object({
    income: MoneyStringSchema, expenses: MoneyStringSchema, difference: MoneyStringSchema, taxes_paid: MoneyStringSchema, contributions_paid: MoneyStringSchema,
    invoices_issued: z.number().int(), paid_on_time_percent: z.number().nullable(), avg_days_to_collect: z.number().nullable(), avg_monthly_income: MoneyStringSchema,
  }),
  obligations: z.object({ month: MonthSchema, items: z.array(ObligationRowSchema) }),
});
export type Dashboard = z.infer<typeof DashboardSchema>;

/* ---------------- operations ---------------- */

const E = ['NOT_FOUND', 'FORBIDDEN'] as const;

export const overviewList = defineOperation({
  name: 'overview.list', method: 'POST', path: '/firm/overview/query', scope: 'firm', permission: 'overview:read',
  body: OverviewListInputSchema, output: listOutputSchema(OverviewRowSchema), read: true, errors: ['VALIDATION_FAILED', 'FORBIDDEN'], mcp: { expose: true },
});
export const overviewGet = defineOperation({
  name: 'overview.get', method: 'POST', path: '/firm/overview/:spId', scope: 'firm', permission: 'overview:read',
  params: SpParamsSchema, body: OverviewGetSchema, output: OverviewRowSchema, read: true, errors: [...E], mcp: { expose: true },
});
/** Marks the month's tax or contributions return filed (or not) for one or many entrepreneurs (business 6.2.1). */
export const overviewSetFiling = defineOperation({
  name: 'overview.set_filing', method: 'POST', path: '/firm/overview/filing', scope: 'firm', permission: 'obligations:write',
  body: OverviewSetFilingSchema, output: z.object({ changed: z.number().int() }), read: false,
  errors: ['VALIDATION_FAILED', 'FORBIDDEN'], events: ['month.filed', 'month.unfiled'],
});
export const obligationsList = defineOperation({
  name: 'obligations.list', method: 'POST', path: '/sp/:spId/obligations/query', scope: 'sp', permission: 'obligations:read',
  params: SpParamsSchema, body: ObligationsInputSchema, output: ObligationsOutputSchema, read: true, errors: [...E], mcp: { expose: true },
});
export const obligationsMarkPaid = defineOperation({
  name: 'obligations.mark_paid', method: 'POST', path: '/sp/:spId/obligations/:id/pay', scope: 'sp', permission: 'obligations:write',
  params: ObligationParamsSchema, body: MarkPaidSchema, output: ObligationRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', ...E], events: ['obligation.paid'],
});
/** Undoes a manual payment: the charge is OPEN again. A payment matched from a bank statement is undone there, not here. */
export const obligationsUnmarkPaid = defineOperation({
  name: 'obligations.unmark_paid', method: 'POST', path: '/sp/:spId/obligations/:id/unpay', scope: 'sp', permission: 'obligations:write',
  params: ObligationParamsSchema, body: UnmarkPaidSchema, output: ObligationRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', ...E], events: ['obligation.unpaid'],
});
export const obligationsWaive = defineOperation({
  name: 'obligations.waive', method: 'POST', path: '/sp/:spId/obligations/:id/waive', scope: 'sp', permission: 'obligations:manage',
  params: ObligationParamsSchema, body: WaiveSchema, output: ObligationRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', ...E], events: ['obligation.waived'],
});
export const obligationsGenerate = defineOperation({
  name: 'obligations.generate', method: 'POST', path: '/firm/obligations/generate', scope: 'firm', permission: 'obligations:write',
  body: GenerateSchema, output: GenerateOutputSchema, read: false, idempotent: true, errors: ['VALIDATION_FAILED', 'FORBIDDEN'], events: ['obligations.generated'],
});
export const feeSchedule = defineOperation({
  name: 'fees.schedule', method: 'GET', path: '/sp/:spId/fee-schedule', scope: 'sp', permission: 'obligations:read',
  params: SpParamsSchema, output: FeeScheduleOutputSchema, read: true, errors: [...E], mcp: { expose: true },
});
export const feeSetSchedule = defineOperation({
  name: 'fees.set_schedule', method: 'PUT', path: '/sp/:spId/fee-schedule', scope: 'sp', permission: 'obligations:manage',
  params: SpParamsSchema, body: FeeScheduleSetSchema, output: FeeScheduleOutputSchema, read: false, errors: ['VALIDATION_FAILED', ...E], events: ['fee_schedule.changed'],
});
/** @deprecated Naplata reads `fees.collection_*` (tech 16.4); kept for MCP callers. */
export const feeReport = defineOperation({
  name: 'fees.report', method: 'POST', path: '/firm/fees/report', scope: 'firm', permission: 'email_run:read',
  body: EmailRunMonthSchema, output: FeeReportOutputSchema, read: true, errors: ['VALIDATION_FAILED', 'FORBIDDEN'], mcp: { expose: true },
});
export const emailRunReadiness = defineOperation({
  name: 'email_run.readiness', method: 'POST', path: '/firm/email-run/readiness', scope: 'firm', permission: 'email_run:read',
  body: OverviewListInputSchema, output: listOutputSchema(OverviewRowSchema), read: true, errors: ['VALIDATION_FAILED', 'FORBIDDEN'],
});
export const emailRunPreview = defineOperation({
  name: 'email_run.preview', method: 'POST', path: '/sp/:spId/email-run/preview', scope: 'sp', permission: 'email_run:read',
  params: SpParamsSchema, body: EmailRunMonthSchema, output: EmailPreviewSchema, read: true, errors: ['INVALID_STATE', ...E],
});
export const emailRunStart = defineOperation({
  name: 'email_run.start', method: 'POST', path: '/firm/email-run', scope: 'firm', permission: 'email_run:send',
  body: EmailRunStartSchema, output: EmailRunStartOutputSchema, read: false, errors: ['VALIDATION_FAILED', 'FORBIDDEN'], events: ['obligation_email.queued'],
});
export const emailRunStatus = defineOperation({
  name: 'email_run.status', method: 'POST', path: '/firm/email-run/status', scope: 'firm', permission: 'email_run:read',
  body: EmailRunMonthSchema, output: EmailRunStatusSchema, read: true, errors: ['VALIDATION_FAILED', 'FORBIDDEN'],
});
export const emailRunRetry = defineOperation({
  name: 'email_run.retry_failed', method: 'POST', path: '/firm/email-run/retry', scope: 'firm', permission: 'email_run:send',
  body: EmailRunMonthSchema, output: EmailRunStartOutputSchema, read: false, errors: ['VALIDATION_FAILED', 'FORBIDDEN'], events: ['obligation_email.queued'],
});
export const dashboardGet = defineOperation({
  name: 'dashboard.get', method: 'POST', path: '/sp/:spId/dashboard', scope: 'sp', permission: 'dashboard:read',
  params: SpParamsSchema, body: DashboardInputSchema, output: DashboardSchema, read: true, errors: ['VALIDATION_FAILED', ...E], mcp: { expose: true },
});
