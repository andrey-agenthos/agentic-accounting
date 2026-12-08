import { encodeChips, LINE_QUEUES, REVIEW_TYPES, type FilterChip, type FirmTransactionRow } from '@sp/contracts';
import type { ListDefinition, StatusMap } from '@sp/ui';
import { Landmark } from 'lucide-react';
import { REVIEW_TYPE_STATUS } from '../matching/definition';
import { RESOLUTIONS } from '../statements/definition';

/** Work-queue state to tone: the two open states block the monthly send (business 12.5.5). */
export const LINE_QUEUE_STATUS: StatusMap = {
  NEEDS_REVIEW: { label: 'line_queue.NEEDS_REVIEW', tone: 'warning' },
  WAITING_SP: { label: 'line_queue.WAITING_SP', tone: 'info' },
  PENDING: { label: 'line_queue.PENDING', tone: 'neutral' },
  MATCHED: { label: 'line_queue.MATCHED', tone: 'success' },
  IGNORED: { label: 'line_queue.IGNORED', tone: 'muted' },
};

/** Open lines: needing review or waiting for the entrepreneur. Either keeps the SP's month from being sent. */
export const BLOCKING_CHIP: FilterChip = { field: 'blocks_send', op: 'eq', value: true };

const queueOpts = LINE_QUEUES.map((q) => ({ value: q, label: `line_queue.${q}` as const }));
const typeOpts = REVIEW_TYPES.map((v) => ({ value: v, label: `review.type.${v}` as const }));

/** "Bankovne transakcije": every line of every SP the member works, one list (desktop table, phone cards). */
export const firmTransactionList: ListDefinition<FirmTransactionRow> = {
  tableKey: 'firm-transactions',
  title: 'firm_tx.title',
  icon: Landmark,
  countLabel: 'firm_tx.count',
  searchPlaceholder: 'firm_tx.search',
  emptyTitle: 'firm_tx.empty_title',
  emptyBody: 'firm_tx.empty_body',
  defaultSort: [{ field: 'posted_at', direction: 'desc' }],
  columns: [
    { key: 'posted_at', header: 'statements.col.date', type: 'date', width: { default: 120, min: 100 }, sortable: true, pinned: 'left' },
    { key: 'sp_name', header: 'firm_tx.col.sp', type: 'text', width: { default: 210, min: 130 }, sortable: true },
    { key: 'counterparty', header: 'statements.col.counterparty', type: 'text', width: { default: 220, min: 140 }, sortable: true },
    { key: 'description', header: 'statements.col.description', type: 'text', width: { default: 280, min: 160 }, sortable: true },
    { key: 'amount', header: 'statements.col.amount', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum', moneyTone: 'auto' },
    { key: 'queue', header: 'firm_tx.col.queue', type: 'status', width: { default: 190, min: 130 }, sortable: true, statuses: LINE_QUEUE_STATUS },
    { key: 'review_type', header: 'firm_tx.col.review_type', type: 'status', width: { default: 220, min: 140 }, sortable: true, statuses: REVIEW_TYPE_STATUS },
    { key: 'matched', header: 'statements.col.matched', type: 'text', width: { default: 190, min: 100 } },
    { key: 'reference', header: 'statements.col.reference', type: 'code', width: { default: 170, min: 110 }, hidden: true },
    { key: 'resolution', header: 'statements.col.resolution', type: 'status', width: { default: 170, min: 130 }, sortable: true, statuses: RESOLUTIONS, hidden: true },
    { key: 'confidence', header: 'statements.col.confidence', type: 'percent', width: { default: 120, min: 90 }, sortable: true, align: 'end', hidden: true },
  ],
  filterFields: [
    { key: 'sp_id', label: 'firm_tx.col.sp', editor: 'entity' },
    { key: 'blocks_send', label: 'firm_tx.col.blocks_send', editor: 'boolean' },
    { key: 'review_type', label: 'firm_tx.col.review_type', editor: 'multi_select', options: typeOpts },
    { key: 'direction', label: 'statements.col.direction', editor: 'multi_select', options: [{ value: 'IN', label: 'direction.IN' }, { value: 'OUT', label: 'direction.OUT' }] },
    { key: 'posted_at', label: 'statements.col.date', editor: 'date_range' },
    { key: 'counterparty', label: 'statements.col.counterparty', editor: 'text' },
    { key: 'amount', label: 'statements.col.amount', editor: 'number_range' },
  ],
  statusTabs: { field: 'queue', options: queueOpts, allLabel: 'firm_tx.all' },
  builtinViews: [
    { id: 'blocking', label: 'firm_tx.view_blocking', chips: [BLOCKING_CHIP] },
    // A review type is only set while the line is open, so these need no second chip.
    { id: 'no-invoice', label: 'firm_tx.view_no_invoice', chips: [{ field: 'review_type', op: 'in', value: ['IN_UNKNOWN'] }] },
    { id: 'no-category', label: 'firm_tx.view_no_category', chips: [{ field: 'review_type', op: 'in', value: ['OUT_CATEGORY'] }] },
    { id: 'document', label: 'firm_tx.view_document', chips: [{ field: 'review_type', op: 'in', value: ['OUT_DOCUMENT'] }] },
  ],
  card: { title: 'counterparty', subtitle: 'sp_name', amount: 'amount', badge: 'queue', meta: ['posted_at', 'review_type'] },
};

/** Search of `/bank-transactions` showing one SP's open lines: the link from the overview and the send run. */
export const openLinesSearch = (spId: string) => ({
  filter: encodeChips([{ field: 'sp_id', op: 'in', value: [spId] }, BLOCKING_CHIP]),
});
