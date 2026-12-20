import { CalendarCheck } from 'lucide-react';
import { createElement } from 'react';
import type { ListDefinition } from '@sp/ui';
import { MONTH_BUCKETS, OVERVIEW_STATES, type OverviewRow } from '@sp/contracts';
import { LimitBar } from './limit-bar';
import { OverLimitBadge } from './over-limit-badge';
import { CATEGORY_STATUSES, PDV_STATUS_TONES } from '../sps/definition';
import { FilingStepper, IssueCount, StateBadge } from './issues';

const stateLabel = (s: (typeof OVERVIEW_STATES)[number]) => `overview_state.${s}` as 'overview_state.ready';
const stateOpts = OVERVIEW_STATES.map((s) => ({ value: s, label: stateLabel(s) }));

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
    {
      key: 'tax_filed', header: 'overview.col.tax_step', type: 'custom', width: { default: 120, min: 100 }, sortable: true, align: 'center',
      render: (r) => createElement(FilingStepper, { row: r, kind: 'INCOME_TAX' }), text: (r) => `${r.tax_filed} ${r.income_tax_status ?? ''}`,
    },
    {
      key: 'contributions_filed', header: 'overview.col.contributions_step', type: 'custom', width: { default: 120, min: 100 }, sortable: true, align: 'center',
      render: (r) => createElement(FilingStepper, { row: r, kind: 'CONTRIBUTIONS' }), text: (r) => `${r.contributions_filed} ${r.contributions_status ?? ''}`,
    },
    {
      // Business 26.5.6: only an SP in PDV files and pays PDV.
      key: 'vat_filed', header: 'overview.col.vat_step', type: 'custom', width: { default: 120, min: 100 }, sortable: true, align: 'center',
      render: (r) => (r.pdv_status === 'IN_PDV' ? createElement(FilingStepper, { row: r, kind: 'VAT' }) : null),
      text: (r) => (r.pdv_status === 'IN_PDV' ? `${r.vat_filed} ${r.vat_status ?? ''}` : ''),
    },
    { key: 'owner', header: 'overview.col.name', type: 'text', width: { default: 180, min: 120 }, hidden: true },
    { key: 'tax_regime', header: 'sps.col.category', type: 'status', width: { default: 110, min: 90 }, sortable: true, statuses: CATEGORY_STATUSES },
    { key: 'pdv_status', header: 'sps.col.pdv', type: 'status', width: { default: 100, min: 80 }, sortable: true, statuses: PDV_STATUS_TONES },
    {
      key: 'activity_type', header: 'overview.col.activity', type: 'status', width: { default: 130, min: 100 }, sortable: true,
      statuses: { PRIMARY: { label: 'activity.PRIMARY', tone: 'neutral' }, SUPPLEMENTARY: { label: 'activity.SUPPLEMENTARY', tone: 'info' }, ADDITIONAL: { label: 'activity.ADDITIONAL', tone: 'progress' } },
    },
    {
      key: 'state', header: 'overview.col.state', type: 'custom', width: { default: 190, min: 140 }, sortable: true,
      // The state of the month (business 6.2.1, 28.4): the first step not done, its label, the tone of that step; never a channel.
      render: (r) => createElement(StateBadge, { row: r }), text: (r) => r.state,
    },
    {
      key: 'open_count', header: 'overview.col.open', type: 'custom', width: { default: 110, min: 80 }, sortable: true, align: 'end',
      render: (r) => createElement(IssueCount, { row: r }), text: (r) => String(r.open_count),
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
    { key: 'contributions', header: 'overview.col.contributions', type: 'money', width: { default: 140, min: 110 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'income_tax', header: 'overview.col.tax', type: 'money', width: { default: 130, min: 100 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'service_fee', header: 'overview.col.fee', type: 'money', width: { default: 120, min: 90 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'arrears', header: 'overview.col.arrears', type: 'money', width: { default: 130, min: 100 }, align: 'end', hidden: true },
    { key: 'total_due', header: 'overview.col.total', type: 'money', width: { default: 160, min: 120 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'limit_percent', header: 'overview.col.limit', type: 'custom', width: { default: 160, min: 110 }, sortable: true, render: (r) => LimitBar({ value: r.limit_percent }), text: (r) => `${r.limit_percent}%` },
    { key: 'over_limit', header: 'over_limit.badge', type: 'custom', width: { default: 130, min: 110 }, render: (r) => createElement(OverLimitBadge, { over: r.over_limit }), text: (r) => String(r.over_limit) },
    { key: 'review_count', header: 'overview.col.review', type: 'number', width: { default: 110, min: 80 }, sortable: true, align: 'end', aggregate: 'sum', hidden: true },
    { key: 'invoices_issued', header: 'overview.col.issued', type: 'number', width: { default: 120, min: 90 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'invoices_paid', header: 'overview.col.paid', type: 'number', width: { default: 100, min: 80 }, sortable: true, align: 'end', aggregate: 'sum' },
  ],
  filterFields: [
    { key: 'state', label: 'overview.col.state', editor: 'multi_select', options: stateOpts },
    // The progress line of "Čeka vas" links here with one bucket (business 28.13.6, R-28.28).
    { key: 'bucket', label: 'overview.col.bucket', editor: 'multi_select', options: MONTH_BUCKETS.map((b) => ({ value: b, label: `month_bucket_name.${b}` as const })) },
    { key: 'tax_regime', label: 'sps.col.category', editor: 'multi_select', options: [{ value: 'SMALL_LUMP_SUM', label: 'sp_flag.small' }, { value: 'STANDARD', label: 'sp_flag.standard' }] },
    { key: 'pdv_status', label: 'sps.col.pdv', editor: 'multi_select', options: [{ value: 'NOT_IN_PDV', label: 'pdv_status.NOT_IN_PDV' }, { value: 'IN_PDV', label: 'sp_flag.pdv' }] },
    { key: 'activity_type', label: 'overview.col.activity', editor: 'multi_select', options: [{ value: 'PRIMARY', label: 'activity.PRIMARY' }, { value: 'SUPPLEMENTARY', label: 'activity.SUPPLEMENTARY' }, { value: 'ADDITIONAL', label: 'activity.ADDITIONAL' }] },
    { key: 'income', label: 'overview.col.income', editor: 'number_range' },
    { key: 'total_due', label: 'overview.col.total', editor: 'number_range' },
    { key: 'open_count', label: 'overview.col.open', editor: 'number_range' },
    { key: 'tax_filed', label: 'overview.col.tax_filed', editor: 'boolean' },
    { key: 'contributions_filed', label: 'overview.col.contributions_filed', editor: 'boolean' },
    { key: 'vat_filed', label: 'overview.col.vat_filed', editor: 'boolean' },
    { key: 'email_status', label: 'overview.col.email', editor: 'multi_select', options: ['NOT_SENT', 'QUEUED', 'SENT', 'FAILED'].map((v) => ({ value: v, label: `email_status.${v}` as 'email_status.SENT' })) },
  ],
  // Phases, not the six states (business 6.2.1): the exact state stays in its column.
  statusTabs: {
    field: 'state',
    options: [
      { value: 'action', label: 'overview.tab_action', values: ['blocked', 'ready', 'late', 'unfiled'], tone: 'warning' },
      { value: 'waiting', label: 'overview.tab_waiting', values: ['notified'], tone: 'sent' },
      { value: 'done', label: 'overview.tab_done', values: ['done'], tone: 'success' },
    ],
  },
  builtinViews: [
    { id: 'ready', label: 'overview.view_ready', chips: [{ field: 'state', op: 'in', value: ['ready'] }] },
  ],
  card: { title: 'name', subtitle: 'owner', amount: 'total_due', badge: 'state', meta: ['income', 'open_count'] },
};
