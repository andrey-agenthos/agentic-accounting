import { REVIEW_TYPES, type RuleRow, type TransactionRow } from '@sp/contracts';
import type { ListDefinition, StatusMap } from '@sp/ui';
import { ListChecks, Scale } from 'lucide-react';

const typeKeys = (REVIEW_TYPES as readonly string[]).map((v) => ({ value: v, label: `review.type.${v}` as `review.type.IN_MATCH` }));

/** Review item type to tone (business 12.5.2). */
export const REVIEW_TYPE_STATUS: StatusMap = {
  IN_MATCH: { label: 'review.type.IN_MATCH', tone: 'info' },
  IN_UNKNOWN: { label: 'review.type.IN_UNKNOWN', tone: 'warning' },
  IN_DIFF: { label: 'review.type.IN_DIFF', tone: 'warning' },
  OUT_CATEGORY: { label: 'review.type.OUT_CATEGORY', tone: 'progress' },
  OUT_DUPLICATE: { label: 'review.type.OUT_DUPLICATE', tone: 'warning' },
  OUT_OBLIGATION: { label: 'review.type.OUT_OBLIGATION', tone: 'info' },
  OUT_OBLIGATION_DIFF: { label: 'review.type.OUT_OBLIGATION_DIFF', tone: 'warning' },
  OUT_DOCUMENT: { label: 'review.type.OUT_DOCUMENT', tone: 'info' },
  STMT_GAP: { label: 'review.type.STMT_GAP', tone: 'danger' },
  RATE_MISSING: { label: 'review.type.RATE_MISSING', tone: 'danger' },
};

/** "Za potvrdu": the same line list as the statements screen, narrowed to what waits for a human. Phones get the card list. */
export const reviewQueue: ListDefinition<TransactionRow> = {
  tableKey: 'review-queue',
  title: 'review.title',
  icon: ListChecks,
  countLabel: 'review.count',
  searchPlaceholder: 'review.search',
  emptyTitle: 'review.empty_title',
  emptyBody: 'review.empty_body',
  defaultSort: [{ field: 'posted_at', direction: 'asc' }],
  columns: [
    { key: 'posted_at', header: 'review.col.date', type: 'date', width: { default: 120, min: 100 }, sortable: true, pinned: 'left' },
    { key: 'counterparty', header: 'review.col.counterparty', type: 'text', width: { default: 240, min: 140 }, sortable: true },
    { key: 'description', header: 'review.col.description', type: 'text', width: { default: 320, min: 160 }, sortable: true },
    { key: 'amount', header: 'review.col.amount', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum', moneyTone: 'auto' },
    { key: 'review_type', header: 'review.col.type', type: 'status', width: { default: 190, min: 140 }, sortable: true, statuses: REVIEW_TYPE_STATUS },
    { key: 'matched', header: 'statements.col.matched', type: 'text', width: { default: 190, min: 100 }, hidden: true },
    { key: 'confidence', header: 'review.col.confidence', type: 'percent', width: { default: 120, min: 90 }, sortable: true, align: 'end' },
  ],
  filterFields: [
    { key: 'review_type', label: 'review.col.type', editor: 'multi_select', options: typeKeys },
    { key: 'direction', label: 'statements.col.direction', editor: 'multi_select', options: [{ value: 'IN', label: 'direction.IN' }, { value: 'OUT', label: 'direction.OUT' }] },
    { key: 'posted_at', label: 'review.col.date', editor: 'date_range' },
    { key: 'counterparty', label: 'review.col.counterparty', editor: 'text' },
    { key: 'amount', label: 'review.col.amount', editor: 'number_range' },
    { key: 'ask_sp', label: 'review.col.asked', editor: 'boolean' },
  ],
  builtinViews: [
    { id: 'inflow', label: 'review.view_inflow', chips: [{ field: 'direction', op: 'in', value: ['IN'] }] },
    { id: 'outflow', label: 'review.view_outflow', chips: [{ field: 'direction', op: 'in', value: ['OUT'] }] },
  ],
  card: { title: 'counterparty', subtitle: 'description', amount: 'amount', badge: 'review_type', meta: ['posted_at', 'matched'] },
};

const ruleStatus = (s: string) => ({ value: s, label: `rules.status.${s}` as `rules.status.TRUSTED` });

/** "Pravila": what the system has learned for this entrepreneur (business 12.4.7). */
export const ruleList: ListDefinition<RuleRow> = {
  tableKey: 'match-rules',
  title: 'rules.title',
  icon: Scale,
  countLabel: 'rules.count',
  searchPlaceholder: 'rules.search',
  emptyTitle: 'rules.empty_title',
  emptyBody: 'rules.empty_body',
  defaultSort: [{ field: 'created_at', direction: 'desc' }],
  columns: [
    { key: 'key', header: 'rules.col.key', type: 'code', width: { default: 240, min: 140 }, sortable: true, pinned: 'left' },
    { key: 'direction', header: 'rules.col.direction', type: 'text', width: { default: 110, min: 90 }, sortable: true },
    { key: 'outcome', header: 'rules.col.outcome', type: 'text', width: { default: 220, min: 140 }, sortable: true },
    { key: 'customer_name', header: 'rules.col.customer', type: 'text', width: { default: 200, min: 120 } },
    {
      key: 'status', header: 'rules.col.status', type: 'status', width: { default: 160, min: 120 }, sortable: true,
      statuses: { TRUSTED: { label: 'rules.status.TRUSTED', tone: 'success' }, SUGGEST: { label: 'rules.status.SUGGEST', tone: 'warning' }, DISABLED: { label: 'rules.status.DISABLED', tone: 'muted' } },
    },
    { key: 'hits', header: 'rules.col.hits', type: 'number', width: { default: 100, min: 80 }, sortable: true, align: 'end' },
    { key: 'last_hit_at', header: 'rules.col.last_hit', type: 'date', width: { default: 130, min: 100 }, sortable: true, hidden: true },
    { key: 'created_by', header: 'rules.col.created_by', type: 'text', width: { default: 170, min: 110 } },
    { key: 'created_at', header: 'rules.col.created_at', type: 'date', width: { default: 130, min: 100 }, sortable: true, hidden: true },
  ],
  filterFields: [
    { key: 'status', label: 'rules.col.status', editor: 'multi_select', options: ['TRUSTED', 'SUGGEST', 'DISABLED'].map(ruleStatus) },
    { key: 'direction', label: 'rules.col.direction', editor: 'multi_select', options: [{ value: 'IN', label: 'direction.IN' }, { value: 'OUT', label: 'direction.OUT' }] },
    { key: 'key', label: 'rules.col.key', editor: 'text' },
  ],
  statusTabs: { field: 'status', options: ['TRUSTED', 'SUGGEST', 'DISABLED'].map(ruleStatus) },
  card: { title: 'key', subtitle: 'outcome', badge: 'status', meta: ['customer_name', 'created_by'] },
};
