import type { TransactionRow } from '@sp/contracts';
import { Landmark } from 'lucide-react';
import type { GridColumn, GridRow, ListDefinition, StatusMap } from '@sp/ui';

/** Resolution to tone (business 12.1.3). */
export const RESOLUTIONS: StatusMap = {
  PENDING: { label: 'resolution.PENDING', tone: 'neutral' },
  AUTO: { label: 'resolution.AUTO', tone: 'success' },
  CONFIRMED: { label: 'resolution.CONFIRMED', tone: 'success' },
  MANUAL: { label: 'resolution.MANUAL', tone: 'success' },
  REVIEW: { label: 'resolution.REVIEW', tone: 'warning' },
  REVIEW_NO_SUGGESTION: { label: 'resolution.REVIEW_NO_SUGGESTION', tone: 'danger' },
  SKIPPED_OVERLAP: { label: 'resolution.SKIPPED_OVERLAP', tone: 'muted' },
  IGNORED: { label: 'resolution.IGNORED', tone: 'muted' },
};
const opts = (keys: string[]) => keys.map((k) => ({ value: k, label: `resolution.${k}` as `resolution.AUTO` }));

/** A list with one more column, right after the column `key` (columns that need the screen's data are made by the screen). */
export const withColumnAfter = <R extends GridRow>(columns: readonly GridColumn<R>[], key: string, column: GridColumn<R>): GridColumn<R>[] =>
  columns.flatMap((c) => (c.key === key ? [c, column] : [c]));

export const statementList: ListDefinition<TransactionRow> = {
  tableKey: 'statement-lines',
  title: 'statements.title',
  icon: Landmark,
  countLabel: 'statements.count',
  searchPlaceholder: 'statements.search',
  emptyTitle: 'statements.empty_title',
  emptyBody: 'statements.empty_body',
  defaultSort: [{ field: 'posted_at', direction: 'desc' }],
  columns: [
    { key: 'posted_at', header: 'statements.col.date', type: 'date', width: { default: 120, min: 100 }, sortable: true, pinned: 'left' },
    { key: 'counterparty', header: 'statements.col.counterparty', type: 'text', width: { default: 240, min: 140 }, sortable: true },
    { key: 'description', header: 'statements.col.description', type: 'text', width: { default: 320, min: 160 }, sortable: true },
    { key: 'reference', header: 'statements.col.reference', type: 'code', width: { default: 170, min: 110 } },
    { key: 'amount', header: 'statements.col.amount', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum', moneyTone: 'auto' },
    { key: 'resolution', header: 'statements.col.resolution', type: 'status', width: { default: 170, min: 130 }, sortable: true, statuses: RESOLUTIONS },
    { key: 'matched', header: 'statements.col.matched', type: 'text', width: { default: 190, min: 100 } },
    { key: 'confidence', header: 'statements.col.confidence', type: 'percent', width: { default: 120, min: 90 }, sortable: true, align: 'end' },
    { key: 'statement', header: 'statements.col.statement', type: 'code', width: { default: 120, min: 90 }, hidden: true },
  ],
  filterFields: [
    { key: 'resolution', label: 'statements.col.resolution', editor: 'multi_select', options: opts(['PENDING', 'AUTO', 'CONFIRMED', 'MANUAL', 'REVIEW', 'REVIEW_NO_SUGGESTION', 'SKIPPED_OVERLAP', 'IGNORED']) },
    { key: 'direction', label: 'statements.col.direction', editor: 'multi_select', options: [{ value: 'IN', label: 'direction.IN' }, { value: 'OUT', label: 'direction.OUT' }] },
    { key: 'posted_at', label: 'statements.col.date', editor: 'date_range' },
    { key: 'counterparty', label: 'statements.col.counterparty', editor: 'text' },
    { key: 'amount', label: 'statements.col.amount', editor: 'number_range' },
  ],
  statusTabs: { field: 'resolution', options: opts(['REVIEW', 'REVIEW_NO_SUGGESTION', 'AUTO', 'CONFIRMED']) },
  builtinViews: [
    { id: 'inflow', label: 'statements.view_inflow', chips: [{ field: 'direction', op: 'in', value: ['IN'] }] },
  ],
  card: { title: 'counterparty', subtitle: 'description', amount: 'amount', badge: 'resolution', meta: ['posted_at', 'matched'] },
};
