import type { FeeCollectionSummary, FilterChip } from '@sp/contracts';
import { formatDate, formatMoney } from '@sp/domain';
import { BCP47 } from '@sp/messages';
import { useI18n, useT } from '@sp/messages/react';
import { ListView, Money, NumberText, StatBand, StatBreakdown, StatNote, StatStrip, StatTile, toast } from '@sp/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck } from 'lucide-react';
import { fetchFeeCollectionSummary, listFeeCollection, markFeesPaid } from '@/api';
import { currentMonth, todayIso } from '@/shared/dates';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { MonthSelect, useMonthLabel } from '@/shared/month-select';
import { encodeChips, FEE_AGE_BUCKETS } from '@sp/contracts';
import { FEES_KEY, FEE_AGE_TONE, ageChip, feeCollectionList } from './definition';
import { LedgerSheet } from './ledger-sheet';
import { RecordPaymentDialog } from './record-payment-dialog';

export type FeesSearch = ListSearch & { month?: string | undefined };

const percent = (part: string, whole: string) => (Number(whole) > 0 ? Math.round((Number(part) / Number(whole)) * 100) : 0);

function Figures({ s, onChips }: { s: FeeCollectionSummary; onChips: (chips: FilterChip[]) => void }) {
  const t = useT();
  const { locale } = useI18n();
  const label = useMonthLabel();
  const month = label(s.month);
  const service = label(s.service_month);
  const short = (m: string) => {
    const [y = 0, mm = 1] = m.split('-').map(Number);
    return new Date(Date.UTC(y, mm - 1, 1)).toLocaleString(BCP47[locale], { month: 'short', timeZone: 'UTC' });
  };
  const owedTone = Number(s.remaining) > 0 && s.due_date && s.due_date < todayIso() ? 'danger' : 'warning';
  return (
    <StatStrip
      footer={(
        <>
          <StatBreakdown
            inline
            label={t('fees.aging')}
            segments={FEE_AGE_BUCKETS.map((b) => ({
              key: b, label: t(`fees.age.${b}`), value: Number(s.aging[b]), display: formatMoney(s.aging[b]), tone: FEE_AGE_TONE[b],
              onClick: () => onChips([ageChip(b)]),
            }))}
          />
          {s.projected ? <StatNote>{t('fees.projected_note', { service })}</StatNote> : null}
          {s.not_confirmed_sps > 0 ? <StatNote tone="warning">{t('fees.not_confirmed_note', { count: s.not_confirmed_sps })}</StatNote> : null}
          <StatNote>{t('fees.cash_in', { month, amount: formatMoney(s.cash_in), count: s.cash_in_count })}</StatNote>
          <StatBand>
            <ol className="grid grid-cols-6 gap-x-3 gap-y-1.5 text-[12px] md:grid-cols-12" aria-label={t('fees.trend')}>
              {s.trend.map((m) => (
                <li key={m.month} className="min-w-0" title={`${label(m.month)}: ${formatMoney(m.collected)} ${t('fees.trend_of', { amount: formatMoney(m.expected) })}`}>
                  <div className={m.month === s.month ? 'font-semibold text-fg' : 'text-fg-muted'}>{short(m.month)}</div>
                  <div className={Number(m.expected) > 0 ? 'truncate font-figures' : 'truncate font-figures text-fg-faint'}>
                    {Number(m.expected) > 0 ? <NumberText value={Math.round(Number(m.collected))} /> : '—'}
                  </div>
                </li>
              ))}
            </ol>
          </StatBand>
        </>
      )}
    >
      <StatTile
        dot={false}
        label={t(s.projected ? 'fees.expected_projected' : 'fees.expected', { month })}
        value={<Money amount={s.expected} />}
        hint={t('fees.expected_hint', { count: s.expected_sps, service })}
      />
      <StatTile tone="success" label={t('fees.collected')} value={<Money amount={s.collected} />} hint={t('fees.collected_hint', { percent: percent(s.collected, s.expected) })} />
      <StatTile tone={owedTone} label={t('fees.remaining')} value={<Money amount={s.remaining} />} hint={s.due_date ? t('fees.remaining_hint', { date: formatDate(s.due_date) }) : undefined} />
      <StatTile tone="danger" label={t('fees.arrears')} value={<Money amount={s.arrears} />} hint={t('fees.arrears_hint', { count: s.arrears_sps })} />
    </StatStrip>
  );
}

export function FeesPage({ search, onSearch }: { search: FeesSearch; onSearch: (patch: Partial<FeesSearch>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const month = search.month ?? currentMonth();
  const summary = useQuery({ queryKey: [...FEES_KEY, month, 'summary'], queryFn: () => fetchFeeCollectionSummary(month) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: FEES_KEY });
    // Paying a fee also changes the overview and the entrepreneur's obligations.
    void qc.invalidateQueries({ queryKey: ['firm', 'overview'] });
    void qc.invalidateQueries({ queryKey: ['sp'] });
  };
  const definition = {
    ...feeCollectionList,
    bulkActions: [{
      key: 'mark-paid', label: 'fees.bulk_mark_paid' as const, icon: CheckCheck,
      confirm: { title: 'fees.bulk_mark_paid_title' as const, body: 'fees.bulk_mark_paid_body' as const },
      run: async (ids: readonly string[]) => {
        const out = await markFeesPaid(month, ids, todayIso());
        refresh();
        toast.success(t('fees.bulk_done', { paid: out.paid }));
      },
    }],
  };
  return (
    <>
      <ListView
        key={month}
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listFeeCollection(month, input)}
        queryScope={[...FEES_KEY, month, 'list']}
        onOpenRow={(r) => onSearch({ item: r.id })}
        summary={summary.data ? <Figures s={summary.data} onChips={(chips) => onSearch({ filter: encodeChips(chips), tab: undefined })} /> : null}
        actions={<MonthSelect value={month} tone="highlight" onChange={(m) => onSearch({ month: m, item: undefined, new: undefined })} />}
      />
      <LedgerSheet spId={search.item} onClose={() => onSearch({ item: undefined, new: undefined })} onRecord={() => onSearch({ new: true })} onChanged={refresh} />
      {search.item && search.new ? <RecordPaymentDialog spId={search.item} onClose={() => onSearch({ new: undefined })} onDone={refresh} /> : null}
    </>
  );
}
