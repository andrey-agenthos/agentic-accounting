import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { CurrencySchema, IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { INCOME_COLUMNS } from './customers';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });

export const INVOICE_TYPES = ['INVOICE', 'PROFORMA'] as const;
export type InvoiceType = (typeof INVOICE_TYPES)[number];
export const INVOICE_STATUS_VALUES = ['DRAFT', 'ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID', 'DECLINED', 'CANCELLED'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUS_VALUES)[number];
export const INVOICE_SOURCES = ['CREATED', 'UPLOADED'] as const;

/** Open = still expecting money; only these can be overdue (business 17.1.2). */
export const OPEN_INVOICE_STATUSES: readonly InvoiceStatus[] = ['ISSUED', 'SENT', 'PARTIALLY_PAID'];

/** Statuses a user can set by hand through `invoices.set_status`. PAID and PARTIALLY_PAID come only from payments. */
export const MANUAL_STATUSES = ['ISSUED', 'SENT', 'DECLINED', 'CANCELLED'] as const;
export type ManualStatus = (typeof MANUAL_STATUSES)[number];

/** Allowed hand transitions (business 17.1.2), shared by the server and the status dropdown. */
export function canSetStatus(from: InvoiceStatus, to: ManualStatus, hasPayments: boolean): boolean {
  if (hasPayments) return false;
  switch (to) {
    case 'ISSUED': return from === 'DRAFT' || from === 'CANCELLED' || from === 'DECLINED';
    case 'SENT': return from === 'ISSUED';
    case 'DECLINED':
    case 'CANCELLED': return from === 'ISSUED' || from === 'SENT';
  }
}
/** Payments can be recorded on an open invoice (a PROFORMA never takes payments). */
export const canPay = (status: InvoiceStatus, type: InvoiceType): boolean => type === 'INVOICE' && OPEN_INVOICE_STATUSES.includes(status);
/** Lines of an invoice with payments are never edited in place (business 17.1.2). */
export const isEditable = (status: InvoiceStatus, hasPayments: boolean): boolean => !hasPayments && ['DRAFT', 'ISSUED', 'SENT'].includes(status);

/** The CBBH currency-board peg; other currencies have no fixed rate, so no BAM figure (display only). */
export const EUR_BAM_RATE = '1.95583';

const quantity = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, msg('invoice_form.err_qty')).refine((v) => Number(v) > 0, msg('invoice_form.err_qty'));
const price = z.string().regex(/^\d{1,12}\.\d{2}$/, msg('invoice_form.err_price'));
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const InvoiceLineInputSchema = z.object({
  description: z.string().trim().min(1, msg('invoice_form.err_description')).max(500),
  quantity,
  unit: z.string().trim().max(20).optional(),
  unit_price: price,
});

const InvoiceFieldsSchema = z.object({
  type: z.enum(INVOICE_TYPES).default('INVOICE'),
  customer_id: IdSchema,
  /** Optional: auto-assigned on issuing (business 17.2.2). */
  number: z.string().trim().max(40).optional(),
  issued_at: date,
  due_at: date,
  currency: CurrencySchema.optional(),
  income_column: z.enum(INCOME_COLUMNS).optional(),
  language: z.enum(['ba', 'en']).optional(),
  notes: z.string().trim().max(2000).optional(),
  fiscal_receipt_number: z.string().trim().max(60).optional(),
  lines: z.array(InvoiceLineInputSchema).min(1, msg('invoice_form.err_lines')).max(100),
});

const dueAfterIssue = (v: { issued_at: string; due_at: string }, ctx: z.RefinementCtx) => {
  if (v.due_at < v.issued_at) ctx.addIssue({ code: 'custom', path: ['due_at'], ...msg('invoice_form.err_due') });
};

export const InvoiceCreateSchema = InvoiceFieldsSchema.extend({ issue: z.boolean().default(false) }).superRefine(dueAfterIssue);
export const InvoiceUpdateSchema = InvoiceFieldsSchema.extend({ expected_version: z.number().int().min(1) }).superRefine(dueAfterIssue);
export type InvoiceInput = z.infer<typeof InvoiceCreateSchema>;

export const InvoiceStatusChangeSchema = z
  .object({ status: z.enum(MANUAL_STATUSES), reason: z.string().trim().max(500).optional(), expected_version: z.number().int().min(1) })
  .superRefine((v, ctx) => {
    if ((v.status === 'DECLINED' || v.status === 'CANCELLED') && !v.reason) ctx.addIssue({ code: 'custom', path: ['reason'], ...msg('common.required') });
  });
export const InvoicePaymentInputSchema = z.object({
  paid_on: date,
  /** Omit to pay the whole open amount. */
  amount: price.optional(),
  /** "Dodati u knjigu prihoda?" (business 13.3.2). On by default; a foreign currency without a rate is skipped. */
  add_to_book: z.boolean().default(true),
  expected_version: z.number().int().min(1),
});

export const InvoiceRowSchema = z.object({
  id: IdSchema,
  type: z.enum(INVOICE_TYPES),
  number: z.string().nullable(),
  customer_id: IdSchema,
  customer: z.string(),
  issued_at: z.string(),
  due_at: z.string(),
  currency: CurrencySchema,
  amount: MoneyStringSchema,
  amount_bam: MoneyStringSchema.nullable(),
  paid_amount: MoneyStringSchema,
  open_amount: MoneyStringSchema,
  status: z.enum(INVOICE_STATUS_VALUES),
  /** Whole days past the due date for an open invoice, else null (the red overlay badge, business 17.1.2). */
  overdue_days: z.number().int().nullable(),
  source: z.enum(INVOICE_SOURCES),
  version: z.number().int(),
});
export type InvoiceRow = z.infer<typeof InvoiceRowSchema>;

export const InvoiceLineSchema = z.object({
  position: z.number().int(),
  description: z.string(),
  quantity: z.string(),
  unit: z.string().nullable(),
  unit_price: MoneyStringSchema,
  amount: MoneyStringSchema,
});
export const InvoicePaymentSchema = z.object({ id: IdSchema, paid_on: z.string(), amount: MoneyStringSchema, source: z.enum(['MANUAL', 'STATEMENT']) });
export type InvoicePayment = z.infer<typeof InvoicePaymentSchema>;

export const InvoiceDetailSchema = InvoiceRowSchema.extend({
  income_column: z.enum(INCOME_COLUMNS),
  language: z.enum(['ba', 'en']),
  notes: z.string().nullable(),
  status_reason: z.string().nullable(),
  fiscal_receipt_number: z.string().nullable(),
  paid_at: z.string().nullable(),
  sent_at: z.string().nullable(),
  created_at: z.string(),
  lines: z.array(InvoiceLineSchema),
  payments: z.array(InvoicePaymentSchema),
});
export type InvoiceDetail = z.infer<typeof InvoiceDetailSchema>;

/** Allowlist for sort and filter; the web list definition declares the same keys. */
export const INVOICE_LIST_FIELDS = {
  number: { type: 'text', sortable: true, filterable: true },
  customer: { type: 'text', sortable: true, filterable: true },
  customer_id: { type: 'enum', filterable: true },
  type: { type: 'enum', sortable: true, filterable: true },
  status: { type: 'enum', sortable: true, filterable: true },
  overdue: { type: 'boolean', filterable: true },
  issued_at: { type: 'date', sortable: true, filterable: true },
  due_at: { type: 'date', sortable: true, filterable: true },
  currency: { type: 'enum', filterable: true },
  amount: { type: 'money', sortable: true, filterable: true },
  paid_amount: { type: 'money', sortable: true, filterable: true },
  open_amount: { type: 'money', sortable: true, filterable: true },
  source: { type: 'enum', filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

const InvoiceParamsSchema = SpParamsSchema.extend({ id: IdSchema });
const OkSchema = z.object({ ok: z.literal(true) });

export const invoicesList = defineOperation({
  name: 'invoices.list', method: 'POST', path: '/sp/:spId/invoices/query', scope: 'sp', permission: 'invoices:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(InvoiceRowSchema), read: true,
  errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const invoicesGet = defineOperation({
  name: 'invoices.get', method: 'GET', path: '/sp/:spId/invoices/:id', scope: 'sp', permission: 'invoices:read',
  params: InvoiceParamsSchema, output: InvoiceDetailSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const invoicesCreate = defineOperation({
  name: 'invoices.create', method: 'POST', path: '/sp/:spId/invoices', scope: 'sp', permission: 'invoices:write',
  params: SpParamsSchema, body: InvoiceCreateSchema, output: InvoiceDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'INVOICE_NUMBER_TAKEN', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.created'],
});
export const invoicesUpdate = defineOperation({
  name: 'invoices.update', method: 'PUT', path: '/sp/:spId/invoices/:id', scope: 'sp', permission: 'invoices:write',
  params: InvoiceParamsSchema, body: InvoiceUpdateSchema, output: InvoiceDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'INVOICE_NUMBER_TAKEN', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.updated'],
});
export const invoicesSetStatus = defineOperation({
  name: 'invoices.set_status', method: 'POST', path: '/sp/:spId/invoices/:id/status', scope: 'sp', permission: 'invoices:write',
  params: InvoiceParamsSchema, body: InvoiceStatusChangeSchema, output: InvoiceDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'INVOICE_NUMBER_TAKEN', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.status_changed'],
});
export const invoicesRecordPayment = defineOperation({
  name: 'invoices.record_payment', method: 'POST', path: '/sp/:spId/invoices/:id/payments', scope: 'sp', permission: 'invoices:write',
  params: InvoiceParamsSchema, body: InvoicePaymentInputSchema, output: InvoiceDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.payment_recorded'],
});
export const invoicesDeletePayment = defineOperation({
  name: 'invoices.delete_payment', method: 'DELETE', path: '/sp/:spId/invoices/:id/payments/:paymentId', scope: 'sp', permission: 'invoices:write',
  params: InvoiceParamsSchema.extend({ paymentId: IdSchema }), output: InvoiceDetailSchema, read: false,
  errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.payment_deleted'],
});
/** Only a DRAFT is deleted; anything issued is cancelled (its number stays used). */
export const invoicesDelete = defineOperation({
  name: 'invoices.delete', method: 'DELETE', path: '/sp/:spId/invoices/:id', scope: 'sp', permission: 'invoices:delete',
  params: InvoiceParamsSchema, output: OkSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.deleted'],
});
