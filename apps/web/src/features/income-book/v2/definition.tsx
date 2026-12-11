import type { IncomeEntryRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { BookOpen } from 'lucide-react';
import type { GridColumn, ListDefinition } from '@sp/ui';
import { incomeList } from '../definition';

type AmountKey = 'products' | 'goods' | 'services' | 'other' | 'financial' | 'total_net' | 'pdv';

/** The amount columns of the official form (business 26.3), in its order and with its numbers. */
export const KPR_V2_AMOUNTS: readonly { key: AmountKey; header: MessageKey; group?: MessageKey }[] = [
  { key: 'products', header: 'kpr2.col.products', group: 'kpr2.group.sales' },
  { key: 'goods', header: 'kpr2.col.goods', group: 'kpr2.group.sales' },
  { key: 'services', header: 'kpr2.col.services', group: 'kpr2.group.sales' },
  { key: 'other', header: 'kpr2.col.other' },
  { key: 'financial', header: 'kpr2.col.financial' },
  { key: 'total_net', header: 'kpr2.col.total_net' },
  { key: 'pdv', header: 'kpr2.col.pdv' },
];

const amount = (a: (typeof KPR_V2_AMOUNTS)[number]): GridColumn<IncomeEntryRow> => ({
  key: a.key, header: a.header, ...(a.group ? { group: a.group } : {}), type: 'money', width: { default: 130, min: 100 }, sortable: true, align: 'end', aggregate: 'sum',
  ...(a.key === 'total_net' ? { moneyTone: 'in' as const } : {}),
});

/**
 * Knjiga prihoda V2: the official form's layout over the same entries as V1 (business 26.3). Every amount column is
 * shown, PDV included; filters, views, source and status are those of V1.
 */
export function incomeListV2(): ListDefinition<IncomeEntryRow> {
  const v1 = incomeList(new Set());
  const keep = (key: string) => v1.columns.find((c) => c.key === key)!;
  return {
    ...v1,
    tableKey: 'income-book-v2',
    icon: BookOpen,
    columns: [
      { ...keep('entry_number'), header: 'kpr2.col.number', width: { default: 96, min: 80 } },
      { ...keep('posted_at'), header: 'kpr2.col.date' },
      { ...keep('description'), header: 'kpr2.col.description' },
      ...KPR_V2_AMOUNTS.map(amount),
      { ...keep('source'), hidden: true },
      keep('status'),
    ],
    card: { title: 'description', subtitle: 'posted_at', amount: 'total_net', badge: 'source', meta: ['entry_number', 'pdv'] },
  };
}
