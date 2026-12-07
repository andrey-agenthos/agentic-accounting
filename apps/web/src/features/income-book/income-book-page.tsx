import { INCOME_BOOK_COLUMNS, type FilterAst, type IncomeBookColumn, type IncomeSummary, type ListInput } from '@sp/contracts';
import { BCP47 } from '@sp/messages';
import { useI18n, useT } from '@sp/messages/react';
import { Button, Money, Select, ListView } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo } from 'react';
import { fetchIncomeSummary, listIncome } from '@/api';
import { todayIso } from '@/shared/dates';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { incomeList } from './definition';
import { EntryDialog } from './entry-dialog';
import { EntrySheet } from './entry-sheet';

export type IncomeSearch = ListSearch & { year?: number | undefined };

/** The list is always one year of the book; the year is part of the URL and of the query key. */
const forYear = (input: ListInput, year: number): ListInput => {
  const filter: FilterAst = { and: [{ year: { eq: year } }, ...(input.filter?.and ?? [])] };
  return { ...input, filter };
};

function SummaryStrip({ summary }: { summary: IncomeSummary }) {
  const { t, locale } = useI18n();
  const months = new Map(summary.months.map((m) => [m.month, m]));
  return (
    <div className="flex-none border-b border-line bg-surface px-4 pb-3 md:px-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <div className="text-[12px] text-fg-muted">{t('income_book.year_total', { year: summary.year })}</div>
          <div className="text-[22px] font-semibold leading-tight tracking-tight"><Money amount={summary.totals.total} tone="in" /></div>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12.5px]">
          {summary.payments_without_entry > 0 ? (
            <span className="text-st-warning">{t('income_book.payments_without_entry', { count: summary.payments_without_entry })}</span>
          ) : (
            <span className="text-fg-muted">{t('income_book.reconciled')}</span>
          )}
        </div>
      </div>
      <ol className="mt-2.5 grid grid-cols-6 gap-x-3 gap-y-1.5 text-[12px] md:grid-cols-12" aria-label={t('income_book.months')}>
        {Array.from({ length: 12 }, (_, k) => {
          const m = months.get(k + 1);
          return (
            <li key={k} className="min-w-0">
              <div className="text-fg-faint">{new Date(2000, k, 1).toLocaleString(BCP47[locale], { month: 'short' })}</div>
              <div className={m ? 'truncate font-figures' : 'truncate font-figures text-fg-faint'}>{m ? <Money amount={m.total} /> : '—'}</div>
            </li>
          );
        })}
      </ol>
    </div>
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
  const definition = useMemo(() => incomeList(visible), [visible]);
  const years = (summary?.years ?? [year]).map((y) => ({ value: String(y), label: String(y) }));
  return (
    <>
      {summary ? <SummaryStrip summary={summary} /> : null}
      <ListView
        // The visible columns change with the data of the year, so the table remounts to apply the new defaults.
        key={`${year}:${[...visible].join(',')}`}
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listIncome(spId, forYear(input, year))}
        queryScope={['sp', spId, 'income', year]}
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
            <Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('income_book.new')}</Button>
          </>
        }
      />
      <EntrySheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onEdit={(id) => onSearch({ edit: id })} />
      <EntryDialog spId={spId} open={!!search.new || !!search.edit} id={search.edit} year={year} onClose={() => onSearch({ new: undefined, edit: undefined })} />
    </>
  );
}
