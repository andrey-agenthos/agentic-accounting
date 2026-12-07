import {
  customersArchive, customersCreate, customersDelete, customersGet, customersList, customersUnarchive, customersUpdate,
  type CustomerForm, type CustomerRow, type ListInput, type ListOutput,
} from '@sp/contracts';
import { addMoney, mulMoney } from '@sp/domain';
import {
  customersOf, invoicesOf, linesOf, overviewRows, spById,
  type Invoice, type InvoiceStatus, type OverviewRow, type StatementLine,
} from '@/mock/data';
import { runList } from '@/mock/list-engine';
import { TODAY, sleep } from '@/mock/rng';
import type { InvoiceForm } from '@sp/contracts';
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

export async function listInvoices(spId: string, input: ListInput): Promise<ListOutput<Invoice>> {
  await sleep(LATENCY);
  return runList(invoicesOf(spId), input, {
    search: (r) => `${r.number} ${r.customer}`,
    numeric: ['amount', 'paid_amount'],
    moneyKeys: ['amount', 'paid_amount'],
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

export const customerOptions = (spId: string) => customersOf(spId).map((c) => ({ value: c.id, label: c.name, hint: c.city }));
export const getOverviewRow = (id: string) => overviewRows().find((r) => r.id === id);
export const getInvoice = (spId: string, id: string) => invoicesOf(spId).find((r) => r.id === id);
export const getLine = (spId: string, id: string) => linesOf(spId).find((r) => r.id === id);
export const getSp = spById;

export async function setInvoiceStatus(spId: string, id: string, status: InvoiceStatus): Promise<void> {
  await sleep(120);
  const inv = getInvoice(spId, id);
  if (!inv) return;
  inv.status = status;
  inv.paid_amount = status === 'paid' ? inv.amount : status === 'partially_paid' ? mulMoney(inv.amount, 0.4) : '0.00';
  if (status === 'paid') inv.paid_at = TODAY;
}

export async function createInvoice(spId: string, form: InvoiceForm, issue: boolean): Promise<Invoice> {
  await sleep(300);
  const all = invoicesOf(spId);
  const customer = customersOf(spId).find((c) => c.id === form.customer_id);
  const dot = (v: string) => v.replace(',', '.');
  const lines = form.lines.map((l) => ({ description: l.description, qty: Number(dot(l.qty)), unit_price: dot(l.unit_price), amount: mulMoney(dot(l.unit_price), dot(l.qty)) }));
  const inv: Invoice = {
    id: `${spId}-inv-${all.length + 1}`,
    number: `${String(all.length + 1).padStart(3, '0')}/2026`,
    customer_id: form.customer_id,
    customer: customer?.name ?? '',
    issued_at: form.issued_at,
    due_at: form.due_at,
    amount: addMoney(...lines.map((l) => l.amount)),
    paid_amount: '0.00',
    currency: customer?.currency ?? 'BAM',
    status: issue ? 'issued' : 'draft',
    source: 'created',
    lines,
  };
  all.push(inv);
  return inv;
}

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

export * from './team';
export * from './sps';
