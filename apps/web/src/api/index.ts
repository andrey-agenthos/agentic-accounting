import {
  customersArchive, customersCreate, customersDelete, customersGet, customersList, customersUnarchive, customersUpdate,
  invoicesCreate, invoicesDelete, invoicesDeletePayment, invoicesGet, invoicesList, invoicesRecordPayment, invoicesSetStatus, invoicesUpdate,
  type CustomerForm, type CustomerRow, type InvoiceDetail, type InvoiceRow, type ListInput, type ListOutput, type ManualStatus,
} from '@sp/contracts';
import type { z } from 'zod';
import type { InvoiceCreateSchema } from '@sp/contracts';
import {
  invoicesOf, linesOf, overviewRows, spById,
  type OverviewRow, type StatementLine,
} from '@/mock/data';
import { runList } from '@/mock/list-engine';
import { sleep } from '@/mock/rng';
import { api } from './client';

/**
 * The only module screens call for data. Today it answers from the in-memory mock after a small delay;
 * when apps/api exists, this file is replaced by the generated typed client (tech spec 02) and nothing else changes.
 */
const LATENCY = 220;

export async function listOverview(input: ListInput): Promise<ListOutput<OverviewRow>> {
  await sleep(LATENCY);
  return runList(overviewRows(), input, {
    search: (r) => `${r.name} ${r.owner}`,
    numeric: ['income', 'expenses', 'invoices_issued', 'invoices_paid', 'contributions', 'income_tax', 'service_fee', 'total_due', 'limit_progress', 'review_count'],
    moneyKeys: ['income', 'expenses', 'contributions', 'income_tax', 'service_fee', 'total_due'],
  });
}

export async function listStatementLines(spId: string, input: ListInput): Promise<ListOutput<StatementLine>> {
  await sleep(LATENCY);
  return runList(linesOf(spId), input, {
    search: (r) => `${r.counterparty} ${r.description} ${r.reference}`,
    numeric: ['amount', 'confidence'],
    moneyKeys: ['amount'],
  });
}

/* ---------------- customers: the API (business slice 16) ---------------- */
export const listCustomers = (spId: string, input: ListInput): Promise<ListOutput<CustomerRow>> =>
  api.call(customersList, { params: { spId }, body: input });
export const fetchCustomer = (spId: string, id: string): Promise<CustomerRow> => api.call(customersGet, { params: { spId, id } });
export const saveCustomer = (spId: string, form: CustomerForm, opts: { id?: string; version?: number; allowDuplicate?: boolean } = {}): Promise<CustomerRow> =>
  opts.id
    ? api.call(customersUpdate, { params: { spId, id: opts.id }, body: { ...form, expected_version: opts.version ?? 1, allow_duplicate: opts.allowDuplicate } })
    : api.call(customersCreate, { params: { spId }, body: { ...form, allow_duplicate: opts.allowDuplicate } });
export const archiveCustomer = (spId: string, c: CustomerRow) =>
  api.call(c.archived ? customersUnarchive : customersArchive, { params: { spId, id: c.id }, body: { expected_version: c.version } });
export const deleteCustomer = (spId: string, id: string) => api.call(customersDelete, { params: { spId, id } });

export const getOverviewRow = (id: string) => overviewRows().find((r) => r.id === id);
/** Mock lookup kept for the statements screen, which still matches against mocked invoices (slice 12). */
export const getInvoice = (spId: string, id: string) => invoicesOf(spId).find((r) => r.id === id);
export const getLine = (spId: string, id: string) => linesOf(spId).find((r) => r.id === id);
export const getSp = spById;

export async function confirmLine(spId: string, id: string): Promise<void> {
  await sleep(150);
  const l = getLine(spId, id);
  if (l) l.resolution = 'CONFIRMED';
}
export async function setLineResolution(spId: string, id: string, resolution: StatementLine['resolution']): Promise<void> {
  await sleep(150);
  const l = getLine(spId, id);
  if (l) l.resolution = resolution;
}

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
export const recordInvoicePayment = (spId: string, inv: Pick<InvoiceRow, 'id' | 'version'>, paidOn: string, amount?: string): Promise<InvoiceDetail> =>
  api.call(invoicesRecordPayment, { params: { spId, id: inv.id }, body: { paid_on: paidOn, ...(amount ? { amount } : {}), expected_version: inv.version } });
export const deleteInvoicePayment = (spId: string, id: string, paymentId: string): Promise<InvoiceDetail> =>
  api.call(invoicesDeletePayment, { params: { spId, id, paymentId } });
export const deleteInvoice = (spId: string, id: string) => api.call(invoicesDelete, { params: { spId, id } });
/** Options of the customer pickers (invoice form, list filter). Archived customers are not offered. */
export async function fetchCustomerOptions(spId: string): Promise<CustomerRow[]> {
  return (await api.call(customersList, { params: { spId }, body: { first: 200, sort: [{ field: 'name', direction: 'asc' }] } })).items;
}

export * from './team';
export * from './sps';
