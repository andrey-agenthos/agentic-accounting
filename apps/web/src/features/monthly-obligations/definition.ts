import { Mail } from 'lucide-react';
import { READINESS, type OverviewRow } from '@sp/contracts';
import type { ListDefinition } from '@sp/ui';

const tones = {
  OVER_LIMIT: 'danger', READY: 'success', ALREADY_SENT: 'sent', NO_EMAIL: 'danger', MISSING_STATEMENT: 'danger', OPEN_QUESTIONS: 'warning', MISSING_DATA: 'warning', NOTHING_TO_PAY: 'neutral',
} as const;
const readinessOpts = READINESS.map((v) => ({ value: v, label: `readiness.${v}` as 'readiness.READY' }));

export const emailRunList: ListDefinition<OverviewRow> = {
  tableKey: 'email-run',
  title: 'email_run.title',
  icon: Mail,
  countLabel: 'email_run.count',
  searchPlaceholder: 'email_run.search',
  emptyTitle: 'email_run.empty_title',
  emptyBody: 'email_run.empty_body',
  defaultSort: [{ field: 'name', direction: 'asc' }],
  columns: [
    { key: 'name', header: 'email_run.col.name', type: 'text', width: { default: 260, min: 160 }, sortable: true, pinned: 'left' },
    {
      key: 'readiness', header: 'email_run.col.readiness', type: 'status', width: { default: 180, min: 130 }, sortable: true,
      statuses: Object.fromEntries(READINESS.map((v) => [v, { label: `readiness.${v}` as 'readiness.READY', tone: tones[v] }])),
    },
    {
      key: 'email_status', header: 'overview.col.email', type: 'status', width: { default: 120, min: 90 }, sortable: true,
      statuses: {
        NOT_SENT: { label: 'email_status.NOT_SENT', tone: 'neutral' }, QUEUED: { label: 'email_status.QUEUED', tone: 'progress' },
        SENT: { label: 'email_status.SENT', tone: 'sent' }, FAILED: { label: 'email_status.FAILED', tone: 'danger' },
      },
    },
    // The items of the total, still unpaid, in the order of the email (business 8.2): they always add up to `total_due`.
    { key: 'income_tax_unpaid', header: 'overview.col.tax', type: 'money', width: { default: 130, min: 100 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'contributions_unpaid', header: 'overview.col.contributions', type: 'money', width: { default: 130, min: 100 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'service_fee_unpaid', header: 'overview.col.fee', type: 'money', width: { default: 120, min: 90 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'arrears', header: 'overview.col.arrears', type: 'money', width: { default: 140, min: 100 }, sortable: true, align: 'end', aggregate: 'sum' },
    // PDV (business 26.5): right before the total; 0,00 for an SP not in PDV.
    { key: 'vat_unpaid', header: 'overview.col.vat', type: 'money', width: { default: 120, min: 90 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'total_due', header: 'email_run.col.total', type: 'money', width: { default: 160, min: 120 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'statements_through', header: 'email_run.col.statements', type: 'date', width: { default: 130, min: 100 } },
    { key: 'review_count', header: 'email_run.col.review', type: 'number', width: { default: 110, min: 80 }, sortable: true, align: 'end' },
  ],
  filterFields: [
    { key: 'readiness', label: 'email_run.col.readiness', editor: 'multi_select', options: readinessOpts },
    { key: 'email_status', label: 'email_run.col.email', editor: 'multi_select', options: ['NOT_SENT', 'QUEUED', 'SENT', 'FAILED'].map((v) => ({ value: v, label: `email_status.${v}` as 'email_status.SENT' })) },
    { key: 'total_due', label: 'email_run.col.total', editor: 'number_range' },
  ],
  statusTabs: { field: 'readiness', options: readinessOpts, display: 'select', allLabel: 'email_run.all_sps' },
  card: { title: 'name', amount: 'total_due', badge: 'readiness', meta: ['income_tax_unpaid', 'contributions_unpaid', 'service_fee_unpaid', 'arrears', 'vat_unpaid', 'email_status'] },
};
