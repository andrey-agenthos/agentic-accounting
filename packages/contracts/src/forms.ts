import { z } from 'zod';
import type { MessageKey } from '@sp/messages';

/** Zod messages are message keys, never prose (FE rule: no string literals); the form layer translates them. */
const msg = (k: MessageKey) => ({ message: k });

const decimal = z.string().regex(/^\d+([.,]\d{1,2})?$/, msg('invoice_form.err_price'));

export const InvoiceLineFormSchema = z.object({
  description: z.string().trim().min(1, msg('invoice_form.err_description')),
  qty: z.string().regex(/^\d+([.,]\d{1,3})?$/, msg('invoice_form.err_qty')).refine((v) => Number(v.replace(',', '.')) > 0, msg('invoice_form.err_qty')),
  unit: z.string().trim().max(20).optional(),
  unit_price: decimal,
  /** SP in PDV only: '' = the standard rate, '0' = exempt with `vat_exempt_reason`. */
  vat: z.enum(['', '0']).optional(),
  vat_exempt_reason: z.string().optional(),
}).refine((l) => l.vat !== '0' || !!l.vat_exempt_reason, { message: 'invoice_form.err_exempt_reason', path: ['vat_exempt_reason'] });

export const InvoiceFormSchema = z
  .object({
    customer_id: z.string().min(1, msg('invoice_form.err_customer')),
    issued_at: z.string().min(1),
    due_at: z.string().min(1),
    currency: z.enum(['BAM', 'EUR', 'USD']).optional(),
    note: z.string().optional(),
    /** Invoices part 2 (business 17.2): all optional so the existing form values stay valid. */
    type: z.enum(['INVOICE', 'PROFORMA']).optional(),
    number: z.string().trim().max(40).optional(),
    language: z.enum(['ba', 'en']).optional(),
    /** `''` follows the SP setting. */
    template: z.enum(['', 'classic', 'modern']).optional(),
    /** `''` is the default account of the customer type. */
    payment_account_id: z.string().optional(),
    fiscal_receipt_number: z.string().trim().max(60).optional(),
    lines: z.array(InvoiceLineFormSchema).min(1, msg('invoice_form.err_lines')),
  })
  .refine((v) => v.due_at >= v.issued_at, { ...msg('invoice_form.err_due'), path: ['due_at'] });
export type InvoiceForm = z.infer<typeof InvoiceFormSchema>;

/** The review form of an uploaded document (business 9.3.4): strings as typed (BiH decimal comma allowed). */
export const DocumentReviewFormSchema = z
  .object({
    number: z.string().trim().min(1, msg('common.required')).max(60),
    issued_at: z.string().min(1, msg('common.required')),
    due_at: z.string().min(1, msg('common.required')),
    currency: z.enum(['BAM', 'EUR', 'USD']),
    total: z.string().regex(/^\d+([.,]\d{1,2})?$/, msg('invoice_form.err_price')),
    /** A bill of a `STANDARD` SP: the PDV included in the total (business 26.5.3). */
    vat_amount: z.string().regex(/^(\d+([.,]\d{1,2})?)?$/, msg('invoice_form.err_price')).optional(),
    counterparty_name: z.string().trim().min(1, msg('common.required')).max(200),
    counterparty_tax_id: z.string().trim().max(40).optional(),
    counterparty_account: z.string().trim().max(60).optional(),
    payment_reference: z.string().trim().max(80).optional(),
    category: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(2000).optional(),
    /** A customer id, or empty to create one from the counterparty (issued invoices). */
    customer_id: z.string().optional(),
    /** The rest of a new customer; the customer operation says which of them its type needs. */
    customer_type: z.enum(['DOMESTIC_COMPANY', 'DOMESTIC_PERSON', 'FOREIGN']).optional(),
    customer_country: z.string().trim().max(2).optional(),
    customer_address: z.string().trim().max(200).optional(),
    customer_city: z.string().trim().max(100).optional(),
    customer_postal_code: z.string().trim().max(20).optional(),
  })
  .refine((v) => v.due_at >= v.issued_at, { ...msg('invoice_form.err_due'), path: ['due_at'] });
export type DocumentReviewForm = z.infer<typeof DocumentReviewFormSchema>;
