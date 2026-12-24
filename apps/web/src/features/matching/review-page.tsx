import { ApiError } from '@sp/api-client';
import type { TransactionRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, ListView, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { acceptAllReview, askSp, decideTransaction, fetchReviewSummary, fetchTransaction, listMyQuestions, listReview, runMatching } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { useLiveEvents } from '../statements/live-events';
import { withColumnAfter } from '../statements/definition';
import { canPickCategory, useLineCategoryColumn } from '../statements/line-category';
import { useCan } from '../statements/use-role';
import { reviewQueue } from './definition';
import { ReviewSheet } from './review-sheet';
import { errorText } from '@/shared/error-text';

/** "Za potvrdu": the accountant's queue; an SP user sees only the questions forwarded to them (business 12.5.1). */
export function ReviewPage({ spId, search, onSearch }: { spId: string; search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  useLiveEvents(spId);
  const accountant = can('review:read');
  const decider = can('review:decide');
  const refresh = () => qc.invalidateQueries({ queryKey: ['sp', spId] });
  const fail = (e: unknown) => toast.error(errorText(t, e));
  const summary = useQuery({ queryKey: ['sp', spId, 'review-summary'], queryFn: () => fetchReviewSummary(spId) });
  const [confirmAll, setConfirmAll] = useState(false);
  const visible = useRef<string[]>([]);

  const acceptable = summary.data?.acceptable ?? 0;
  const acceptAll = useMutation({
    mutationFn: () => acceptAllReview(spId, visible.current),
    onSuccess: (r) => { toast.success(t('review.accepted_n', { done: r.done, skipped: r.skipped })); setConfirmAll(false); void refresh(); },
    onError: fail,
  });
  const ask = async (ids: readonly string[], on: boolean) => { const r = await askSp(spId, ids, on); toast.success(t('review.ask_sp_done', { done: r.done })); await refresh(); };
  const decideMany = async (ids: readonly string[], action: 'ACCEPT' | 'IGNORE') => {
    await Promise.all(ids.map(async (id) => decideTransaction(spId, id, { action, remember: true, expected_version: (await fetchTransaction(spId, id)).version })));
    await refresh();
  };
  const rematch = async () => { await runMatching(spId); await refresh(); toast.success(t('review.rematched')); };

  const category = useLineCategoryColumn(spId, (id) => onSearch({ item: id }));
  const definition = {
    ...reviewQueue,
    ...(decider ? {
      columns: withColumnAfter(reviewQueue.columns, 'review_type', category),
      card: { ...reviewQueue.card, action: (r: TransactionRow) => (canPickCategory(r) ? category.render?.(r) ?? null : null) },
    } : {}),
    title: accountant ? reviewQueue.title : ('review.mine_title' as const),
    emptyTitle: accountant ? reviewQueue.emptyTitle : ('review.mine_empty_title' as const),
    emptyBody: accountant ? reviewQueue.emptyBody : ('review.mine_empty_body' as const),
    bulkActions: decider
      ? [
          { key: 'confirm', label: 'bulk.confirm' as const, run: (ids: readonly string[]) => decideMany(ids, 'ACCEPT') },
          { key: 'ask', label: 'review.ask_sp' as const, run: (ids: readonly string[]) => ask(ids, true) },
          { key: 'ignore', label: 'bulk.ignore' as const, run: (ids: readonly string[]) => decideMany(ids, 'IGNORE') },
        ]
      : [],
  };
  const state = toListState(search);

  // Keyboard: J/K move through the visible items, Enter opens (accepting happens in the sheet), U is handled there.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const ids = visible.current;
      const i = search.item ? ids.indexOf(search.item) : -1;
      if (e.key === 'j' && ids.length) onSearch({ item: ids[Math.min(i + 1, ids.length - 1)] });
      if (e.key === 'k' && ids.length && i > 0) onSearch({ item: ids[i - 1] });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [search.item, onSearch]);

  const next = () => {
    const ids = visible.current;
    const i = search.item ? ids.indexOf(search.item) : -1;
    onSearch({ item: i >= 0 && i < ids.length - 1 ? ids[i + 1] : undefined });
  };

  return (
    <>
      <ListView
        definition={definition}
        state={state}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={async (input) => {
          const page = await (accountant ? listReview : listMyQuestions)(spId, input);
          visible.current = page.items.map((r) => r.id);
          return page;
        }}
        queryScope={['sp', spId]}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={
          decider ? (
            <>
              <Button variant="secondary" onClick={() => void rematch()}><RefreshCw />{t('review.rematch')}</Button>
              <Button variant="primary" disabled={acceptable === 0} onClick={() => setConfirmAll(true)}><CheckCheck />{t('review.accept_all', { count: acceptable })}</Button>
            </>
          ) : null
        }
      />
      <ReviewSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onNext={next} />
      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title={t('review.accept_all_title')}
        description={t('review.accept_all_body', { count: acceptable })}
        confirmLabel={t('review.accept_all_confirm')}
        cancelLabel={t('common.cancel')}
        pending={acceptAll.isPending}
        onConfirm={() => acceptAll.mutate()}
      />
    </>
  );
}
