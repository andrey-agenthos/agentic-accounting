import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { INCOME_BOOK_VERSIONS } from './books';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });

/** Amount columns of the legal book (business 13.2). `pdv` is always 0 for a small SP and is never typed. */
export const INCOME_BOOK_COLUMNS = ['products', 'goods', 'services', 'other', 'financial'] as const;
export type IncomeBookColumn = (typeof INCOME_BOOK_COLUMNS)[number];
export const INCOME_SOURCES = ['STATEMENT', 'MANUAL', 'INVOICE_MANUAL', 'CASH_REPORT', 'REFUND'] as const;
export type IncomeSource = (typeof INCOME_SOURCES)[number];
export const INCOME_STATUSES = ['ACTIVE', 'STORNO'] as const;
export type IncomeStatus = (typeof INCOME_STATUSES)[number];

/** Only these are typed or imported by hand; amounts of the other sources come from the bank or the invoice (business 13.4). */
export const isHandEditable = (source: IncomeSource): boolean => source === 'MANUAL' || source === 'CASH_REPORT';

const positiveMoney = z.string().regex(/^\d{1,12}\.\d{2}$/, msg('invoice_form.err_price')).refine((v) => Number(v) > 0, msg('invoice_form.err_price'));
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg('common.required'));

export const IncomeEntryCreateSchema = z.object({
  posted_at: date,
  description: z.string().trim().min(1, msg('income_form.err_description')).max(500),
  column: z.enum(INCOME_BOOK_COLUMNS).default('services'),
  amount: positiveMoney,
  customer_id: IdSchema.optional(),
});
export type IncomeEntryInput = z.input<typeof IncomeEntryCreateSchema>;

/** `posted_at` and `amount` apply to hand entries only; a statement or invoice entry takes both from its source (13.4). */
export const IncomeEntryUpdateSchema = z.object({
  expected_version: z.number().int().min(1),
  description: z.string().trim().min(1, msg('income_form.err_description')).max(500),
  column: z.enum(INCOME_BOOK_COLUMNS),
  posted_at: date.optional(),
  amount: positiveMoney.optional(),
});

export const IncomeEntryRowSchema = z.object({
  id: IdSchema,
  year: z.number().int(),
  entry_number: z.number().int(),
  posted_at: z.string(),
  description: z.string(),
  products: MoneyStringSchema,
  goods: MoneyStringSchema,
  services: MoneyStringSchema,
  other: MoneyStringSchema,
  financial: MoneyStringSchema,
  pdv: MoneyStringSchema,
  total: MoneyStringSchema,
  /** Column 10 of the official form (business 26.3): columns 5-9, without PDV. */
  total_net: MoneyStringSchema,
  source: z.enum(INCOME_SOURCES),
  status: z.enum(INCOME_STATUSES),
  invoice_id: IdSchema.nullable(),
  invoice_number: z.string().nullable(),
  customer_id: IdSchema.nullable(),
  customer: z.string().nullable(),
  statement_line_id: IdSchema.nullable(),
  version: z.number().int(),
});
export type IncomeEntryRow = z.infer<typeof IncomeEntryRowSchema>;

export const IncomeEntryDetailSchema = IncomeEntryRowSchema.extend({
  storno_at: z.string().nullable(),
  storno_reason: z.string().nullable(),
  created_at: z.string(),
  created_by_system: z.boolean(),
});
export type IncomeEntryDetail = z.infer<typeof IncomeEntryDetailSchema>;

const ColumnTotalsSchema = z.object({ products: MoneyStringSchema, goods: MoneyStringSchema, services: MoneyStringSchema, other: MoneyStringSchema, financial: MoneyStringSchema, pdv: MoneyStringSchema, total: MoneyStringSchema, total_net: MoneyStringSchema });
export const IncomeSummarySchema = z.object({
  year: z.number().int(),
  /** Years that have entries, newest first; the current year is always offered. */
  years: z.array(z.number().int()),
  months: z.array(ColumnTotalsSchema.extend({ month: z.number().int().min(1).max(12), count: z.number().int(), ytd: MoneyStringSchema })),
  totals: ColumnTotalsSchema,
  count: z.number().int(),
  /** Reconciliation widget (business 13.5): paid invoices whose payments have no live entry. */
  payments_without_entry: z.number().int(),
  /** The firm's income book layout (business 26.3): the one setting the screen, PDF and export follow. */
  income_book_version: z.enum(INCOME_BOOK_VERSIONS),
});
export type IncomeSummary = z.infer<typeof IncomeSummarySchema>;

export const IncomeEntryRowParamsSchema = SpParamsSchema.extend({ id: IdSchema });
const FromPaymentSchema = z.object({ payment_id: IdSchema });

/** Allowlist for sort and filter; the web list definition declares the same keys. */
export const INCOME_LIST_FIELDS = {
  year: { type: 'number', filterable: true },
  entry_number: { type: 'number', sortable: true, filterable: true },
  posted_at: { type: 'date', sortable: true, filterable: true },
  description: { type: 'text', sortable: true, filterable: true },
  products: { type: 'money', sortable: true, filterable: true },
  goods: { type: 'money', sortable: true, filterable: true },
  services: { type: 'money', sortable: true, filterable: true },
  other: { type: 'money', sortable: true, filterable: true },
  financial: { type: 'money', sortable: true, filterable: true },
  pdv: { type: 'money', sortable: true, filterable: true },
  total: { type: 'money', sortable: true, filterable: true },
  total_net: { type: 'money', sortable: true, filterable: true },
  source: { type: 'enum', filterable: true },
  status: { type: 'enum', filterable: true },
  customer_id: { type: 'enum', filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

export const incomeBookList = defineOperation({
  name: 'income_book.list', method: 'POST', path: '/sp/:spId/income-book/query', scope: 'sp', permission: 'income_book:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(IncomeEntryRowSchema), read: true,
  errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const incomeBookSummary = defineOperation({
  name: 'income_book.summary', method: 'POST', path: '/sp/:spId/income-book/summary', scope: 'sp', permission: 'income_book:read',
  params: SpParamsSchema, body: z.object({ year: z.number().int().min(2000).max(2100) }), output: IncomeSummarySchema, read: true,
  errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const incomeBookGet = defineOperation({
  name: 'income_book.get', method: 'GET', path: '/sp/:spId/income-book/:id', scope: 'sp', permission: 'income_book:read',
  params: IncomeEntryRowParamsSchema, output: IncomeEntryDetailSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const incomeBookCreate = defineOperation({
  name: 'income_book.create', method: 'POST', path: '/sp/:spId/income-book', scope: 'sp', permission: 'income_book:write',
  params: SpParamsSchema, body: IncomeEntryCreateSchema, output: IncomeEntryDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'], events: ['income_entry.created'],
});
export const incomeBookFromPayment = defineOperation({
  name: 'income_book.from_payment', method: 'POST', path: '/sp/:spId/income-book/from-payment', scope: 'sp', permission: 'income_book:write',
  params: SpParamsSchema, body: FromPaymentSchema, output: IncomeEntryDetailSchema, read: false,
  errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['income_entry.created'],
});
export const incomeBookUpdate = defineOperation({
  name: 'income_book.update', method: 'PUT', path: '/sp/:spId/income-book/:id', scope: 'sp', permission: 'income_book:write',
  params: IncomeEntryRowParamsSchema, body: IncomeEntryUpdateSchema, output: IncomeEntryDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['income_entry.updated'],
});
/** A deleted entry keeps its number and is shown struck through (business 13.2, AC-13.3). */
export const incomeBookStorno = defineOperation({
  name: 'income_book.storno', method: 'DELETE', path: '/sp/:spId/income-book/:id', scope: 'sp', permission: 'income_book:write',
  params: IncomeEntryRowParamsSchema, output: IncomeEntryDetailSchema, read: false,
  errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['income_entry.stornoed'],
});
