import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { MonthSchema } from './obligations';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });
const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg('common.required'));

/**
 * Fee collection, "Naplata" (business 29, tech 16): the firm's own side of the service fee. Everything is read from
 * the `SERVICE_FEE` obligations and their payments; the screen is organised by collection month (the month a charge
 * is due), and every figure names the service month it is for.
 */

/** State of one charge (business 29.5), first that applies. `NO_CHARGE`: nothing due this collection month. */
export const FEE_STATES = ['WAIVED', 'PAID', 'PAID_PARTLY', 'NOT_DUE', 'NOT_CONFIRMED', 'LATE', 'NO_FEE', 'NO_CHARGE'] as const;
export type FeeState = (typeof FEE_STATES)[number];
/** Where an entrepreneur stands, for the tabs: still owes, settled, or has no fee. */
export const FEE_STANDINGS = ['OWING', 'SETTLED', 'NO_FEE'] as const;
export type FeeStanding = (typeof FEE_STANDINGS)[number];
/** Age of what is owed (business 29.4.1, R-29.6). */
export const FEE_AGE_BUCKETS = ['not_due', 'd1_30', 'd31_60', 'd61_90', 'd90_plus'] as const;
export type FeeAgeBucket = (typeof FEE_AGE_BUCKETS)[number];
export const FEE_PAYMENT_SOURCES = ['MANUAL', 'STATEMENT'] as const;

export const FeeMonthSchema = z.object({ month: MonthSchema });

export const FeeCollectionSummarySchema = z.object({
  month: MonthSchema,
  /** The service month whose charges fall due in `month`. */
  service_month: MonthSchema,
  /** No charge exists yet for the month: `expected` is projected from the fee schedules (R-29.7). */
  projected: z.boolean(),
  due_date: DateSchema.nullable(),
  expected: MoneyStringSchema,
  expected_sps: z.number().int(),
  collected: MoneyStringSchema,
  remaining: MoneyStringSchema,
  arrears: MoneyStringSchema,
  arrears_sps: z.number().int(),
  owed: MoneyStringSchema,
  owed_sps: z.number().int(),
  cash_in: MoneyStringSchema,
  cash_in_count: z.number().int(),
  not_confirmed_sps: z.number().int(),
  no_fee_sps: z.number().int(),
  aging: z.object({ not_due: MoneyStringSchema, d1_30: MoneyStringSchema, d31_60: MoneyStringSchema, d61_90: MoneyStringSchema, d90_plus: MoneyStringSchema }),
  /** The 12 collection months ending with `month`, oldest first. */
  trend: z.array(z.object({ month: MonthSchema, expected: MoneyStringSchema, collected: MoneyStringSchema })),
});
export type FeeCollectionSummary = z.infer<typeof FeeCollectionSummarySchema>;

export const FeeCollectionRowSchema = z.object({
  /** The entrepreneur's id: one row per entrepreneur. */
  id: IdSchema,
  sp_name: z.string(),
  sp_jib: z.string().nullable(),
  sp_status: z.string(),
  assignee_name: z.string().nullable(),
  /** Schedule amount for the service month; null when the entrepreneur has no fee. */
  fee_amount: MoneyStringSchema.nullable(),
  obligation_id: IdSchema.nullable(),
  version: z.number().int().nullable(),
  charged: MoneyStringSchema,
  paid: MoneyStringSchema,
  state: z.enum(FEE_STATES),
  standing: z.enum(FEE_STANDINGS).nullable(),
  due_date: DateSchema.nullable(),
  arrears: MoneyStringSchema,
  arrears_months: z.number().int(),
  owed: MoneyStringSchema,
  oldest_period: MonthSchema.nullable(),
  oldest_days: z.number().int().nullable(),
  age_bucket: z.enum(FEE_AGE_BUCKETS).nullable(),
  last_paid_on: DateSchema.nullable(),
  last_paid_amount: MoneyStringSchema.nullable(),
  last_paid_source: z.enum(FEE_PAYMENT_SOURCES).nullable(),
  statements_through: DateSchema.nullable(),
});
export type FeeCollectionRow = z.infer<typeof FeeCollectionRowSchema>;

export const FEE_COLLECTION_LIST_FIELDS = {
  sp_name: { type: 'text', sortable: true, filterable: true },
  sp_id: { type: 'enum', sortable: false, filterable: true },
  sp_status: { type: 'enum', sortable: true, filterable: true },
  assignee_id: { type: 'enum', sortable: false, filterable: true },
  fee_amount: { type: 'money', sortable: true, filterable: true },
  charged: { type: 'money', sortable: true, filterable: true },
  paid: { type: 'money', sortable: true, filterable: true },
  state: { type: 'enum', sortable: true, filterable: true },
  standing: { type: 'enum', sortable: true, filterable: true },
  arrears: { type: 'money', sortable: true, filterable: true },
  owed: { type: 'money', sortable: true, filterable: true },
  oldest_days: { type: 'number', sortable: true, filterable: true },
  age_bucket: { type: 'enum', sortable: false, filterable: true },
  last_paid_on: { type: 'date', sortable: true, filterable: true },
  statements_through: { type: 'date', sortable: true, filterable: true },
  due_date: { type: 'date', sortable: true, filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

export const FeeCollectionListInputSchema = ListInputSchema.extend({ month: MonthSchema });

export const FeeLedgerPaymentSchema = z.object({
  id: IdSchema, amount: MoneyStringSchema, paid_on: DateSchema, source: z.enum(FEE_PAYMENT_SOURCES), statement_line_id: IdSchema.nullable(), note: z.string().nullable(),
});
export const FeeLedgerItemSchema = z.object({
  obligation_id: IdSchema,
  version: z.number().int(),
  period: MonthSchema,
  due_date: DateSchema,
  amount: MoneyStringSchema,
  paid_amount: MoneyStringSchema,
  state: z.enum(FEE_STATES),
  waived_reason: z.string().nullable(),
  payments: z.array(FeeLedgerPaymentSchema),
  /** What is still owed after this charge, counting every older one (oldest first); waived charges add nothing. */
  balance: MoneyStringSchema,
});
export type FeeLedgerItem = z.infer<typeof FeeLedgerItemSchema>;
export const FeeLedgerSchema = z.object({
  sp_id: IdSchema,
  sp_name: z.string(),
  current_fee: z.object({ amount: MoneyStringSchema, from_month: MonthSchema.nullable() }).nullable(),
  totals: z.object({ charged: MoneyStringSchema, paid: MoneyStringSchema, waived: MoneyStringSchema, owed: MoneyStringSchema }),
  /** Newest first. */
  items: z.array(FeeLedgerItemSchema),
});
export type FeeLedger = z.infer<typeof FeeLedgerSchema>;

export const FeeRecordPaymentSchema = z.object({
  amount: MoneyStringSchema,
  paid_on: DateSchema,
  note: z.string().trim().max(300).optional(),
  /** True: only show how the amount would be split; nothing is written. */
  preview: z.boolean().default(false),
});
export type FeeRecordPayment = z.input<typeof FeeRecordPaymentSchema>;
export const FeeRecordPaymentOutputSchema = z.object({
  allocation: z.array(z.object({ obligation_id: IdSchema, period: MonthSchema, amount: MoneyStringSchema, settles: z.boolean() })),
  owed_before: MoneyStringSchema,
  owed_after: MoneyStringSchema,
});
export type FeeRecordPaymentOutput = z.infer<typeof FeeRecordPaymentOutputSchema>;

export const FeeMarkPaidBulkSchema = z.object({ month: MonthSchema, sp_ids: z.array(IdSchema).min(1).max(500), paid_on: DateSchema });

/* ---------------- operations ---------------- */

const FIRM_ERRORS = ['VALIDATION_FAILED', 'FORBIDDEN'] as const;

export const feesCollectionSummary = defineOperation({
  name: 'fees.collection_summary', method: 'POST', path: '/firm/fees/collection/summary', scope: 'firm', permission: 'fees:read',
  body: FeeMonthSchema, output: FeeCollectionSummarySchema, read: true, errors: [...FIRM_ERRORS], mcp: { expose: true },
});
export const feesCollectionList = defineOperation({
  name: 'fees.collection_list', method: 'POST', path: '/firm/fees/collection/query', scope: 'firm', permission: 'fees:read',
  body: FeeCollectionListInputSchema, output: listOutputSchema(FeeCollectionRowSchema), read: true, errors: [...FIRM_ERRORS], mcp: { expose: true },
});
export const feesLedger = defineOperation({
  name: 'fees.ledger', method: 'GET', path: '/sp/:spId/fees/ledger', scope: 'sp', permission: 'fees:read',
  params: SpParamsSchema, output: FeeLedgerSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
/** "Evidentiraj uplatu": one amount, split over the open charges oldest first (business 29.8). */
export const feesRecordPayment = defineOperation({
  name: 'fees.record_payment', method: 'POST', path: '/sp/:spId/fees/payments', scope: 'sp', permission: 'fees:read',
  params: SpParamsSchema, body: FeeRecordPaymentSchema, output: FeeRecordPaymentOutputSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['fee.payment_recorded'],
});
export const feesMarkPaidBulk = defineOperation({
  name: 'fees.mark_paid_bulk', method: 'POST', path: '/firm/fees/collection/mark-paid', scope: 'firm', permission: 'fees:read',
  body: FeeMarkPaidBulkSchema, output: z.object({ paid: z.number().int(), skipped: z.number().int() }), read: false,
  errors: [...FIRM_ERRORS], events: ['obligation.paid'],
});
