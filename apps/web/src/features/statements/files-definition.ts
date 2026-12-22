import type { StatementRow } from '@sp/contracts';
import { Files } from 'lucide-react';
import type { ListDefinition, StatusMap } from '@sp/ui';

export const STATEMENT_STATUS: StatusMap = {
  PARSED: { label: 'statement_status.PARSED', tone: 'info' },
  BOOKED: { label: 'statement_status.BOOKED', tone: 'success' },
  SUPERSEDED: { label: 'statement_status.SUPERSEDED', tone: 'muted' },
  DELETED: { label: 'statement_status.DELETED', tone: 'muted' },
};
const opts = (keys: string[]) => keys.map((k) => ({ value: k, label: `statement_status.${k}` as 'statement_status.PARSED' }));

/** The statement files list (business 11.4): one row per imported statement, with the balance check and review counts. */
export const statementFilesList: ListDefinition<StatementRow> = {
  tableKey: 'statement-files',
  title: 'statement_files.title',
  icon: Files,
  countLabel: 'statement_files.count',
  searchPlaceholder: 'statement_files.search',
  emptyTitle: 'statement_files.empty_title',
  emptyBody: 'statement_files.empty_body',
  defaultSort: [{ field: 'period_to', direction: 'desc' }],
  columns: [
    { key: 'statement_number', header: 'statement_files.col.number', type: 'code', width: { default: 130, min: 90 }, sortable: true, pinned: 'left' },
    { key: 'period_from', header: 'statement_files.col.from', type: 'date', width: { default: 120, min: 100 }, sortable: true },
    { key: 'period_to', header: 'statement_files.col.to', type: 'date', width: { default: 120, min: 100 }, sortable: true },
    { key: 'bank_name', header: 'statement_files.col.bank', type: 'text', width: { default: 180, min: 110 } },
    { key: 'account_number', header: 'statement_files.col.account', type: 'code', width: { default: 190, min: 120 }, hidden: true },
    { key: 'total_in', header: 'statement_files.col.in', type: 'money', width: { default: 140, min: 100 }, align: 'end' },
    { key: 'total_out', header: 'statement_files.col.out', type: 'money', width: { default: 140, min: 100 }, align: 'end' },
    { key: 'line_count', header: 'statement_files.col.lines', type: 'number', width: { default: 100, min: 80 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'review_count', header: 'statement_files.col.review', type: 'number', width: { default: 110, min: 80 }, align: 'end' },
    { key: 'status', header: 'statement_files.col.status', type: 'status', width: { default: 130, min: 100 }, sortable: true, statuses: STATEMENT_STATUS },
  ],
  filterFields: [
    { key: 'status', label: 'statement_files.col.status', editor: 'multi_select', options: opts(['PARSED', 'BOOKED', 'SUPERSEDED']) },
    { key: 'period_to', label: 'statement_files.col.to', editor: 'date_range' },
    { key: 'statement_number', label: 'statement_files.col.number', editor: 'text' },
    { key: 'account_number', label: 'statement_files.col.account', editor: 'text' },
  ],
  card: { title: 'statement_number', subtitle: 'bank_name', amount: 'total_in', badge: 'status', meta: ['period_from', 'period_to'] },
};
