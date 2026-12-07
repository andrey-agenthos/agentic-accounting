import {
  customersList,
  invoicesCreate, invoicesDelete, invoicesDeletePayment, invoicesGet, invoicesList, invoicesRecordPayment, invoicesSetStatus, invoicesUpdate,
  type CustomerRow, type InvoiceDetail, type InvoiceRow, type ListInput, type ListOutput, type ManualStatus,
} from '@sp/contracts';
import type { z } from 'zod';
import type { InvoiceCreateSchema } from '@sp/contracts';
import { api } from './client';

/** The only module screens call for data; every call goes through the typed client. */
export * from './customers';
export * from './obligations';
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
export const deleteInvoicePayment = (spId: string, id: string, paymentId: string): Promise<InvoiceDetail> =>
  api.call(invoicesDeletePayment, { params: { spId, id, paymentId } });
export const deleteInvoice = (spId: string, id: string) => api.call(invoicesDelete, { params: { spId, id } });
/** Options of the customer pickers (invoice form, list filter). Archived customers are not offered. */
export async function fetchCustomerOptions(spId: string): Promise<CustomerRow[]> {
  return (await api.call(customersList, { params: { spId }, body: { first: 200, sort: [{ field: 'name', direction: 'asc' }] } })).items;
}

export * from './team';
export * from './sps';
export * from './statements';
export * from './settings';
export * from './matching';
export * from './ledger';
export * from './taxes';
export * from './documents';
