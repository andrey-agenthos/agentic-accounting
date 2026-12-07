import type { FilterAst, ListInput } from '@sp/contracts';
import { useI18n } from '@sp/messages/react';
import { ListView, Select } from '@sp/ui';
import { useMemo } from 'react';
import { listForms } from '@/api';
import { todayIso } from '@/shared/dates';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { TaxSheet } from '../taxes/tax-sheet';
import { formList } from './definition';

export type FormsSearch = ListSearch & { year?: number | undefined };

const inYear = (input: ListInput, year: number): ListInput => {
  const filter: FilterAst = { and: [{ period_year: { eq: year } }, ...(input.filter?.and ?? [])] };
  return { ...input, filter };
};

/** Forms 1002 and 1007, one row per obligation; the drawer is the obligation's, which holds the download buttons. */
export function FormsPage({ spId, search, onSearch }: { spId: string; search: FormsSearch; onSearch: (patch: Partial<FormsSearch>) => void }) {
  const { t, locale } = useI18n();
  const year = search.year ?? Number(todayIso().slice(0, 4));
  const definition = useMemo(() => formList(t), [t, locale]);
  const thisYear = Number(todayIso().slice(0, 4));
  const years = [thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => ({ value: String(y), label: String(y) }));
  return (
    <>
      <ListView
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listForms(spId, inYear(input, year))}
        queryScope={['sp', spId, 'forms', year]}
        onOpenRow={(r) => onSearch({ item: r.obligation_id })}
        actions={<Select className="w-24" value={String(year)} onValueChange={(v) => onSearch({ year: Number(v) })} options={years} />}
      />
      <TaxSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onPay={() => undefined} />
    </>
  );
}
