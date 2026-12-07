import { FileText } from 'lucide-react';
import type { ListDefinition, StatusMap } from '@sp/ui';
import type { Invoice } from '@/mock/data';

export const INVOICE_STATUSES: StatusMap = {
  draft: { label: 'invoice_status.draft', tone: 'neutral' },
  issued: { label: 'invoice_status.issued', tone: 'info' },
  sent: { label: 'invoice_status.sent', tone: 'sent' },
  partially_paid: { label: 'invoice_status.partially_paid', tone: 'progress' },
  paid: { label: 'invoice_status.paid', tone: 'success' },
  overdue: { label: 'invoice_status.overdue', tone: 'danger' },
  cancelled: { label: 'invoice_status.cancelled', tone: 'muted' },
};

const opt = (value: string, label: keyof typeof LABELS) => ({ value, label: LABELS[label] });
const LABELS = {
  draft: 'invoice_status.draft', issued: 'invoice_status.issued', sent: 'invoice_status.sent', partially_paid: 'invoice_status.partially_paid',
  paid: 'invoice_status.paid', overdue: 'invoice_status.overdue', cancelled: 'invoice_status.cancelled',
} as const;

export const invoiceList: ListDefinition<Invoice> = {
  tableKey: 'invoices',
  title: 'invoices.title',
  icon: FileText,
  countLabel: 'invoices.count',
  searchPlaceholder: 'invoices.search',
  emptyTitle: 'invoices.empty_title',
  emptyBody: 'invoices.empty_body',
  defaultSort: [{ field: 'issued_at', direction: 'desc' }],
  columns: [
    { key: 'number', header: 'invoices.col.number', type: 'code', width: { default: 120, min: 90 }, sortable: true, pinned: 'left' },
    { key: 'customer', header: 'invoices.col.customer', type: 'text', width: { default: 260, min: 140 }, sortable: true },
    { key: 'issued_at', header: 'invoices.col.issued', type: 'date', width: { default: 130, min: 100 }, sortable: true },
    { key: 'due_at', header: 'invoices.col.due', type: 'date', width: { default: 130, min: 100 }, sortable: true },
    { key: 'amount', header: 'invoices.col.amount', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'paid_amount', header: 'invoices.col.paid', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum', moneyTone: 'in' },
    { key: 'status', header: 'invoices.col.status', type: 'status', width: { default: 180, min: 130 }, sortable: true, statuses: INVOICE_STATUSES, editableStatus: true },
    {
      key: 'source', header: 'invoices.col.source', type: 'status', width: { default: 130, min: 100 }, hidden: true,
      statuses: { created: { label: 'source.created', tone: 'neutral' }, uploaded: { label: 'source.uploaded', tone: 'info' } },
    },
  ],
  filterFields: [
    { key: 'status', label: 'invoices.col.status', editor: 'multi_select', options: Object.entries(LABELS).map(([v, l]) => ({ value: v, label: l })) },
    { key: 'customer_id', label: 'invoices.col.customer', editor: 'entity' },
    { key: 'issued_at', label: 'invoices.col.issued', editor: 'date_range' },
    { key: 'due_at', label: 'invoices.col.due', editor: 'date_range' },
    { key: 'amount', label: 'invoices.col.amount', editor: 'number_range' },
    { key: 'source', label: 'invoices.col.source', editor: 'multi_select', options: [{ value: 'created', label: 'source.created' }, { value: 'uploaded', label: 'source.uploaded' }] },
  ],
  statusTabs: {
    field: 'status',
    options: [opt('draft', 'draft'), opt('sent', 'sent'), opt('partially_paid', 'partially_paid'), opt('overdue', 'overdue'), opt('paid', 'paid')],
  },
  builtinViews: [
    { id: 'unpaid', label: 'invoices.view_unpaid', chips: [{ field: 'status', op: 'in', value: ['issued', 'sent', 'partially_paid', 'overdue'] }] },
    { id: 'overdue', label: 'invoices.view_overdue', chips: [{ field: 'status', op: 'in', value: ['overdue'] }], sort: [{ field: 'due_at', direction: 'asc' }] },
  ],
  card: { title: 'customer', subtitle: 'number', amount: 'amount', badge: 'status', meta: ['issued_at', 'due_at'] },
};
