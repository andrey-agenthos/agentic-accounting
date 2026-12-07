import type { ExpenseCategory, ExpenseRow } from '@sp/contracts';
import type { MessageKey, TFunction } from '@sp/messages';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, StatusBadge,
  type ListDefinition, type StatusMap,
} from '@sp/ui';
import { Wallet } from 'lucide-react';
import { pickerCategories, type CategoryView } from './categories';

export const EXPENSE_SOURCE_STATUSES: StatusMap = {
  STATEMENT: { label: 'expense_source.statement', tone: 'info' },
  MANUAL: { label: 'expense_source.manual', tone: 'neutral' },
  DOCUMENT: { label: 'expense_source.document', tone: 'sent' },
};
const sourceOptions = Object.entries(EXPENSE_SOURCE_STATUSES).map(([value, s]) => ({ value, label: s.label }));

type Options = {
  t: TFunction;
  categories: readonly ExpenseCategory[] | undefined;
  viewOf: (id: string | null) => CategoryView;
  canEdit: boolean;
  onCategory: (row: ExpenseRow, categoryId: string | null) => void;
};

/** The category chip; editable inline: the change teaches the rule and offers "apply to similar" (business 14.3). */
function CategoryCell({ row, o }: { row: ExpenseRow; o: Options }) {
  const v = o.viewOf(row.category_id);
  const chip = <StatusBadge tone={v.tone} caret={o.canEdit}>{v.name}</StatusBadge>;
  if (!o.canEdit) return chip;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="inline-flex items-center" onClick={(e) => e.stopPropagation()} aria-label={o.t('expenses.change_category')}>{chip}</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent onClick={(e) => e.stopPropagation()}>
        {pickerCategories(o.categories).map((c) => (
          <DropdownMenuItem key={c.id} onSelect={() => o.onCategory(row, c.id)}>{o.viewOf(c.id).name}</DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => o.onCategory(row, null)}>{o.t('expenses.uncategorized')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const expenseList = (o: Options): ListDefinition<ExpenseRow> => ({
  tableKey: 'expenses',
  title: 'expenses.title',
  icon: Wallet,
  countLabel: 'expenses.count',
  searchPlaceholder: 'expenses.search',
  emptyTitle: 'expenses.empty_title',
  emptyBody: 'expenses.empty_body',
  defaultSort: [{ field: 'date', direction: 'desc' }],
  columns: [
    {
      key: 'title', header: 'expenses.col.title', type: 'custom', width: { default: 320, min: 180 }, sortable: true, pinned: 'left',
      render: (r) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{r.title}</span>
          <StatusBadge tone={EXPENSE_SOURCE_STATUSES[r.source]!.tone}>{o.t(EXPENSE_SOURCE_STATUSES[r.source]!.label as MessageKey)}</StatusBadge>
        </span>
      ),
      text: (r) => r.title,
    },
    { key: 'date', header: 'expenses.col.date', type: 'date', width: { default: 120, min: 100 }, sortable: true },
    {
      key: 'category_id', header: 'expenses.col.category', type: 'custom', width: { default: 240, min: 160 },
      render: (r) => <CategoryCell row={r} o={o} />,
      text: (r) => o.viewOf(r.category_id).name,
    },
    { key: 'supplier', header: 'expenses.col.supplier', type: 'text', width: { default: 180, min: 120 }, sortable: true, hidden: true },
    { key: 'amount', header: 'expenses.col.amount', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', moneyTone: 'out' },
    {
      key: 'amount_bam', header: 'expenses.col.amount_bam', type: 'money', width: { default: 150, min: 110 }, sortable: true, align: 'end', aggregate: 'sum', currencyKey: 'bam',
      render: (r) =>
        r.rate_missing ? <StatusBadge tone="warning">{o.t('expenses.no_rate')}</StatusBadge> : r.amount_bam ? <span className="font-figures">{r.amount_bam.replace('.', ',')}</span> : null,
      text: (r) => r.amount_bam ?? '',
    },
  ],
  filterFields: [
    { key: 'date', label: 'expenses.col.date', editor: 'date_range' },
    { key: 'category_id', label: 'expenses.col.category', editor: 'entity' },
    { key: 'supplier', label: 'expenses.col.supplier', editor: 'text' },
    { key: 'amount', label: 'expenses.col.amount', editor: 'number_range' },
    { key: 'source', label: 'expenses.col.source', editor: 'multi_select', options: sourceOptions },
    { key: 'rate_missing', label: 'expenses.no_rate', editor: 'boolean' },
  ],
  builtinViews: [
    { id: 'uncategorized', label: 'expenses.view_uncategorized', chips: [{ field: 'uncategorized', op: 'eq', value: true }] },
    { id: 'categorized', label: 'expenses.view_categorized', chips: [{ field: 'uncategorized', op: 'eq', value: false }] },
    { id: 'taxes', label: 'expenses.view_taxes', chips: [{ field: 'category_id', op: 'in', value: ['SYS_TAXES'] }] },
  ],
  card: { title: 'title', subtitle: 'date', amount: 'amount', badge: 'source', meta: ['supplier'] },
});

