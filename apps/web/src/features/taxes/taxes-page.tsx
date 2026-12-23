import { ApiError } from '@sp/api-client';
import type { FilterAst, ListInput, TaxKind, TaxSummary } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import { Button, ListView, Money, Select, StatNote, StatStrip, StatTile, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import { fetchTax, fetchTaxSummary, listTaxes, syncTaxes } from '@/api';
import { formatDate } from '@sp/domain';
import { pct } from './format';
import { todayIso } from '@/shared/dates';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { useCan } from '../statements/use-role';
import { taxList } from './definition';
import { AdvancesDialog, monthLabel } from './advances-dialog';
import { PayDialog } from './pay-dialog';
import { TaxSheet } from './tax-sheet';
import { errorText } from '@/shared/error-text';

export type TaxesSearch = ListSearch & { year?: number | undefined; /** The akontacija dialog of a bigger SP (business 26.4). */ advances?: boolean | undefined };

const scoped = (input: ListInput, year: number, kind: TaxKind): ListInput => {
  const filter: FilterAst = { and: [{ period_year: { eq: year } }, { kind: { eq: kind } }, ...(input.filter?.and ?? [])] };
  return { ...input, filter };
};

/** Which data of the entrepreneur the calculation waits for (business 05 step 1). */
function MissingNote({ fields }: { fields: string[] }) {
  const { t } = useI18n();
  return fields.length > 0 ? <StatNote tone="warning">{t('taxes.missing_data', { fields: fields.map((f) => t(`sp_form.${f}` as MessageKey)).join(', ') })}</StatNote> : null;
}

/** Income tax of a bigger SP (business 26.4): the akontacija in force and the year's estimate. */
function StandardSummary({ s, missing, onAdvances }: { s: NonNullable<TaxSummary['standard']>; missing: string[]; onAdvances: () => void }) {
  const { t, locale } = useI18n();
  return (
    <StatStrip
      footer={(
        <>
          <StatNote>
            {t('tax_advance.estimate_text', {
              rate: pct(s.rate), income: s.income.replace('.', ','), expenses: s.recognized_expenses.replace('.', ','), paid: s.advances_total.replace('.', ','),
            })}
          </StatNote>
          <MissingNote fields={missing} />
        </>
      )}
    >
      <StatTile
        tone={s.advance ? 'info' : 'warning'}
        label={t('tax_advance.card')}
        value={s.advance ? <Money amount={s.advance} /> : '—'}
        hint={s.advance && s.advance_from ? t('tax_advance.from', { month: monthLabel(s.advance_from, locale) }) : t('tax_advance.none')}
        hintTone="info"
        onClick={onAdvances}
      />
      <StatTile dot={false} label={t('tax_advance.card_total')} value={<Money amount={s.advances_total} />} />
      <StatTile tone="muted" label={t('tax_advance.card_estimate')} value={<Money amount={s.estimate} />} hint={t('tax_advance.estimate_label')} />
    </StatStrip>
  );
}

function Summary({ summary, kind }: { summary: TaxSummary; kind: TaxKind }) {
  const { t } = useI18n();
  // The bracket card is about income tax only.
  const b = kind === 'INCOME_TAX' ? summary.bracket : null;
  const owed = Number(summary.owed_now) > 0;
  const next = summary.next_deadline;
  // Nothing could be calculated: a zero here would read as "nothing to pay".
  const unknown = summary.missing.length > 0 && summary.count === 0;
  const money = (v: string) => (unknown ? '—' : <Money amount={v} />);
  return (
    <StatStrip
      footer={(
        <>
          {b ? (
            <StatNote>
              {t('taxes.bracket_text', { ytd: b.ytd.replace('.', ','), from: b.from, to: b.to })}{' '}
              {b.rate ? t('taxes.bracket_rate', { rate: pct(b.rate) }) : b.fixed ? t('taxes.bracket_fixed', { fixed: b.fixed.replace('.', ',') }) : ''}
            </StatNote>
          ) : null}
          {summary.over_limit ? <StatNote tone="danger">{t('taxes.over_limit')}</StatNote> : null}
          <MissingNote fields={summary.missing} />
        </>
      )}
    >
      <StatTile tone={owed ? 'danger' : 'neutral'} label={t('taxes.card_owed')} value={money(summary.owed_now)} />
      {next ? (
        <StatTile tone="info" label={t('taxes.card_next')} value={<Money amount={next.amount} />} hint={formatDate(next.due_date)} />
      ) : (
        <StatTile tone="muted" label={t('taxes.card_next')} value="—" {...(unknown ? {} : { hint: t('taxes.card_next_none') })} />
      )}
      <StatTile tone="success" label={t('taxes.card_paid')} value={money(summary.paid_this_year)} />
      <StatTile dot={false} label={t('taxes.card_total')} value={money(summary.total_this_year)} />
    </StatStrip>
  );
}

/** Contributions or income tax of one year; the two are separate menu rows (business 15). */
export function TaxesPage({ spId, kind, search, onSearch }: { spId: string; kind: TaxKind; search: TaxesSearch; onSearch: (patch: Partial<TaxesSearch>) => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const can = useCan();
  const year = search.year ?? Number(todayIso().slice(0, 4));
  const { data: summary } = useQuery({ queryKey: ['sp', spId, 'tax-summary', year, kind], queryFn: () => fetchTaxSummary(spId, year, kind) });
  const { data: editing } = useQuery({ queryKey: ['sp', spId, 'tax', search.edit], queryFn: () => fetchTax(spId, search.edit!), enabled: !!search.edit });
  const sync = useMutation({
    mutationFn: () => syncTaxes(spId, year),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast(t('taxes.synced')); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const definition = useMemo(() => taxList(t, kind), [t, locale, kind]);
  const years = useMemo(() => {
    const set = new Set([...(summary?.years ?? []), year]);
    return [...set].sort((a, b) => b - a).map((y) => ({ value: String(y), label: String(y) }));
  }, [summary?.years, year]);
  const empty = summary?.count === 0;
  return (
    <>
      <ListView
        summary={summary ? (
          kind === 'INCOME_TAX' && summary.standard
            ? <StandardSummary s={summary.standard} missing={summary.missing} onAdvances={() => onSearch({ advances: true })} />
            : <Summary summary={summary} kind={kind} />
        ) : null}
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listTaxes(spId, scoped(input, year, kind))}
        queryScope={['sp', spId, 'taxes', kind, year]}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={
          <>
            <Select className="w-24" value={String(year)} onValueChange={(v) => onSearch({ year: Number(v) })} options={years} />
            {kind === 'INCOME_TAX' && summary?.standard ? (
              <Button variant="secondary" onClick={() => onSearch({ advances: true })}><CalendarClock />{t('tax_advance.title')}</Button>
            ) : null}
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
      <AdvancesDialog spId={spId} open={!!search.advances} onClose={() => onSearch({ advances: undefined })} />
    </>
  );
}
