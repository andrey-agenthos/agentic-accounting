import { ApiError } from '@sp/api-client';
import {
  creditsBuyPack, creditsGet, creditsLedger, customersCreate,
  documentsConfirm, documentsDiscard, documentsGet, documentsList, documentsManual, documentsQuote, documentsRegister, documentsScan, documentsUploadUrls,
  notificationsList, notificationsMark, notificationsPreferences, notificationsSetPreferences, notificationsUnread,
  type CreditLedgerRow, type DocumentConfirm, type DocumentKind, type DocumentRow, type ListInput, type ListOutput, type NotificationRow,
} from '@sp/contracts';
import { api } from './client';

/** Documents, credits and notifications (business 09, 18). */
export const listDocuments = (spId: string, input: ListInput): Promise<ListOutput<DocumentRow>> => api.call(documentsList, { params: { spId }, body: input });
export const fetchDocument = (spId: string, id: string) => api.call(documentsGet, { params: { spId, id } });
export const quoteScan = (spId: string, ids: string[]) => api.call(documentsQuote, { params: { spId }, body: { document_ids: ids } });
export const scanDocuments = (spId: string, ids: string[], partial: boolean) => api.call(documentsScan, { params: { spId }, body: { document_ids: ids, partial } });
export const markManual = (spId: string, ids: string[]) => api.call(documentsManual, { params: { spId }, body: { document_ids: ids } });
export const confirmDocument = (spId: string, id: string, body: DocumentConfirm) => api.call(documentsConfirm, { params: { spId, id }, body });
export const discardDocument = (spId: string, id: string) => api.call(documentsDiscard, { params: { spId, id } });

/** The browser upload path (tech spec 05 §5.4): presigned PUT of the bytes, then one registration that checks them. */
export async function uploadDocuments(spId: string, kind: DocumentKind, files: File[]): Promise<DocumentRow[]> {
  const { uploads } = await api.call(documentsUploadUrls, { params: { spId }, body: { kind, files: files.map((f) => ({ file_name: f.name, size_bytes: f.size })) } });
  await Promise.all(uploads.map(async (u, i) => {
    const res = await fetch(u.url, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: files[i]! });
    if (!res.ok) throw new ApiError(res.status, 'UPLOAD_INVALID', 'errors.UPLOAD_INVALID', undefined, undefined, undefined);
  }));
  return (await api.call(documentsRegister, { params: { spId }, body: { document_ids: uploads.map((u) => u.document_id) } })).items;
}

/** "Kreiraj novog kupca" from the counterparty of an uploaded invoice; the user confirmed it in the review form. */
export const createCustomerFrom = (spId: string, name: string, taxId: string | undefined) =>
  api.call(customersCreate, { params: { spId }, body: { name, type: 'DOMESTIC_COMPANY', country: 'BA', ...(taxId ? { tax_id: taxId } : {}), allow_duplicate: true } as never });

export const fetchCredits = () => api.call(creditsGet, {});
export const listCreditLedger = (input: ListInput): Promise<ListOutput<CreditLedgerRow>> => api.call(creditsLedger, { body: input });
export const buyCreditPack = (pack: string) => api.call(creditsBuyPack, { body: { pack } });

export const listNotifications = (input: ListInput): Promise<ListOutput<NotificationRow>> => api.call(notificationsList, { body: input });
export const fetchUnread = () => api.call(notificationsUnread, {});
export const markNotifications = (action: 'READ' | 'DONE' | 'DISMISS', ids?: string[]) => api.call(notificationsMark, { body: { action, ...(ids ? { ids } : {}) } });
export const fetchPreferences = () => api.call(notificationsPreferences, {});
export const savePreferences = (items: { type: NotificationRow['type']; in_app?: boolean; email?: boolean }[]) => api.call(notificationsSetPreferences, { body: { items } });
