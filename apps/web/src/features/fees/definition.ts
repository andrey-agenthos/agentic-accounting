import { FEE_AGE_BUCKETS, FEE_STATES, type FeeCollectionRow, type FilterChip } from '@sp/contracts';
import type { ListDefinition, StatusMap } from '@sp/ui';
import { HandCoins } from 'lucide-react';

/** Every query of the screen starts with this key, so one invalidation refreshes figures, rows and the ledger. */
export const FEES_KEY = ['firm', 'fees'] as const;

/** State of the month's charge (business 29.5): late is the only red; not confirmed waits for a statement. */
export const FEE_STATE_STATUS: StatusMap = {
  WAIVED: { label: 'fee_state.WAIVED', tone: 'muted' },
  PAID: { label: 'fee_state.PAID', tone: 'success' },
  PAID_PARTLY: { label: 'fee_state.PAID_PARTLY', tone: 'progress' },
  NOT_DUE: { label: 'fee_state.NOT_DUE', tone: 'neutral' },
  NOT_CONFIRMED: { label: 'fee_state.NOT_CONFIRMED', tone: 'warning' },
  LATE: { label: 'fee_state.LATE', tone: 'danger' },
  NO_FEE: { label: 'fee_state.NO_FEE', tone: 'muted' },
  NO_CHARGE: { label: 'fee_state.NO_CHARGE', tone: 'muted' },
};

export const FEE_STANDING_STATUS: StatusMap = {
  OWING: { label: 'fee_standing.OWING', tone: 'danger' },
  SETTLED: { label: 'fee_standing.SETTLED', tone: 'success' },
  NO_FEE: { label: 'fee_standing.NO_FEE', tone: 'muted' },
};

/** Tone of each age bucket, in the aging bar and the filter (business 29.4.1). */
export const FEE_AGE_TONE = { not_due: 'neutral', d1_30: 'warning', d31_60: 'warning', d61_90: 'danger', d90_plus: 'danger' } as const;

export const LATE_30_CHIP: FilterChip = { field: 'oldest_days', op: 'gt', value: 30 };
export const ARREARS_CHIP: FilterChip = { field: 'arrears', op: 'gt', value: 0 };
export const NOT_CONFIRMED_CHIP: FilterChip = { field: 'state', op: 'in', value: ['NOT_CONFIRMED'] };
export const ageChip = (bucket: string): FilterChip => ({ field: 'age_bucket', op: 'in', value: [bucket] });

/** "Naplata" (business 29.4): one row per entrepreneur for the collection month. */
export const feeCollectionList: ListDefinition<FeeCollectionRow> = {
  tableKey: 'fee-collection',
  title: 'fees.title',
  icon: HandCoins,
  countLabel: 'fees.count',
  searchPlaceholder: 'fees.search',
  emptyTitle: 'fees.empty_title',
  emptyBody: 'fees.empty_body',
  defaultSort: [{ field: 'owed', direction: 'desc' }, { field: 'sp_name', direction: 'asc' }],
  columns: [
    { key: 'sp_name', header: 'fees.col.sp', type: 'text', width: { default: 230, min: 140 }, sortable: true, pinned: 'left' },
    { key: 'fee_amount', header: 'fees.col.fee', type: 'money', width: { default: 120, min: 90 }, sortable: true, align: 'end' },
    { key: 'charged', header: 'fees.col.charged', type: 'money', width: { default: 130, min: 100 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'paid', header: 'fees.col.paid', type: 'money', width: { default: 130, min: 100 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'state', header: 'fees.col.state', type: 'status', width: { default: 170, min: 120 }, sortable: true, statuses: FEE_STATE_STATUS },
    { key: 'arrears', header: 'fees.col.arrears', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'owed', header: 'fees.col.owed', type: 'money', width: { default: 140, min: 100 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'oldest_days', header: 'fees.col.oldest', type: 'number', width: { default: 130, min: 100 }, sortable: true, align: 'end' },
    { key: 'last_paid_on', header: 'fees.col.last_paid', type: 'date', width: { default: 130, min: 100 }, sortable: true },
    { key: 'statements_through', header: 'fees.col.statements', type: 'date', width: { default: 130, min: 100 }, sortable: true },
    { key: 'due_date', header: 'fees.col.due', type: 'date', width: { default: 120, min: 100 }, sortable: true, hidden: true },
    { key: 'assignee_name', header: 'fees.col.assignee', type: 'text', width: { default: 180, min: 120 }, hidden: true },
  ],
  filterFields: [
    { key: 'sp_id', label: 'fees.col.sp', editor: 'entity' },
    { key: 'state', label: 'fees.col.state', editor: 'multi_select', options: FEE_STATES.map((s) => ({ value: s, label: `fee_state.${s}` as const })) },
    { key: 'age_bucket', label: 'fees.col.age', editor: 'multi_select', options: FEE_AGE_BUCKETS.map((b) => ({ value: b, label: `fees.age.${b}` as const })) },
    { key: 'owed', label: 'fees.col.owed', editor: 'number_range' },
    { key: 'arrears', label: 'fees.col.arrears', editor: 'number_range' },
    { key: 'last_paid_on', label: 'fees.col.last_paid', editor: 'date_range' },
  ],
  statusTabs: {
    field: 'standing',
    allLabel: 'fees.tab_all',
    options: [
      { value: 'OWING', label: 'fees.tab_owing' },
      { value: 'SETTLED', label: 'fees.tab_settled' },
      { value: 'NO_FEE', label: 'fees.tab_no_fee' },
    ],
  },
  builtinViews: [
    { id: 'late30', label: 'fees.view_late30', chips: [LATE_30_CHIP] },
    { id: 'arrears', label: 'fees.view_arrears', chips: [ARREARS_CHIP] },
    { id: 'not-confirmed', label: 'fees.view_not_confirmed', chips: [NOT_CONFIRMED_CHIP] },
  ],
  card: { title: 'sp_name', subtitle: 'assignee_name', amount: 'owed', badge: 'state', meta: ['charged', 'last_paid_on'] },
};
