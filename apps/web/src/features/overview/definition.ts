import { CalendarCheck } from 'lucide-react';
import type { ListDefinition } from '@sp/ui';
import type { OverviewRow } from '@/mock/data';
import { LimitBar } from './limit-bar';

const states = ['ready', 'review', 'missing_statement', 'emailed'] as const;
const stateOpts = states.map((s) => ({ value: s, label: `overview_state.${s}` as 'overview_state.ready' }));

export const overviewList: ListDefinition<OverviewRow> = {
  tableKey: 'monthly-overview',
  title: 'overview.title',
  icon: CalendarCheck,
  countLabel: 'overview.count',
  searchPlaceholder: 'overview.search',
  emptyTitle: 'overview.empty_title',
  emptyBody: 'overview.empty_body',
  defaultSort: [{ field: 'name', direction: 'asc' }],
  columns: [
    { key: 'name', header: 'overview.col.name', type: 'text', width: { default: 250, min: 160 }, sortable: true, pinned: 'left' },
    { key: 'owner', header: 'overview.col.name', type: 'text', width: { default: 180, min: 120 }, hidden: true },
    {
      key: 'activity_type', header: 'overview.col.activity', type: 'status', width: { default: 130, min: 100 }, sortable: true,
      statuses: { MAIN: { label: 'activity.MAIN', tone: 'neutral' }, SUPPLEMENTARY: { label: 'activity.SUPPLEMENTARY', tone: 'info' }, ADDITIONAL: { label: 'activity.ADDITIONAL', tone: 'progress' } },
    },
    {
      key: 'state', header: 'overview.col.state', type: 'status', width: { default: 190, min: 140 }, sortable: true,
      statuses: {
        ready: { label: 'overview_state.ready', tone: 'success' }, review: { label: 'overview_state.review', tone: 'warning' },
        missing_statement: { label: 'overview_state.missing_statement', tone: 'danger' }, emailed: { label: 'overview_state.emailed', tone: 'sent' },
      },
    },
    { key: 'income', header: 'overview.col.income', type: 'money', width: { default: 140, min: 110 }, sortable: true, align: 'end', aggregate: 'sum', moneyTone: 'in' },
    { key: 'expenses', header: 'overview.col.expenses', type: 'money', width: { default: 140, min: 110 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'invoices_issued', header: 'overview.col.issued', type: 'number', width: { default: 120, min: 90 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'invoices_paid', header: 'overview.col.paid', type: 'number', width: { default: 100, min: 80 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'contributions', header: 'overview.col.contributions', type: 'money', width: { default: 140, min: 110 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'income_tax', header: 'overview.col.tax', type: 'money', width: { default: 130, min: 100 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'service_fee', header: 'overview.col.fee', type: 'money', width: { default: 120, min: 90 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'total_due', header: 'overview.col.total', type: 'money', width: { default: 160, min: 120 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'limit_progress', header: 'overview.col.limit', type: 'custom', width: { default: 160, min: 110 }, sortable: true, render: (r) => LimitBar({ value: r.limit_progress }), text: (r) => `${r.limit_progress}%` },
    { key: 'review_count', header: 'overview.col.review', type: 'number', width: { default: 110, min: 80 }, sortable: true, align: 'end', aggregate: 'sum' },
  ],
  filterFields: [
    { key: 'state', label: 'overview.col.state', editor: 'multi_select', options: stateOpts },
    { key: 'activity_type', label: 'overview.col.activity', editor: 'multi_select', options: [{ value: 'MAIN', label: 'activity.MAIN' }, { value: 'SUPPLEMENTARY', label: 'activity.SUPPLEMENTARY' }, { value: 'ADDITIONAL', label: 'activity.ADDITIONAL' }] },
    { key: 'income', label: 'overview.col.income', editor: 'number_range' },
    { key: 'total_due', label: 'overview.col.total', editor: 'number_range' },
    { key: 'review_count', label: 'overview.col.review', editor: 'number_range' },
  ],
  statusTabs: { field: 'state', options: stateOpts },
  builtinViews: [
    { id: 'attention', label: 'overview.view_attention', chips: [{ field: 'state', op: 'in', value: ['review', 'missing_statement'] }] },
    { id: 'ready', label: 'overview.view_ready', chips: [{ field: 'state', op: 'in', value: ['ready'] }] },
  ],
  card: { title: 'name', subtitle: 'owner', amount: 'total_due', badge: 'state', meta: ['income', 'review_count'] },
};
