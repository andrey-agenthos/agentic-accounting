import { INCOME_BOOK_COLUMNS, type FilterAst, type IncomeBookColumn, type IncomeSummary, type ListInput } from '@sp/contracts';
import { BCP47 } from '@sp/messages';
import { useI18n, useT } from '@sp/messages/react';
import { Button, ListView, Money, Select, StatBand, StatNote, StatStrip, StatTile } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo } from 'react';
import { fetchIncomeSummary, listIncome } from '@/api';
import { todayIso } from '@/shared/dates';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { incomeList } from './definition';
import { BookPdfButton } from '../books/shared';
import { CarryStrip } from './v2/carry-strip';
import { incomeListV2 } from './v2/definition';
import { EntryDialog } from './entry-dialog';
import { EntrySheet } from './entry-sheet';

export type IncomeSearch = ListSearch & { year?: number | undefined; month?: number | undefined };

/** The list is always one year of the book; the year is part of the URL and of the query key. */
const forYear = (input: ListInput, year: number, month?: number): ListInput => {
  const pad = (n: number) => String(n).padStart(2, '0');
  const range = month ? [{ posted_at: { between: [`${year}-${pad(month)}-01`, `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`] } }] : [];
  const filter: FilterAst = { and: [{ year: { eq: year } }, ...range, ...(input.filter?.and ?? [])] } as FilterAst;
  return { ...input, filter };
};

function SummaryStrip({ summary }: { summary: IncomeSummary }) {
  const { t, locale } = useI18n();
  const months = new Map(summary.months.map((m) => [m.month, m]));
  const open = summary.payments_without_entry;
  return (
    <StatStrip
      footer={(
        <>
          <StatBand>
            <ol className="grid grid-cols-6 gap-x-3 gap-y-1.5 text-[12px] md:grid-cols-12" aria-label={t('income_book.months')}>
              {Array.from({ length: 12 }, (_, k) => {
                const m = months.get(k + 1);
                return (
                  <li key={k} className="min-w-0">
                    <div className="text-fg-muted">{new Date(2000, k, 1).toLocaleString(BCP47[locale], { month: 'short' })}</div>
                    <div className={m ? 'truncate font-figures' : 'truncate font-figures text-fg-faint'}>{m ? <Money amount={m.total} /> : '—'}</div>
                  </li>
                );
              })}
            </ol>
          </StatBand>
          {open === 0 ? <StatNote tone="success">{t('income_book.reconciled')}</StatNote> : null}
        </>
      )}
    >
      <StatTile tone="success" label={t('income_book.year_total', { year: summary.year })} dot={false} value={<Money amount={summary.totals.total} tone="in" />} />
      {open > 0 ? <StatTile tone="warning" label={t('income_book.payments_without_entry', { count: open })} value={open} /> : null}
    </StatStrip>
  );
}

export function IncomeBookPage({ spId, search, onSearch }: { spId: string; search: IncomeSearch; onSearch: (patch: Partial<IncomeSearch>) => void }) {
  const t = useT();
  const year = search.year ?? Number(todayIso().slice(0, 4));
  const { data: summary } = useQuery({ queryKey: ['sp', spId, 'income-summary', year], queryFn: () => fetchIncomeSummary(spId, year) });
  const visible = useMemo(() => {
    const used = summary ? INCOME_BOOK_COLUMNS.filter((c) => Number(summary.totals[c]) > 0) : [];
    return new Set<IncomeBookColumn>(used.length ? used : ['services']);
  }, [summary]);
  // One firm setting picks the layout (business 26.3); both read the same entries and keep every action.
  const v2 = summary?.income_book_version === 'V2';
  const month = v2 ? search.month : undefined;
  const definition = useMemo(() => (v2 ? incomeListV2() : incomeList(visible)), [v2, visible]);
  const { locale } = useI18n();
  const monthOptions = [
    { value: 'all', label: t('kpr2.all_year') },
    ...Array.from({ length: 12 }, (_, k) => ({ value: String(k + 1), label: new Date(2000, k, 1).toLocaleString(BCP47[locale], { month: 'long' }) })),
  ];
  const years = (summary?.years ?? [year]).map((y) => ({ value: String(y), label: String(y) }));
  return (
    <>
      <ListView
        summary={summary ? (v2 ? <CarryStrip summary={summary} month={month} /> : <SummaryStrip summary={summary} />) : null}
        // The visible columns change with the data of the year, so the table remounts to apply the new defaults.
        key={v2 ? `v2:${year}:${month ?? ''}` : `${year}:${[...visible].join(',')}`}
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listIncome(spId, forYear(input, year, month))}
        queryScope={['sp', spId, 'income', year, month ?? 0]}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={
          <>
            <Select
              size="sm"
              className="w-24"
              value={String(year)}
              onValueChange={(v) => onSearch({ year: Number(v), item: undefined })}
              options={years}
            />
            {v2 ? (
              <Select size="sm" className="w-36" value={month ? String(month) : 'all'} onValueChange={(v) => onSearch({ month: v === 'all' ? undefined : Number(v) })} options={monthOptions} />
            ) : null}
            {v2 ? <BookPdfButton spId={spId} book="KPR" year={year} /> : null}
            <Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('income_book.new')}</Button>
          </>
        }
      />
      <EntrySheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onEdit={(id) => onSearch({ edit: id })} />
      <EntryDialog spId={spId} open={!!search.new || !!search.edit} id={search.edit} year={year} onClose={() => onSearch({ new: undefined, edit: undefined })} />
    </>
  );
}
