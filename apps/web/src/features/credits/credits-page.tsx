import { ApiError } from '@sp/api-client';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ListView, NumberText, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { buyCreditPack, fetchCredits, listCreditLedger } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { DetailRow, DetailSection } from '../shared/detail';
import { useDocumentEvents } from '../documents/live-events';
import { useCan } from '../statements/use-role';
import { creditLedgerDef } from './definition';

/** Firm settings → "Krediti" (business 9.5): balance, this month's grant, usage by member and SP, the ledger and, for the OWNER, packs. */
export function CreditsPage({ search, onSearch }: { search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  useDocumentEvents(undefined);
  const { data: c } = useQuery({ queryKey: ['firm', 'credits', 'summary'], queryFn: fetchCredits });
  const buy = useMutation({
    mutationFn: (pack: string) => buyCreditPack(pack),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['firm', 'credits'] }); toast.success(t('credits.bought')); },
    onError: (e) => toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL')),
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {c ? (
        <div className="grid gap-x-8 border-b border-line md:grid-cols-3">
          <DetailSection title={t('credits.balance')}>
            <div className="text-[28px] font-semibold leading-tight"><NumberText value={c.balance} /></div>
            {c.balance < c.low_threshold ? <p className="text-[12.5px] text-danger">{t('credits.low', { threshold: c.low_threshold })}</p> : null}
            {can('credits:manage') ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {c.packs.map((p) => <Button key={p.id} size="sm" variant="secondary" disabled={buy.isPending} onClick={() => buy.mutate(p.id)}>{t('credits.buy')}: {t('credits.pack', { credits: p.credits })}</Button>)}
              </div>
            ) : null}
          </DetailSection>
          <DetailSection title={t('credits.grant', { period: c.period })}>
            <dl>
              <DetailRow label={t('credits.grant_left')}><NumberText value={c.grant_left} /> / <NumberText value={c.grant} /></DetailRow>
              <DetailRow label={t('credits.pack_left')}><NumberText value={c.pack_left} /></DetailRow>
              <DetailRow label={t('credits.used')}><NumberText value={c.used_this_month} /></DetailRow>
            </dl>
          </DetailSection>
          <DetailSection title={t('credits.by_member')}>
            <dl>
              {c.used_by_member.map((m) => <DetailRow key={m.member} label={m.member}><NumberText value={m.credits} /></DetailRow>)}
              {c.used_by_sp.length > 0 ? <div className="mt-2 text-[11.5px] font-semibold uppercase tracking-wide text-fg-faint">{t('credits.by_sp')}</div> : null}
              {c.used_by_sp.map((s) => <DetailRow key={s.sp} label={s.sp}><NumberText value={s.credits} /></DetailRow>)}
            </dl>
          </DetailSection>
        </div>
      ) : null}
      <ListView
        definition={creditLedgerDef}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={listCreditLedger}
        queryScope={['firm', 'credits']}
        onOpenRow={() => undefined}
      />
    </div>
  );
}
