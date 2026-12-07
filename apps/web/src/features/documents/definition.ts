import type { DocumentRow } from '@sp/contracts';
import { FileScan } from 'lucide-react';
import type { ListDefinition, StatusMap } from '@sp/ui';

export const DOCUMENT_STATUS: StatusMap = {
  PENDING_UPLOAD: { label: 'documents.status.PENDING_UPLOAD', tone: 'neutral' },
  UPLOADED: { label: 'documents.status.UPLOADED', tone: 'info' },
  SCANNING: { label: 'documents.status.SCANNING', tone: 'progress' },
  EXTRACTED: { label: 'documents.status.EXTRACTED', tone: 'warning' },
  MANUAL: { label: 'documents.status.MANUAL', tone: 'info' },
  CONFIRMED: { label: 'documents.status.CONFIRMED', tone: 'success' },
  FAILED: { label: 'documents.status.FAILED', tone: 'danger' },
  DUPLICATE: { label: 'documents.status.DUPLICATE', tone: 'warning' },
  DISCARDED: { label: 'documents.status.DISCARDED', tone: 'muted' },
};
const KINDS: StatusMap = {
  ISSUED_INVOICE: { label: 'documents.kind.ISSUED_INVOICE', tone: 'sent' },
  SUPPLIER_BILL: { label: 'documents.kind.SUPPLIER_BILL', tone: 'neutral' },
};
const opts = (prefix: string, keys: string[]) => keys.map((k) => ({ value: k, label: `${prefix}.${k}` as 'documents.status.FAILED' }));

/** Uploaded invoices and bills of one SP (business 9): one row per file, with what scanning cost. */
export const documentsListDef: ListDefinition<DocumentRow> = {
  tableKey: 'documents',
  title: 'documents.title',
  icon: FileScan,
  countLabel: 'documents.count',
  searchPlaceholder: 'documents.search',
  emptyTitle: 'documents.empty_title',
  emptyBody: 'documents.empty_body',
  defaultSort: [{ field: 'created_at', direction: 'desc' }],
  columns: [
    { key: 'file_name', header: 'documents.col.name', type: 'text', width: { default: 260, min: 160 }, sortable: true, pinned: 'left' },
    { key: 'kind', header: 'documents.col.kind', type: 'status', width: { default: 160, min: 120 }, sortable: true, statuses: KINDS },
    { key: 'page_count', header: 'documents.col.pages', type: 'number', width: { default: 100, min: 80 }, align: 'end' },
    { key: 'credits_charged', header: 'documents.col.credits', type: 'number', width: { default: 110, min: 80 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'status', header: 'documents.col.status', type: 'status', width: { default: 160, min: 110 }, sortable: true, statuses: DOCUMENT_STATUS },
    { key: 'uploaded_by', header: 'documents.col.uploaded', type: 'text', width: { default: 160, min: 100 } },
    { key: 'created_at', header: 'documents.col.created', type: 'date', width: { default: 130, min: 100 }, sortable: true },
  ],
  filterFields: [
    { key: 'status', label: 'documents.col.status', editor: 'multi_select', options: opts('documents.status', ['UPLOADED', 'SCANNING', 'EXTRACTED', 'MANUAL', 'CONFIRMED', 'FAILED', 'DUPLICATE']) },
    { key: 'kind', label: 'documents.col.kind', editor: 'multi_select', options: opts('documents.kind', ['ISSUED_INVOICE', 'SUPPLIER_BILL']) },
    { key: 'created_at', label: 'documents.col.created', editor: 'date_range' },
    { key: 'file_name', label: 'documents.col.name', editor: 'text' },
  ],
  builtinViews: [
    { id: 'review', label: 'documents.status.EXTRACTED', chips: [{ field: 'status', op: 'in', value: ['EXTRACTED', 'MANUAL'] }] },
  ],
  card: { title: 'file_name', subtitle: 'kind', amount: 'credits_charged', badge: 'status', meta: ['created_at'] },
};
