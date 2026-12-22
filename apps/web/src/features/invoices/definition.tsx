import { INVOICE_TYPES, type InvoiceRow } from '@sp/contracts';
import { FileText } from 'lucide-react';
import type { ListDefinition, StatusMap } from '@sp/ui';
import { OverdueBadge } from './overdue-badge';

/** Keys are the stored statuses (business 17.1.2); OVERDUE is an overlay shown beside the status, never a status. */
export const INVOICE_STATUSES: StatusMap = {
  DRAFT: { label: 'invoice_status.draft', tone: 'neutral' },
  ISSUED: { label: 'invoice_status.issued', tone: 'info' },
  SENT: { label: 'invoice_status.sent', tone: 'sent' },
  PARTIALLY_PAID: { label: 'invoice_status.partially_paid', tone: 'progress' },
  PAID: { label: 'invoice_status.paid', tone: 'success' },
  DECLINED: { label: 'invoice_status.declined', tone: 'warning' },
  CANCELLED: { label: 'invoice_status.cancelled', tone: 'muted' },
  CONVERTED: { label: 'invoice_status.converted', tone: 'success' },
  EXPIRED: { label: 'invoice_status.expired', tone: 'muted' },
};

const statusOptions = Object.entries(INVOICE_STATUSES).map(([value, s]) => ({ value, label: s.label }));
const TYPE_STATUSES: StatusMap = {
  INVOICE: { label: 'invoice_type.INVOICE', tone: 'info' },
  PROFORMA: { label: 'invoice_type.PROFORMA', tone: 'neutral' },
  CREDIT_NOTE: { label: 'invoice_type.CREDIT_NOTE', tone: 'warning' },
};
const typeOptions = INVOICE_TYPES.map((v) => ({ value: v, label: `invoice_type.${v}` as const }));
const sourceMap = { CREATED: { label: 'source.created', tone: 'neutral' }, UPLOADED: { label: 'source.uploaded', tone: 'info' } } as const;

export const invoiceList: ListDefinition<InvoiceRow> = {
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
    { key: 'type', header: 'invoices.col.type', type: 'status', width: { default: 150, min: 110 }, sortable: true, hidden: true, statuses: TYPE_STATUSES },
    { key: 'customer', header: 'invoices.col.customer', type: 'text', width: { default: 260, min: 140 }, sortable: true },
    { key: 'issued_at', header: 'invoices.col.issued', type: 'date', width: { default: 130, min: 100 }, sortable: true },
    { key: 'due_at', header: 'invoices.col.due', type: 'date', width: { default: 130, min: 100 }, sortable: true },
    { key: 'amount', header: 'invoices.col.amount', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'paid_amount', header: 'invoices.col.paid', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum', moneyTone: 'in' },
    { key: 'status', header: 'invoices.col.status', type: 'status', width: { default: 180, min: 130 }, sortable: true, statuses: INVOICE_STATUSES, editableStatus: true },
    {
      key: 'overdue_days', header: 'invoices.col.overdue', type: 'custom', width: { default: 140, min: 110 },
      render: (r) => <OverdueBadge days={r.overdue_days} />,
      text: (r) => (r.overdue_days === null ? '' : String(r.overdue_days)),
    },
    { key: 'source', header: 'invoices.col.source', type: 'status', width: { default: 130, min: 100 }, hidden: true, statuses: sourceMap },
  ],
  filterFields: [
    { key: 'status', label: 'invoices.col.status', editor: 'multi_select', options: statusOptions },
    { key: 'type', label: 'invoices.col.type', editor: 'multi_select', options: typeOptions },
    { key: 'customer_id', label: 'invoices.col.customer', editor: 'entity' },
    { key: 'issued_at', label: 'invoices.col.issued', editor: 'date_range' },
    { key: 'due_at', label: 'invoices.col.due', editor: 'date_range' },
    { key: 'amount', label: 'invoices.col.amount', editor: 'number_range' },
    { key: 'payment_account_id', label: 'invoice_form.payment_account', editor: 'entity' },
    { key: 'source', label: 'invoices.col.source', editor: 'multi_select', options: [{ value: 'CREATED', label: 'source.created' }, { value: 'UPLOADED', label: 'source.uploaded' }] },
  ],
  statusTabs: {
    field: 'status',
    options: [
      { value: 'DRAFT', label: 'invoice_status.draft' }, { value: 'SENT', label: 'invoice_status.sent' },
      { value: 'PARTIALLY_PAID', label: 'invoice_status.partially_paid' }, { value: 'PAID', label: 'invoice_status.paid' },
    ],
  },
  builtinViews: [
    { id: 'open', label: 'invoices.view_open', chips: [{ field: 'status', op: 'in', value: ['ISSUED', 'SENT', 'PARTIALLY_PAID'] }] },
    { id: 'overdue', label: 'invoices.view_overdue', chips: [{ field: 'overdue', op: 'eq', value: true }], sort: [{ field: 'due_at', direction: 'asc' }] },
    { id: 'credit_notes', label: 'invoices.view_credit_notes', chips: [{ field: 'type', op: 'eq', value: 'CREDIT_NOTE' }] },
    { id: 'proforma', label: 'invoices.view_proforma', chips: [{ field: 'type', op: 'eq', value: 'PROFORMA' }] },
  ],
  card: { title: 'customer', subtitle: 'number', amount: 'amount', badge: 'status', meta: ['issued_at', 'due_at'] },
};
