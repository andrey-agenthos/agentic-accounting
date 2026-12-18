import {
  customersList,
  invoicesConvert, invoicesCreate, invoicesCreateCreditNote, invoicesUpdateCreditNote, invoicesDelete, invoicesDeletePayment, invoicesDuplicate, invoicesGet, invoicesList,
  invoicesNextNumber, invoicesVatOptions, invoicesPdf, invoicesPreviewPdf, invoicesRecordPayment, invoicesSend, invoicesSendDefaults, invoicesSetStatus, invoicesUpdate, invoicesUpdatePayment,
  type CustomerRow, type InvoiceDetail, type InvoiceRow, type InvoiceSendDefaults, type InvoiceType, type InvoiceVatOptions, type ListInput, type ListOutput, type ManualStatus,
} from '@sp/contracts';
import type { z } from 'zod';
import type { CreditNoteInputSchema, InvoiceCreateSchema, InvoicePreviewSchema, InvoiceSendSchema } from '@sp/contracts';
import { api } from './client';

/** The only module screens call for data; every call goes through the typed client. */
export * from './customers';
export * from './locations';
export * from './obligations';
export * from './fees';
/* ---------------- invoices: the API (business slice 17) ---------------- */
type InvoiceInput = z.input<typeof InvoiceCreateSchema>;
export const listInvoices = (spId: string, input: ListInput): Promise<ListOutput<InvoiceRow>> => api.call(invoicesList, { params: { spId }, body: input });
export const fetchInvoice = (spId: string, id: string): Promise<InvoiceDetail> => api.call(invoicesGet, { params: { spId, id } });
export const saveInvoice = (spId: string, input: InvoiceInput, opts: { id?: string; version?: number } = {}): Promise<InvoiceDetail> =>
  opts.id
    ? api.call(invoicesUpdate, { params: { spId, id: opts.id }, body: { ...input, expected_version: opts.version ?? 1 } })
    : api.call(invoicesCreate, { params: { spId }, body: input });
export const setInvoiceStatus = (spId: string, inv: Pick<InvoiceRow, 'id' | 'version'>, status: ManualStatus, reason?: string): Promise<InvoiceDetail> =>
  api.call(invoicesSetStatus, { params: { spId, id: inv.id }, body: { status, ...(reason ? { reason } : {}), expected_version: inv.version } });
export const recordInvoicePayment = (spId: string, inv: Pick<InvoiceRow, 'id' | 'version'>, paidOn: string, amount?: string, addToBook = true): Promise<InvoiceDetail> =>
  api.call(invoicesRecordPayment, { params: { spId, id: inv.id }, body: { paid_on: paidOn, ...(amount ? { amount } : {}), add_to_book: addToBook, expected_version: inv.version } });
export const updateInvoicePayment = (spId: string, inv: Pick<InvoiceRow, 'id' | 'version'>, paymentId: string, paidOn: string, amount: string): Promise<InvoiceDetail> =>
  api.call(invoicesUpdatePayment, { params: { spId, id: inv.id, paymentId }, body: { paid_on: paidOn, amount, expected_version: inv.version } });
export const deleteInvoicePayment = (spId: string, id: string, paymentId: string): Promise<InvoiceDetail> =>
  api.call(invoicesDeletePayment, { params: { spId, id, paymentId } });
export const deleteInvoice = (spId: string, id: string) => api.call(invoicesDelete, { params: { spId, id } });
/* ---------------- invoices part 2: numbering, convert, duplicate, credit notes, PDF, email (business 17.2) ---------------- */
export const fetchNextInvoiceNumber = (spId: string, type: InvoiceType, issuedAt: string): Promise<string> =>
  api.call(invoicesNextNumber, { params: { spId }, body: { type, issued_at: issuedAt } }).then((r) => r.number);
export const fetchInvoiceVatOptions = (spId: string, issuedAt: string): Promise<InvoiceVatOptions> =>
  api.call(invoicesVatOptions, { params: { spId }, body: { issued_at: issuedAt } });
export const convertProforma = (spId: string, inv: Pick<InvoiceRow, 'id' | 'version'>): Promise<InvoiceDetail> =>
  api.call(invoicesConvert, { params: { spId, id: inv.id }, body: { expected_version: inv.version } });
export const duplicateInvoice = (spId: string, id: string): Promise<InvoiceDetail> => api.call(invoicesDuplicate, { params: { spId, id } });
export const createCreditNote = (spId: string, inv: Pick<InvoiceRow, 'id' | 'version'>, input: Omit<z.input<typeof CreditNoteInputSchema>, 'expected_version'>): Promise<InvoiceDetail> =>
  api.call(invoicesCreateCreditNote, { params: { spId, id: inv.id }, body: { ...input, expected_version: inv.version } });
export const updateCreditNote = (spId: string, note: Pick<InvoiceRow, 'id' | 'version'>, input: Omit<z.input<typeof CreditNoteInputSchema>, 'expected_version'>): Promise<InvoiceDetail> =>
  api.call(invoicesUpdateCreditNote, { params: { spId, id: note.id }, body: { ...input, expected_version: note.version } });
export const fetchInvoicePdf = (spId: string, id: string) => api.call(invoicesPdf, { params: { spId, id } });
export const previewInvoicePdf = (spId: string, body: z.input<typeof InvoicePreviewSchema>) => api.call(invoicesPreviewPdf, { params: { spId }, body });
export const fetchSendDefaults = (spId: string, id: string, kind: 'INVOICE' | 'REMINDER'): Promise<InvoiceSendDefaults> =>
  api.call(invoicesSendDefaults, { params: { spId, id }, body: { kind } });
export const sendInvoice = (spId: string, inv: Pick<InvoiceRow, 'id' | 'version'>, input: Omit<z.input<typeof InvoiceSendSchema>, 'expected_version'>): Promise<InvoiceDetail> =>
  api.call(invoicesSend, { params: { spId, id: inv.id }, body: { ...input, expected_version: inv.version } });

export * from './team';
export * from './sps';
export * from './statements';
export * from './settings';
export * from './matching';
export * from './ledger';
export * from './pdv';
export * from './books';
export * from './taxes';
export * from './documents';
export * from './email-intake';
export * from './email-messages';
export * from './action-items';
export * from './oauth';
