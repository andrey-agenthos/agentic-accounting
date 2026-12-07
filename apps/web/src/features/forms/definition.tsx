import type { FormRow } from '@sp/contracts';
import type { TFunction } from '@sp/messages';
import { StatusBadge, type ListDefinition } from '@sp/ui';
import { FileSpreadsheet } from 'lucide-react';
import { TAX_STATE_STATUSES, periodLabel } from '../taxes/definition';

const FORM_OPTIONS = [{ value: '1002', label: 'forms.form_1002' as const }, { value: '1007', label: 'forms.form_1007' as const }];

export const formList = (t: TFunction): ListDefinition<FormRow> => ({
  tableKey: 'forms',
  title: 'forms.title',
  icon: FileSpreadsheet,
  countLabel: 'forms.count',
  searchPlaceholder: 'forms.search',
  emptyTitle: 'forms.empty_title',
  emptyBody: 'forms.empty_body',
  defaultSort: [{ field: 'period_month', direction: 'desc' }],
  columns: [
    { key: 'form', header: 'forms.col.form', type: 'code', width: { default: 100, min: 80 }, pinned: 'left' },
    {
      key: 'period_month', header: 'forms.col.period', type: 'custom', width: { default: 130, min: 100 }, sortable: true,
      render: (r) => <span className="font-figures">{periodLabel(r)}</span>,
      text: (r) => periodLabel(r),
    },
    { key: 'amount', header: 'forms.col.amount', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end' },
    { key: 'state', header: 'forms.col.state', type: 'status', width: { default: 160, min: 120 }, statuses: TAX_STATE_STATUSES },
    {
      key: 'missing', header: 'forms.col.data', type: 'custom', width: { default: 140, min: 100 },
      render: (r) => <StatusBadge tone={r.missing.length > 0 ? 'warning' : 'success'}>{t(r.missing.length > 0 ? 'forms.data_missing' : 'forms.data_ready')}</StatusBadge>,
      text: (r) => (r.missing.length > 0 ? r.missing.join(',') : ''),
    },
    { key: 'last_xml_at', header: 'forms.col.xml', type: 'date', width: { default: 150, min: 110 }, hidden: true },
    { key: 'last_pdf_at', header: 'forms.col.pdf', type: 'date', width: { default: 150, min: 110 }, hidden: true },
  ],
  filterFields: [
    { key: 'form', label: 'forms.col.form', editor: 'multi_select', options: FORM_OPTIONS },
    { key: 'state', label: 'forms.col.state', editor: 'multi_select', options: Object.entries(TAX_STATE_STATUSES).map(([value, s]) => ({ value, label: s.label })) },
    { key: 'amount', label: 'forms.col.amount', editor: 'number_range' },
  ],
  statusTabs: { field: 'form', options: FORM_OPTIONS },
  card: { title: 'form', subtitle: 'period_month', amount: 'amount', badge: 'state', meta: [] },
});
