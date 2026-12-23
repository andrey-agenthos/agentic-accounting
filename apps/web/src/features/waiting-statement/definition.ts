import type { FilterAst, OverviewRow } from '@sp/contracts';
import type { ListDefinition } from '@sp/ui';
import { FileClock } from 'lucide-react';

/** A row of "Čeka izvod": the entrepreneur's month, with the month the statement is for in words. */
export type WaitingStatementRow = OverviewRow & { month_label: string };

/**
 * Who is on the page (business 30.4, R-30.13): the active entrepreneurs of the bucket `waiting_statement`, so the rows, the
 * progress line and the menu number are one figure (AC-30.6). The server decides who that is; nothing here looks at a statement.
 */
export const WAITING_STATEMENT_FILTER: FilterAst = { and: [{ bucket: { in: ['waiting_statement'] } }, { sp_status: { in: ['ACTIVE'] } }] };

/** "Čeka izvod" (business 30.4): one row per entrepreneur whose statement is on its way by email. Plain dates: nothing here is late. */
export const waitingStatementList: ListDefinition<WaitingStatementRow> = {
  tableKey: 'waiting-statement',
  title: 'waiting_statement.title',
  icon: FileClock,
  countLabel: 'waiting_statement.count',
  searchPlaceholder: 'waiting_statement.search',
  emptyTitle: 'waiting_statement.empty_title',
  emptyBody: 'waiting_statement.empty_body',
  defaultSort: [{ field: 'statement_expected_until', direction: 'asc' }, { field: 'name', direction: 'asc' }],
  columns: [
    { key: 'statement_expected_until', header: 'waiting_statement.col.until', type: 'date', width: { default: 180, min: 120 }, sortable: true, pinned: 'left' },
    { key: 'name', header: 'waiting_statement.col.sp', type: 'text', width: { default: 280, min: 160 }, sortable: true },
    { key: 'month_label', header: 'waiting_statement.col.month', type: 'text', width: { default: 170, min: 120 } },
    { key: 'statements_through', header: 'waiting_statement.col.last', type: 'date', width: { default: 160, min: 120 }, sortable: true },
  ],
  filterFields: [
    { key: 'name', label: 'waiting_statement.col.sp', editor: 'text' },
    { key: 'statement_expected_until', label: 'waiting_statement.col.until', editor: 'date_range' },
  ],
  card: { title: 'name', subtitle: 'month_label', meta: ['statement_expected_until', 'statements_through'] },
};
