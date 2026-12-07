import { z } from 'zod';
import type { MessageKey } from '@sp/messages';

/** Zod messages are message keys, never prose (FE rule: no string literals); the form layer translates them. */
const msg = (k: MessageKey) => ({ message: k });

const decimal = z.string().regex(/^\d+([.,]\d{1,2})?$/, msg('invoice_form.err_price'));

export const InvoiceLineFormSchema = z.object({
  description: z.string().trim().min(1, msg('invoice_form.err_description')),
  qty: z.string().regex(/^\d+([.,]\d{1,3})?$/, msg('invoice_form.err_qty')).refine((v) => Number(v.replace(',', '.')) > 0, msg('invoice_form.err_qty')),
  unit_price: decimal,
});

export const InvoiceFormSchema = z
  .object({
    customer_id: z.string().min(1, msg('invoice_form.err_customer')),
    issued_at: z.string().min(1),
    due_at: z.string().min(1),
    currency: z.enum(['BAM', 'EUR', 'USD']).optional(),
    note: z.string().optional(),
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
    counterparty_name: z.string().trim().min(1, msg('common.required')).max(200),
    counterparty_tax_id: z.string().trim().max(40).optional(),
    counterparty_account: z.string().trim().max(60).optional(),
    payment_reference: z.string().trim().max(80).optional(),
    category: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(2000).optional(),
    /** A customer id, or empty to create one from the counterparty (issued invoices). */
    customer_id: z.string().optional(),
  })
  .refine((v) => v.due_at >= v.issued_at, { ...msg('invoice_form.err_due'), path: ['due_at'] });
export type DocumentReviewForm = z.infer<typeof DocumentReviewFormSchema>;
