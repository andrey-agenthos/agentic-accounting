import { ApiError } from '@sp/api-client';
import type { FilterAst, ListInput, TaxSummary } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import { Button, ListView, Money, Select, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import { fetchTax, fetchTaxSummary, listTaxes, syncTaxes } from '@/api';
import { formatDate } from '@sp/domain';
import { pct } from './format';
import { todayIso } from '@/shared/dates';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { useCan } from '../statements/use-role';
import { taxList } from './definition';
import { PayDialog } from './pay-dialog';
import { TaxSheet } from './tax-sheet';
import { errorText } from '@/shared/error-text';

export type TaxesSearch = ListSearch & { year?: number | undefined };

const inYear = (input: ListInput, year: number): ListInput => {
  const filter: FilterAst = { and: [{ period_year: { eq: year } }, ...(input.filter?.and ?? [])] };
  return { ...input, filter };
};

function Summary({ summary }: { summary: TaxSummary }) {
  const { t } = useI18n();
  const b = summary.bracket;
  return (
    <div className="flex-none bg-surface px-4 pb-3 md:px-6">
      <div className="grid gap-3 md:grid-cols-4">
        <div>
          <div className="text-[12px] text-fg-muted">{t('taxes.card_owed')}</div>
          <div className={Number(summary.owed_now) > 0 ? 'text-[22px] font-semibold leading-tight tracking-tight text-st-danger' : 'text-[22px] font-semibold leading-tight tracking-tight'}><Money amount={summary.owed_now} /></div>
        </div>
        <div>
          <div className="text-[12px] text-fg-muted">{t('taxes.card_next')}</div>
          {summary.next_deadline ? (
            <>
              <div className="text-[22px] font-semibold leading-tight tracking-tight"><Money amount={summary.next_deadline.amount} /></div>
              <div className="text-[12.5px] text-fg-muted">{formatDate(summary.next_deadline.due_date)} · {t(`taxes.kind.${summary.next_deadline.kind}` as MessageKey)}</div>
            </>
          ) : (
            <div className="mt-1 text-[13px] text-fg-faint">{t('taxes.card_next_none')}</div>
          )}
        </div>
        <div>
          <div className="text-[12px] text-fg-muted">{t('taxes.card_paid')}</div>
          <div className="text-[22px] font-semibold leading-tight tracking-tight"><Money amount={summary.paid_this_year} /></div>
        </div>
        <div>
          <div className="text-[12px] text-fg-muted">{t('taxes.card_total')}</div>
          <div className="text-[22px] font-semibold leading-tight tracking-tight"><Money amount={summary.total_this_year} /></div>
        </div>
      </div>
      {b ? (
        <p className="mt-2 text-[12.5px] text-fg-muted">
          {t('taxes.bracket_text', { ytd: b.ytd.replace('.', ','), from: b.from, to: b.to })}{' '}
          {b.rate ? t('taxes.bracket_rate', { rate: pct(b.rate) }) : b.fixed ? t('taxes.bracket_fixed', { fixed: b.fixed.replace('.', ',') }) : ''}
        </p>
      ) : null}
      {summary.over_limit ? <p className="mt-1 text-[12.5px] text-st-danger">{t('taxes.over_limit')}</p> : null}
      {summary.missing.length > 0 ? <p className="mt-1 text-[12.5px] text-st-warning">{t('taxes.missing_data', { fields: summary.missing.map((f) => t(`sp_form.${f}` as MessageKey)).join(', ') })}</p> : null}
    </div>
  );
}

export function TaxesPage({ spId, search, onSearch }: { spId: string; search: TaxesSearch; onSearch: (patch: Partial<TaxesSearch>) => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const can = useCan();
  const year = search.year ?? Number(todayIso().slice(0, 4));
  const { data: summary } = useQuery({ queryKey: ['sp', spId, 'tax-summary', year], queryFn: () => fetchTaxSummary(spId, year) });
  const { data: editing } = useQuery({ queryKey: ['sp', spId, 'tax', search.edit], queryFn: () => fetchTax(spId, search.edit!), enabled: !!search.edit });
  const sync = useMutation({
    mutationFn: () => syncTaxes(spId, year),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast(t('taxes.synced')); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const definition = useMemo(() => taxList(t), [t, locale]);
  const years = useMemo(() => {
    const set = new Set([...(summary?.years ?? []), year]);
    return [...set].sort((a, b) => b - a).map((y) => ({ value: String(y), label: String(y) }));
  }, [summary?.years, year]);
  const empty = summary?.count === 0;
  return (
    <>
      <ListView
        summary={summary ? <Summary summary={summary} /> : null}
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listTaxes(spId, inYear(input, year))}
        queryScope={['sp', spId, 'taxes', year]}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={
          <>
            <Select className="w-24" value={String(year)} onValueChange={(v) => onSearch({ year: Number(v) })} options={years} />
            {can('taxes:write') ? (
              <Button variant={empty ? 'primary' : 'secondary'} disabled={sync.isPending} onClick={() => sync.mutate()}>
                <RefreshCw />{empty ? t('taxes.create_year', { year }) : t('taxes.sync')}
              </Button>
            ) : null}
          </>
        }
      />
      <TaxSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onPay={(id) => onSearch({ edit: id })} />
      {editing ? <PayDialog spId={spId} tax={editing} onClose={() => onSearch({ edit: undefined })} /> : null}
    </>
  );
}
