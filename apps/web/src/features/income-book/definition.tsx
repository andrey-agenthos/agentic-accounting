import { INCOME_BOOK_COLUMNS, type IncomeBookColumn, type IncomeEntryRow } from '@sp/contracts';
import { BookOpen } from 'lucide-react';
import type { GridColumn, ListDefinition, StatusMap } from '@sp/ui';

export const INCOME_SOURCE_STATUSES: StatusMap = {
  STATEMENT: { label: 'income_source.statement', tone: 'info' },
  MANUAL: { label: 'income_source.manual', tone: 'neutral' },
  INVOICE_MANUAL: { label: 'income_source.invoice', tone: 'sent' },
  CASH_REPORT: { label: 'income_source.cash', tone: 'progress' },
  REFUND: { label: 'income_source.refund', tone: 'warning' },
};
const sourceOptions = Object.entries(INCOME_SOURCE_STATUSES).map(([value, s]) => ({ value, label: s.label }));

const amountColumn = (key: IncomeBookColumn, visible: ReadonlySet<IncomeBookColumn>): GridColumn<IncomeEntryRow> => ({
  key, header: `income_book.col.${key}`, type: 'money', width: { default: 130, min: 100 }, sortable: true, align: 'end', aggregate: 'sum', hidden: !visible.has(key),
});

/** Only the amount columns that are non-zero this year are shown by default (business 13.5); the user can add the rest. */
export const incomeList = (visible: ReadonlySet<IncomeBookColumn>): ListDefinition<IncomeEntryRow> => ({
  tableKey: 'income-book',
  title: 'income_book.title',
  icon: BookOpen,
  countLabel: 'income_book.count',
  searchPlaceholder: 'income_book.search',
  emptyTitle: 'income_book.empty_title',
  emptyBody: 'income_book.empty_body',
  defaultSort: [{ field: 'posted_at', direction: 'asc' }, { field: 'entry_number', direction: 'asc' }],
  columns: [
    { key: 'entry_number', header: 'income_book.col.number', type: 'code', width: { default: 70, min: 56 }, sortable: true, pinned: 'left' },
    { key: 'posted_at', header: 'income_book.col.date', type: 'date', width: { default: 120, min: 100 }, sortable: true },
    {
      key: 'description', header: 'income_book.col.description', type: 'custom', width: { default: 340, min: 180 }, sortable: true,
      render: (r) => <span className={r.status === 'STORNO' ? 'truncate text-fg-faint line-through' : 'truncate'}>{r.description}</span>,
      text: (r) => r.description,
    },
    ...INCOME_BOOK_COLUMNS.map((c) => amountColumn(c, visible)),
    { key: 'total', header: 'income_book.col.total', type: 'money', width: { default: 140, min: 110 }, sortable: false, align: 'end', aggregate: 'sum', moneyTone: 'in' },
    { key: 'source', header: 'income_book.col.source', type: 'status', width: { default: 150, min: 110 }, statuses: INCOME_SOURCE_STATUSES },
    { key: 'status', header: 'income_book.col.status', type: 'status', width: { default: 130, min: 100 }, statuses: { ACTIVE: { label: 'income_status.active', tone: 'success' }, STORNO: { label: 'income_status.storno', tone: 'muted' } } },
  ],
  filterFields: [
    { key: 'posted_at', label: 'income_book.col.date', editor: 'date_range' },
    { key: 'description', label: 'income_book.col.description', editor: 'text' },
    { key: 'total', label: 'income_book.col.total', editor: 'number_range' },
    { key: 'source', label: 'income_book.col.source', editor: 'multi_select', options: sourceOptions },
    { key: 'status', label: 'income_book.col.status', editor: 'multi_select', options: [{ value: 'ACTIVE', label: 'income_status.active' }, { value: 'STORNO', label: 'income_status.storno' }] },
    { key: 'customer_id', label: 'income_book.col.customer', editor: 'entity' },
  ],
  builtinViews: [{ id: 'storno', label: 'income_book.view_storno', chips: [{ field: 'status', op: 'eq', value: 'STORNO' }] }],
  card: { title: 'description', subtitle: 'posted_at', amount: 'total', badge: 'source', meta: ['entry_number'] },
});
