import {
  pdvSetAdjustment, pdvYear, supplierInvoicesCreate, supplierInvoicesDelete, supplierInvoicesGet, supplierInvoicesList, supplierInvoicesUpdate,
  type ListInput, type ListOutput, type SupplierInvoiceFields, type SupplierInvoiceRow, type VatMonth, type VatYear,
} from '@sp/contracts';
import { runList } from './local-list';
import { api } from './client';

/** PDV of an SP (business 26.5). */
export const fetchVatYear = (spId: string, year: number): Promise<VatYear> => api.call(pdvYear, { params: { spId }, body: { year } });
/** The twelve months of a year as a list: the shared list engine sorts and filters them like any other list. */
export type VatMonthRow = VatMonth & { id: string };
export async function listVatMonths(spId: string, year: number, input: ListInput): Promise<ListOutput<VatMonthRow>> {
  const y = await fetchVatYear(spId, year);
  return runList(y.months.map((m) => ({ ...m, id: m.period })), input, {
    search: (r) => r.period, numeric: ['output', 'input', 'adjustment', 'credit_in', 'due', 'credit_out'], moneyKeys: ['output', 'input', 'adjustment', 'due'],
  });
}
export const setVatAdjustment = (spId: string, body: { period: string; amount: string; reason: string }): Promise<VatYear> =>
  api.call(pdvSetAdjustment, { params: { spId }, body });

export const listSupplierInvoices = (spId: string, input: ListInput): Promise<ListOutput<SupplierInvoiceRow>> =>
  api.call(supplierInvoicesList, { params: { spId }, body: input });
export const fetchSupplierInvoice = (spId: string, id: string): Promise<SupplierInvoiceRow> => api.call(supplierInvoicesGet, { params: { spId, id } });
export const createSupplierInvoice = (spId: string, fields: SupplierInvoiceFields): Promise<SupplierInvoiceRow> =>
  api.call(supplierInvoicesCreate, { params: { spId }, body: fields });
export const updateSupplierInvoice = (spId: string, id: string, version: number, fields: SupplierInvoiceFields): Promise<SupplierInvoiceRow> =>
  api.call(supplierInvoicesUpdate, { params: { spId, id }, body: { fields, expected_version: version } });
export const deleteSupplierInvoice = (spId: string, id: string) => api.call(supplierInvoicesDelete, { params: { spId, id } });
