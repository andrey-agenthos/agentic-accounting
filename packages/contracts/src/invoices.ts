import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { CurrencySchema, IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { INCOME_COLUMNS } from './customers';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });

export const INVOICE_TYPES = ['INVOICE', 'PROFORMA', 'CREDIT_NOTE'] as const;
export type InvoiceType = (typeof INVOICE_TYPES)[number];
export const INVOICE_STATUS_VALUES = ['DRAFT', 'ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID', 'DECLINED', 'CANCELLED', 'CONVERTED', 'EXPIRED'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUS_VALUES)[number];
export const INVOICE_SOURCES = ['CREATED', 'UPLOADED'] as const;
export const INVOICE_TEMPLATE_VALUES = ['classic', 'modern'] as const;
/** The `status_reason` of an invoice that a credit note cancelled (shown "Stornirano knjižnim odobrenjem"). */
export const CREDIT_NOTE_REASON = 'CREDIT_NOTE';

/** Open = still expecting money; only these can be overdue (business 17.1.2). */
export const OPEN_INVOICE_STATUSES: readonly InvoiceStatus[] = ['ISSUED', 'SENT', 'PARTIALLY_PAID'];

/** Statuses a user can set by hand through `invoices.set_status`. PAID and PARTIALLY_PAID come only from payments. */
export const MANUAL_STATUSES = ['ISSUED', 'SENT', 'DECLINED', 'CANCELLED'] as const;
export type ManualStatus = (typeof MANUAL_STATUSES)[number];

/** Allowed hand transitions (business 17.1.2), shared by the server and the status dropdown. */
export function canSetStatus(from: InvoiceStatus, to: ManualStatus, hasPayments: boolean): boolean {
  if (hasPayments) return false;
  if (from === 'CONVERTED' || from === 'EXPIRED') return false;
  switch (to) {
    case 'ISSUED': return from === 'DRAFT' || from === 'CANCELLED' || from === 'DECLINED';
    case 'SENT': return from === 'ISSUED';
    case 'DECLINED':
    case 'CANCELLED': return from === 'ISSUED' || from === 'SENT';
  }
}
/** Payments can be recorded on an open invoice (a PROFORMA never takes payments). */
export const canPay = (status: InvoiceStatus, type: InvoiceType): boolean => type === 'INVOICE' && OPEN_INVOICE_STATUSES.includes(status);
/** A credit note corrects an issued, sent, partly paid or paid invoice (business 17.2.5a). */
export const canCredit = (status: InvoiceStatus, type: InvoiceType): boolean => type === 'INVOICE' && ['ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID'].includes(status);
/** Only a proforma that is issued or sent turns into an invoice, once (AC-17.2.5). */
export const canConvert = (status: InvoiceStatus, type: InvoiceType): boolean => type === 'PROFORMA' && (status === 'ISSUED' || status === 'SENT');
/** A document that can be emailed: anything issued; never a draft (it has no number). */
export const canSend = (status: InvoiceStatus): boolean => status !== 'DRAFT';
/** Lines of an invoice with payments are never edited in place (business 17.1.2). */
export const isEditable = (status: InvoiceStatus, hasPayments: boolean, creditedAmount = '0.00'): boolean =>
  !hasPayments && Number(creditedAmount) === 0 && ['DRAFT', 'ISSUED', 'SENT'].includes(status);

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
  /**
   * For an SP in PDV on the issue date (business 26.5.2): the line's PDV rate in percent, the standard `bih.pdv.rate`
   * (the default when absent) or `0` with an exemption reason. Ignored for an SP not in PDV.
   */
  vat_rate: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/, msg('invoice_form.err_vat_rate')).optional(),
  /** A code of `bih.pdv.exempt_reasons`; required when `vat_rate` is 0. */
  vat_exempt_reason: z.string().trim().max(40).optional(),
});

/** A credit note is created from an invoice (`invoices.create_credit_note`), never from the form. */
export const DOCUMENT_INPUT_TYPES = ['INVOICE', 'PROFORMA'] as const;
const InvoiceFieldsSchema = z.object({
  type: z.enum(DOCUMENT_INPUT_TYPES).default('INVOICE'),
  customer_id: IdSchema,
  /** Optional: auto-assigned on issuing (business 17.2.2). */
  number: z.string().trim().max(40).optional(),
  issued_at: date,
  due_at: date,
  currency: CurrencySchema.optional(),
  income_column: z.enum(INCOME_COLUMNS).optional(),
  language: z.enum(['ba', 'en']).optional(),
  /** Per-invoice override of the SP's template and colour (business 17.2.4); omit to follow the SP setting. */
  template: z.enum(INVOICE_TEMPLATE_VALUES).nullish(),
  accent_color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).nullish(),
  /** The SP bank account printed on the document; default by customer type. */
  payment_account_id: IdSchema.nullish(),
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

/** Correcting a manual payment: the new date and amount (business 17.1.2). */
export const InvoicePaymentUpdateSchema = z.object({ paid_on: date, amount: price, expected_version: z.number().int().min(1) });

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
  /** Sum of the credit notes issued against this invoice; `amount − credited_amount` is its net (business 17.2.5a). */
  credited_amount: MoneyStringSchema,
  credit_of_invoice_id: IdSchema.nullable(),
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
  /** PDV rate in percent of an SP in PDV; null otherwise. */
  vat_rate: z.string().nullable(),
  vat_exempt_reason: z.string().nullable(),
});
export const InvoicePaymentSchema = z.object({ id: IdSchema, paid_on: z.string(), amount: MoneyStringSchema, source: z.enum(['MANUAL', 'STATEMENT']) });
export type InvoicePayment = z.infer<typeof InvoicePaymentSchema>;

export const InvoiceEmailSchema = z.object({
  id: IdSchema,
  kind: z.enum(['INVOICE', 'REMINDER']),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  subject: z.string(),
  status: z.enum(['SENT', 'FAILED', 'BOUNCED']),
  at: z.string(),
});
export type InvoiceEmail = z.infer<typeof InvoiceEmailSchema>;
export const InvoiceLinkSchema = z.object({ id: IdSchema, number: z.string().nullable(), amount: MoneyStringSchema.optional() });
export type InvoiceLink = z.infer<typeof InvoiceLinkSchema>;

export const InvoiceDetailSchema = InvoiceRowSchema.extend({
  template: z.enum(INVOICE_TEMPLATE_VALUES).nullable(),
  accent_color: z.string().nullable(),
  payment_account_id: IdSchema.nullable(),
  /** Proforma → the invoice it became; invoice → the proforma it came from. */
  converted_invoice: InvoiceLinkSchema.nullable(),
  proforma: InvoiceLinkSchema.nullable(),
  /** Credit note → the invoice it corrects. */
  credit_of: InvoiceLinkSchema.nullable(),
  credit_notes: z.array(InvoiceLinkSchema),
  /** `amount − credited_amount`. */
  net_amount: MoneyStringSchema,
  /** Credit note: what must go back to the customer ("Za povrat"), 0 when nothing was paid or it was refunded. */
  refund_due: MoneyStringSchema,
  emails: z.array(InvoiceEmailSchema),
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
  payment_account_id: { type: 'enum', filterable: true },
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
export const invoicesUpdatePayment = defineOperation({
  name: 'invoices.update_payment', method: 'PUT', path: '/sp/:spId/invoices/:id/payments/:paymentId', scope: 'sp', permission: 'invoices:write',
  params: InvoiceParamsSchema.extend({ paymentId: IdSchema }), body: InvoicePaymentUpdateSchema, output: InvoiceDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.payment_updated'],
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

/* ---------------- numbering, convert, duplicate, credit notes, PDF, email (business 17.2) ---------------- */

export const InvoiceNextNumberSchema = z.object({ type: z.enum(INVOICE_TYPES).default('INVOICE'), issued_at: date });
export const InvoiceNextNumberOutputSchema = z.object({ number: z.string() });
export const invoicesNextNumber = defineOperation({
  name: 'invoices.next_number', method: 'POST', path: '/sp/:spId/invoices/next-number', scope: 'sp', permission: 'invoices:read',
  params: SpParamsSchema, body: InvoiceNextNumberSchema, output: InvoiceNextNumberOutputSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'],
});

/** PDV choices for a document of the SP issued on `issued_at` (business 26.5.2): null rate = not in PDV that day. */
export const InvoiceVatOptionsSchema = z.object({
  rate: z.string().nullable(),
  exempt_reasons: z.array(z.object({ code: z.string(), label: z.string() })),
});
export type InvoiceVatOptions = z.infer<typeof InvoiceVatOptionsSchema>;
export const invoicesVatOptions = defineOperation({
  name: 'invoices.vat_options', method: 'POST', path: '/sp/:spId/invoices/vat-options', scope: 'sp', permission: 'invoices:read',
  params: SpParamsSchema, body: z.object({ issued_at: date }), output: InvoiceVatOptionsSchema, read: true, errors: ['FORBIDDEN'],
});

/** "Napravi fakturu": copies a proforma into a new invoice and links both ways (AC-17.2.5). */
export const InvoiceConvertSchema = z.object({
  expected_version: z.number().int().min(1),
  issued_at: date.optional(),
  due_at: date.optional(),
});
export const invoicesConvert = defineOperation({
  name: 'invoices.convert', method: 'POST', path: '/sp/:spId/invoices/:id/convert', scope: 'sp', permission: 'invoices:write',
  params: InvoiceParamsSchema, body: InvoiceConvertSchema, output: InvoiceDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.converted'],
});

/** Copies customer, lines and currency into a new draft with today's dates (business 17.2.1). */
export const invoicesDuplicate = defineOperation({
  name: 'invoices.duplicate', method: 'POST', path: '/sp/:spId/invoices/:id/duplicate', scope: 'sp', permission: 'invoices:write',
  params: InvoiceParamsSchema, output: InvoiceDetailSchema, read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.created'],
});

/** Knjižno odobrenje: the whole invoice (omit `lines`) or chosen lines and amounts, never above what is still creditable. */
export const CreditNoteInputSchema = z.object({
  issued_at: date,
  lines: z.array(InvoiceLineInputSchema).min(1, msg('invoice_form.err_lines')).max(100).optional(),
  reason: z.string().trim().max(500).optional(),
  expected_version: z.number().int().min(1),
});
export const invoicesCreateCreditNote = defineOperation({
  name: 'invoices.create_credit_note', method: 'POST', path: '/sp/:spId/invoices/:id/credit-notes', scope: 'sp', permission: 'invoices:write',
  params: InvoiceParamsSchema, body: CreditNoteInputSchema, output: InvoiceDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.credit_note_created'],
});
/** Correcting a credit note (business 17.2.5a): `:id` is the credit note; same body as creating one. */
export const invoicesUpdateCreditNote = defineOperation({
  name: 'invoices.update_credit_note', method: 'PUT', path: '/sp/:spId/credit-notes/:id', scope: 'sp', permission: 'invoices:write',
  params: InvoiceParamsSchema, body: CreditNoteInputSchema, output: InvoiceDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.credit_note_updated'],
});
/** A credit note can be corrected until a refund is booked against it (business 17.2.5a). */
export const canEditCreditNote = (inv: { type: InvoiceType; status: InvoiceStatus; paid_amount: string }): boolean =>
  inv.type === 'CREDIT_NOTE' && inv.status !== 'CANCELLED' && Number(inv.paid_amount) === 0;

export const InvoicePdfSchema = z.object({ filename: z.string(), content_type: z.literal('application/pdf'), data_base64: z.string() });
export type InvoicePdf = z.infer<typeof InvoicePdfSchema>;
export const invoicesPdf = defineOperation({
  name: 'invoices.pdf', method: 'GET', path: '/sp/:spId/invoices/:id/pdf', scope: 'sp', permission: 'invoices:read',
  params: InvoiceParamsSchema, output: InvoicePdfSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'],
});
/** "Pregled PDF" from the form (a draft that is not saved) and the live preview in the settings (a sample invoice). */
export const InvoicePreviewSchema = z.object({
  draft: InvoiceFieldsSchema.optional(),
  template: z.enum(INVOICE_TEMPLATE_VALUES).optional(),
  accent_color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  language: z.enum(['ba', 'en']).optional(),
});
export const invoicesPreviewPdf = defineOperation({
  name: 'invoices.preview_pdf', method: 'POST', path: '/sp/:spId/invoices/preview-pdf', scope: 'sp', permission: 'invoices:read',
  params: SpParamsSchema, body: InvoicePreviewSchema, output: InvoicePdfSchema, read: true, errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'],
});

export const INVOICE_EMAIL_KINDS = ['INVOICE', 'REMINDER'] as const;
const emailAddress = z.string().trim().toLowerCase().email(msg('invoice_send.err_email'));
export const InvoiceSendSchema = z.object({
  kind: z.enum(INVOICE_EMAIL_KINDS).default('INVOICE'),
  to: z.array(emailAddress).min(1, msg('invoice_send.err_email')).max(5),
  cc: z.array(emailAddress).max(5).default([]),
  subject: z.string().trim().min(1, msg('common.required')).max(200),
  message: z.string().trim().min(1, msg('common.required')).max(5000),
  expected_version: z.number().int().min(1),
});
export const invoicesSend = defineOperation({
  name: 'invoices.send', method: 'POST', path: '/sp/:spId/invoices/:id/send', scope: 'sp', permission: 'invoices:write',
  params: InvoiceParamsSchema, body: InvoiceSendSchema, output: InvoiceDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'EMAIL_QUOTA_EXCEEDED', 'EMAIL_FAILED', 'NOT_FOUND', 'FORBIDDEN'], events: ['invoice.sent'],
});
export type InvoiceSendDefaults = z.infer<typeof InvoiceSendDefaultsSchema>;
export const InvoiceSendDefaultsSchema = z.object({ to: z.array(z.string()), subject: z.string(), message: z.string(), remaining_quota: z.number().int().nullable() });
export const invoicesSendDefaults = defineOperation({
  name: 'invoices.send_defaults', method: 'POST', path: '/sp/:spId/invoices/:id/send-defaults', scope: 'sp', permission: 'invoices:read',
  params: InvoiceParamsSchema, body: z.object({ kind: z.enum(INVOICE_EMAIL_KINDS).default('INVOICE') }), output: InvoiceSendDefaultsSchema, read: true,
  errors: ['NOT_FOUND', 'FORBIDDEN'],
});
