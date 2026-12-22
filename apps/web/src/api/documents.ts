import { ApiError } from '@sp/api-client';
import {
  customersCreate,
  documentsConfirm, documentsDiscard, documentsGet, documentsList, documentsManual, documentsQuote, documentsRegister, documentsScan, documentsUploadUrls,
  notificationsList, notificationsMark, notificationsPreferences, notificationsSetPreferences, notificationsUnread,
  type CustomerType, type DocumentConfirm, type DocumentKind, type DocumentRow, type ListInput, type ListOutput, type NotificationRow,
} from '@sp/contracts';
import { api } from './client';

/** Documents and notifications (business 09, 18). */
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
export type NewCustomer = { name: string; type: CustomerType; country: string; tax_id?: string; address?: string; city?: string; postal_code?: string };
export const createCustomerFrom = (spId: string, customer: NewCustomer) =>
  api.call(customersCreate, { params: { spId }, body: { ...customer, allow_duplicate: true } });


export const listNotifications = (input: ListInput): Promise<ListOutput<NotificationRow>> => api.call(notificationsList, { body: input });
export const fetchUnread = () => api.call(notificationsUnread, {});
export const markNotifications = (action: 'READ' | 'DISMISS', ids?: string[]) => api.call(notificationsMark, { body: { action, ...(ids ? { ids } : {}) } });
export const fetchPreferences = () => api.call(notificationsPreferences, {});
export const savePreferences = (items: { type: NotificationRow['type']; in_app?: boolean; email?: boolean }[]) => api.call(notificationsSetPreferences, { body: { items } });
