import { CalendarCheck } from 'lucide-react';
import { createElement } from 'react';
import type { ListDefinition } from '@sp/ui';
import type { OverviewRow } from '@sp/contracts';
import { LimitBar } from './limit-bar';
import { OverLimitBadge } from './over-limit-badge';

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
    { key: 'over_limit', header: 'over_limit.badge', type: 'custom', width: { default: 130, min: 110 }, render: (r) => createElement(OverLimitBadge, { over: r.over_limit }), text: (r) => String(r.over_limit) },
    { key: 'owner', header: 'overview.col.name', type: 'text', width: { default: 180, min: 120 }, hidden: true },
    {
      key: 'activity_type', header: 'overview.col.activity', type: 'status', width: { default: 130, min: 100 }, sortable: true,
      statuses: { PRIMARY: { label: 'activity.PRIMARY', tone: 'neutral' }, SUPPLEMENTARY: { label: 'activity.SUPPLEMENTARY', tone: 'info' }, ADDITIONAL: { label: 'activity.ADDITIONAL', tone: 'progress' } },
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
    { key: 'statements_through', header: 'overview.col.statements', type: 'date', width: { default: 130, min: 100 } },
    {
      key: 'email_status', header: 'overview.col.email', type: 'status', width: { default: 120, min: 90 }, sortable: true,
      statuses: {
        NOT_SENT: { label: 'email_status.NOT_SENT', tone: 'neutral' }, QUEUED: { label: 'email_status.QUEUED', tone: 'progress' },
        SENT: { label: 'email_status.SENT', tone: 'sent' }, FAILED: { label: 'email_status.FAILED', tone: 'danger' },
      },
    },
    { key: 'invoices_issued', header: 'overview.col.issued', type: 'number', width: { default: 120, min: 90 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'invoices_paid', header: 'overview.col.paid', type: 'number', width: { default: 100, min: 80 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'contributions', header: 'overview.col.contributions', type: 'money', width: { default: 140, min: 110 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'income_tax', header: 'overview.col.tax', type: 'money', width: { default: 130, min: 100 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'service_fee', header: 'overview.col.fee', type: 'money', width: { default: 120, min: 90 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'arrears', header: 'overview.col.arrears', type: 'money', width: { default: 130, min: 100 }, align: 'end', hidden: true },
    { key: 'total_due', header: 'overview.col.total', type: 'money', width: { default: 160, min: 120 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'limit_percent', header: 'overview.col.limit', type: 'custom', width: { default: 160, min: 110 }, sortable: true, render: (r) => LimitBar({ value: r.limit_percent }), text: (r) => `${r.limit_percent}%` },
    { key: 'review_count', header: 'overview.col.review', type: 'number', width: { default: 110, min: 80 }, sortable: true, align: 'end', aggregate: 'sum' },
  ],
  filterFields: [
    { key: 'state', label: 'overview.col.state', editor: 'multi_select', options: stateOpts },
    { key: 'activity_type', label: 'overview.col.activity', editor: 'multi_select', options: [{ value: 'PRIMARY', label: 'activity.PRIMARY' }, { value: 'SUPPLEMENTARY', label: 'activity.SUPPLEMENTARY' }, { value: 'ADDITIONAL', label: 'activity.ADDITIONAL' }] },
    { key: 'income', label: 'overview.col.income', editor: 'number_range' },
    { key: 'total_due', label: 'overview.col.total', editor: 'number_range' },
    { key: 'review_count', label: 'overview.col.review', editor: 'number_range' },
    { key: 'email_status', label: 'overview.col.email', editor: 'multi_select', options: ['NOT_SENT', 'QUEUED', 'SENT', 'FAILED'].map((v) => ({ value: v, label: `email_status.${v}` as 'email_status.SENT' })) },
  ],
  statusTabs: { field: 'state', options: stateOpts },
  builtinViews: [
    { id: 'attention', label: 'overview.view_attention', chips: [{ field: 'state', op: 'in', value: ['review', 'missing_statement'] }] },
    { id: 'ready', label: 'overview.view_ready', chips: [{ field: 'state', op: 'in', value: ['ready'] }] },
  ],
  card: { title: 'name', subtitle: 'owner', amount: 'total_due', badge: 'state', meta: ['income', 'review_count'] },
};
