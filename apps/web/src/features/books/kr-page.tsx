import type { KrRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import type { GridColumn, ListDefinition } from '@sp/ui';
import { ListView } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { Receipt } from 'lucide-react';
import { useMemo } from 'react';
import { fetchKrSummary, listKr } from '@/api';
import { ExpenseDialog } from '../expenses/expense-dialog';
import { ExpenseSheet } from '../expenses/expense-sheet';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { BookPdfButton, CarryTable, MonthSelect, YearSelect, inPeriod, thisYear, type BookSearch } from './shared';

type Amount = 'goods' | 'material' | 'personal' | 'production_services' | 'other' | 'financial' | 'depreciation' | 'shortage' | 'vat' | 'recognized' | 'unrecognized';
/** Columns 5-15 of the official form (business 26.6), in its order. */
export const KR_AMOUNTS: readonly { key: Amount; header: MessageKey }[] = [
  { key: 'goods', header: 'kr.col.goods' }, { key: 'material', header: 'kr.col.material' }, { key: 'personal', header: 'kr.col.personal' },
  { key: 'production_services', header: 'kr.col.production_services' }, { key: 'other', header: 'kr.col.other' }, { key: 'financial', header: 'kr.col.financial' },
  { key: 'depreciation', header: 'kr.col.depreciation' }, { key: 'shortage', header: 'kr.col.shortage' }, { key: 'vat', header: 'kr.col.vat' },
  { key: 'recognized', header: 'kr.col.recognized' }, { key: 'unrecognized', header: 'kr.col.unrecognized' },
];
const KINDS = { EXPENSE: { label: 'kr.kind.expense', tone: 'neutral' }, DEPRECIATION: { label: 'kr.kind.depreciation', tone: 'info' } } as const;

const amount = (a: (typeof KR_AMOUNTS)[number]): GridColumn<KrRow> => ({
  key: a.key, header: a.header, type: 'money', width: { default: 120, min: 96 }, sortable: true, align: 'end', aggregate: 'sum',
  ...(a.key === 'recognized' || a.key === 'unrecognized' || a.key === 'vat' ? { group: 'kr.group.totals' as MessageKey } : { group: 'kr.group.expenses' as MessageKey }),
});

export const krList = (): ListDefinition<KrRow> => ({
  tableKey: 'expense-book',
  title: 'kr.title',
  icon: Receipt,
  countLabel: 'kr.count',
  searchPlaceholder: 'kr.search',
  emptyTitle: 'kr.empty_title',
  emptyBody: 'kr.empty_body',
  defaultSort: [{ field: 'date', direction: 'asc' }, { field: 'book_number', direction: 'asc' }],
  columns: [
    { key: 'book_number', header: 'kr.col.number', type: 'code', width: { default: 90, min: 70 }, sortable: true, pinned: 'left' },
    { key: 'date', header: 'kr.col.date', type: 'date', width: { default: 120, min: 100 }, sortable: true },
    { key: 'description', header: 'kr.col.description', type: 'text', width: { default: 280, min: 160 }, sortable: true },
    ...KR_AMOUNTS.map(amount),
    { key: 'kind', header: 'kr.col.kind', type: 'status', width: { default: 130, min: 100 }, statuses: KINDS, hidden: true },
  ],
  filterFields: [
    { key: 'date', label: 'kr.col.date', editor: 'date_range' },
    { key: 'description', label: 'kr.col.description', editor: 'text' },
    { key: 'kind', label: 'kr.col.kind', editor: 'multi_select', options: Object.entries(KINDS).map(([value, s]) => ({ value, label: s.label })) },
  ],
  card: { title: 'description', subtitle: 'date', amount: 'recognized', badge: 'kind', meta: ['book_number', 'vat'] },
});

/** Knjiga rashoda (business 26.6): the official form over the SP's expenses and the depreciation rows of the KSS. */
export function KrPage({ spId, search, onSearch }: { spId: string; search: ListSearch & BookSearch; onSearch: (p: Partial<ListSearch & BookSearch>) => void }) {
  const year = search.year ?? thisYear();
  const { data: summary } = useQuery({ queryKey: ['sp', spId, 'kr-summary', year], queryFn: () => fetchKrSummary(spId, year) });
  const definition = useMemo(() => krList(), []);
  // A row is an expense: it opens the expense drawer (14.3), where the book column and share are edited.
  return (
    <>
    <ListView
      key={`${year}:${search.month ?? ''}`}
      definition={definition}
      summary={summary ? <CarryTable columns={KR_AMOUNTS} months={summary.months} month={search.month} /> : null}
      state={toListState(search)}
      onStateChange={(p) => onSearch(toSearchPatch(p))}
      fetchPage={(input) => listKr(spId, inPeriod(input, year, search.month, 'date'))}
      queryScope={['sp', spId, 'kr', year, search.month ?? 0]}
      onOpenRow={(r) => { if (r.expense_id) onSearch({ item: r.expense_id }); }}
      actions={<><YearSelect year={year} onChange={(y) => onSearch({ year: y })} /><MonthSelect month={search.month} onChange={(m) => onSearch({ month: m })} /><BookPdfButton spId={spId} book="KR" year={year} /></>}
    />
    <ExpenseSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onEdit={(id) => onSearch({ edit: id })} />
    <ExpenseDialog spId={spId} open={!!search.edit} id={search.edit} onClose={() => onSearch({ edit: undefined })} />
    </>
  );
}
