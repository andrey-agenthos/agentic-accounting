import type { TaxKind, TaxRow } from '@sp/contracts';
import { TAX_STATES } from '@sp/contracts';
import type { MessageKey, TFunction } from '@sp/messages';
import { StatusBadge, type ListDefinition, type StatusMap } from '@sp/ui';
import { HandCoins, Receipt } from 'lucide-react';

export const TAX_STATE_STATUSES: StatusMap = {
  UPCOMING: { label: 'taxes.state.UPCOMING', tone: 'muted' },
  OPEN: { label: 'taxes.state.OPEN', tone: 'info' },
  DUE_SOON: { label: 'taxes.state.DUE_SOON', tone: 'warning' },
  LATE: { label: 'taxes.state.LATE', tone: 'danger' },
  PAID_PARTLY: { label: 'taxes.state.PAID_PARTLY', tone: 'progress' },
  PAID: { label: 'taxes.state.PAID', tone: 'success' },
};
const stateOptions = TAX_STATES.map((s) => ({ value: s, label: TAX_STATE_STATUSES[s]!.label }));

export const periodLabel = (r: Pick<TaxRow, 'period_month' | 'period_year'>) => `${String(r.period_month).padStart(2, '0')}/${r.period_year}`;

/** The running month is a preview until it closes (business 15.2). */
function PeriodCell({ row, t }: { row: TaxRow; t: TFunction }) {
  return (
    <span className="flex items-center gap-2">
      <span className="font-figures">{periodLabel(row)}</span>
      {row.preview ? <StatusBadge tone="muted">{t('taxes.preview')}</StatusBadge> : null}
    </span>
  );
}

/** One list per kind: contributions and income tax are separate menu rows (each row's drawer holds its form 1002 / 1007). */
export const taxList = (t: TFunction, kind: TaxKind): ListDefinition<TaxRow> => ({
  tableKey: kind === 'CONTRIBUTIONS' ? 'contributions' : 'income-tax',
  title: kind === 'CONTRIBUTIONS' ? 'taxes.tab_contributions' : 'taxes.tab_income_tax',
  icon: kind === 'CONTRIBUTIONS' ? HandCoins : Receipt,
  countLabel: 'taxes.count',
  searchPlaceholder: 'taxes.search',
  emptyTitle: 'taxes.empty_title',
  emptyBody: 'taxes.empty_body',
  defaultSort: [{ field: 'period_month', direction: 'desc' }],
  columns: [
    {
      key: 'period_month', header: 'taxes.col.period', type: 'custom', width: { default: 150, min: 110 }, sortable: true, pinned: 'left',
      render: (r) => <PeriodCell row={r} t={t} />,
      text: (r) => periodLabel(r),
    },
    { key: 'base', header: 'taxes.col.base', type: 'money', width: { default: 140, min: 100 }, sortable: true, align: 'end', hidden: true },
    { key: 'income', header: 'taxes.col.income', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', hidden: true },
    { key: 'ytd', header: 'taxes.col.ytd', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', hidden: true },
    { key: 'amount', header: 'taxes.col.amount', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum' },
    { key: 'paid_amount', header: 'taxes.col.paid', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum', moneyTone: 'in' },
    { key: 'due_date', header: 'taxes.col.due', type: 'date', width: { default: 130, min: 100 }, sortable: true },
    { key: 'state', header: 'taxes.col.state', type: 'status', width: { default: 160, min: 120 }, statuses: TAX_STATE_STATUSES },
    { key: 'paid_on', header: 'taxes.col.paid_on', type: 'date', width: { default: 130, min: 100 }, hidden: true },
    {
      key: 'activity', header: 'taxes.col.activity', type: 'custom', width: { default: 200, min: 120 }, hidden: true,
      render: (r) => (r.activity ? t(`taxes.activity.${r.activity}` as MessageKey) : null),
      text: (r) => r.activity ?? '',
    },
  ],
  filterFields: [
    { key: 'state', label: 'taxes.col.state', editor: 'multi_select', options: stateOptions },
    { key: 'due_date', label: 'taxes.col.due', editor: 'date_range' },
    { key: 'amount', label: 'taxes.col.amount', editor: 'number_range' },
  ],
  builtinViews: [{ id: 'unpaid', label: 'taxes.view_unpaid', chips: [{ field: 'state', op: 'in', value: ['OPEN', 'DUE_SOON', 'LATE', 'PAID_PARTLY'] }] }],
  card: { title: 'period_month', renderTitle: (r) => <PeriodCell row={r} t={t} />, subtitle: 'due_date', amount: 'amount', badge: 'state', meta: [] },
});
