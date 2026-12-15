import {
  formsDownload, formsList, formsMonthZip, formsSlips, taxAdvancesDelete, taxAdvancesList, taxAdvancesSet, taxesGet, taxesList, taxesMarkPaid, taxesSummary, taxesSync,
  taxesUnmarkPaid,
  type FormFile, type TaxAdvance, type FormRow, type ListInput, type ListOutput, type TaxDetail, type TaxKind, type TaxRow, type TaxSummary, type TaxSyncOutput,
} from '@sp/contracts';
import { api } from './client';

/** Taxes, contributions and forms 1002 / 1007 (business 15, 10). */
export const listTaxes = (spId: string, input: ListInput): Promise<ListOutput<TaxRow>> => api.call(taxesList, { params: { spId }, body: input });
export const fetchTaxSummary = (spId: string, year: number, kind?: TaxKind): Promise<TaxSummary> => api.call(taxesSummary, { params: { spId }, body: { year, ...(kind ? { kind } : {}) } });
export const fetchTax = (spId: string, id: string): Promise<TaxDetail> => api.call(taxesGet, { params: { spId, id } });
export const syncTaxes = (spId: string, year: number): Promise<TaxSyncOutput> => api.call(taxesSync, { params: { spId }, body: { year } });
export const markTaxPaid = (spId: string, tax: Pick<TaxRow, 'id' | 'version'>, paidOn: string, amount?: string): Promise<TaxDetail> =>
  api.call(taxesMarkPaid, { params: { spId, id: tax.id }, body: { paid_on: paidOn, ...(amount ? { amount } : {}), expected_version: tax.version } });
export const unmarkTaxPaid = (spId: string, id: string, paymentId: string): Promise<TaxDetail> => api.call(taxesUnmarkPaid, { params: { spId, id, paymentId } });

export const listForms = (spId: string, input: ListInput): Promise<ListOutput<FormRow>> => api.call(formsList, { params: { spId }, body: input });
/** The payment slips of an obligation as one PDF (business 10.3). */
export const downloadSlips = (spId: string, obligationId: string): Promise<FormFile> => api.call(formsSlips, { params: { spId }, body: { obligation_id: obligationId } });

/** One ZIP of the month's slips and forms for several entrepreneurs (business 6.2 bulk); `xml` adds the 1002 XML. */
export const downloadMonthZip = (month: string, spIds: readonly string[], xml: boolean) => api.call(formsMonthZip, { body: { month, sp_ids: [...spIds], xml } });

export const downloadForm = (spId: string, obligationId: string, format: 'PDF' | 'XML', returnType: 'O' | 'I' = 'O'): Promise<FormFile> =>
  api.call(formsDownload, { params: { spId }, body: { obligation_id: obligationId, format, return_type: returnType } });

/** Decodes a base64 file payload (forms, invoice PDFs) into a Blob. */
export const fileToBlob = (file: { content_type: string; data_base64: string }): Blob =>
  new Blob([Uint8Array.from(atob(file.data_base64), (c) => c.charCodeAt(0))], { type: file.content_type });

/** Opens a PDF in a new tab (preview); the blob URL is released later. */
export function openPdf(file: { content_type: string; data_base64: string }): void {
  const url = URL.createObjectURL(fileToBlob(file));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Saves a downloaded form through a temporary link; the content arrives base64 encoded. */
export function saveFormFile(file: { filename: string; content_type: string; data_base64: string }): void {
  const url = URL.createObjectURL(fileToBlob(file));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Akontacija schedule of a bigger SP (business 26.4). */
export const fetchTaxAdvances = (spId: string): Promise<{ items: TaxAdvance[] }> => api.call(taxAdvancesList, { params: { spId } });
export const setTaxAdvance = (spId: string, body: { valid_from_month: string; amount: string; note?: string }): Promise<{ items: TaxAdvance[] }> =>
  api.call(taxAdvancesSet, { params: { spId }, body });
export const deleteTaxAdvance = (spId: string, id: string): Promise<{ items: TaxAdvance[] }> => api.call(taxAdvancesDelete, { params: { spId, id } });
