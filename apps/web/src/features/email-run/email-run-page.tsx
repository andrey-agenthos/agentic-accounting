import { ApiError } from '@sp/api-client';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { AttachmentList, Button, ConfirmDialog, MessageBody, Money, ListView, Skeleton, toast } from '@sp/ui';
import { formatMoney } from '@sp/domain';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Send } from 'lucide-react';
import { useState } from 'react';
import { fetchEmailPreview, fetchEmailRunStatus, listReadiness, retryFailedEmails, startEmailRun } from '@/api';
import { previousMonth } from '@/shared/dates';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { MonthSelect, useMonthLabel } from '@/shared/month-select';
import { emailRunList } from './definition';
import { PreviewSheet } from './preview-sheet';
import { errorText } from '@/shared/error-text';
import { maskPreview } from './mask-preview';

export type EmailRunSearch = ListSearch & { month?: string | undefined };

export function EmailRunPage({ search, onSearch }: { search: EmailRunSearch; onSearch: (patch: Partial<EmailRunSearch>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const monthLabel = useMonthLabel();
  const month = search.month ?? previousMonth();
  const [confirm, setConfirm] = useState(false);

  const status = useQuery({
    queryKey: ['firm', 'email-run', month, 'status'],
    queryFn: () => fetchEmailRunStatus(month),
    refetchInterval: (q) => (q.state.data && q.state.data.queued > 0 ? 2500 : false),
  });
  const ready = useQuery({
    queryKey: ['firm', 'email-run', month, 'ready'],
    queryFn: () => listReadiness(month, { first: 1, include_total: true, filter: { and: [{ readiness: { eq: 'READY' } }] }, aggregates: { total_due: 'sum' } }),
  });
  const readyCount = ready.data?.total ?? 0;
  // Money aggregates come per currency; obligations are in KM.
  const totalDue = ready.data?.aggregates?.['total_due'];
  const readyAmount = (typeof totalDue === 'string' ? totalDue : totalDue?.['BAM']) ?? '0.00';
  // One ready SP's email, masked, as the sample of what everyone receives.
  const sampleId = ready.data?.items[0]?.id;
  const sample = useQuery({
    queryKey: ['firm', 'email-run', month, 'preview', sampleId],
    queryFn: () => fetchEmailPreview(sampleId!, month),
    enabled: confirm && !!sampleId,
    select: maskPreview,
    retry: false,
  });
  const s = status.data;

  const onDone = (queued: number) => {
    void qc.invalidateQueries({ queryKey: ['firm'] });
    toast.success(t('email_run.queued_toast', { count: queued }));
    setConfirm(false);
  };
  const onError = (e: unknown) => toast.error(errorText(t, e));
  const sendAll = useMutation({ mutationFn: () => startEmailRun(month), onSuccess: (o) => onDone(o.queued), onError });
  const retry = useMutation({ mutationFn: () => retryFailedEmails(month), onSuccess: (o) => onDone(o.queued), onError });
  const total = s ? s.queued + s.sent + s.failed : 0;

  return (
    <>
      {s && total > 0 ? (
        <div className="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2.5 text-[13px] md:px-6" role="status">
          <span>
            {t('email_run.progress', { sent: s.sent, total })}
            {s.failed > 0 ? <span className="ml-3 text-st-danger">{t('email_run.progress_failed', { failed: s.failed })}</span> : null}
            <span className="ml-3 text-fg-muted">{monthLabel(month)} · <Money amount={s.total_amount} /></span>
          </span>
          {s.failed > 0 ? <Button size="sm" variant="secondary" disabled={retry.isPending} onClick={() => retry.mutate()}>{t('email_run.retry_failed')}</Button> : null}
        </div>
      ) : null}
      <ListView
        key={month}
        definition={emailRunList}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listReadiness(month, input)}
        queryScope={['firm', 'email-run', month, 'list']}
        onOpenRow={(r) => onSearch({ item: r.id })}
        breadcrumb={<Link to="/overview" search={{ month }}>{t('overview.title')}</Link>}
        actions={
          <>
            <MonthSelect value={month} onChange={(m) => onSearch({ month: m, item: undefined })} />
            <Button variant="primary" disabled={readyCount === 0} onClick={() => setConfirm(true)}><Send />{t('email_run.send_all', { count: readyCount })}</Button>
          </>
        }
      />
      <PreviewSheet id={search.item} month={month} onClose={() => onSearch({ item: undefined })} />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('email_run.send_confirm_title')}
        description={t('email_run.send_confirm_body', { count: readyCount, amount: formatMoney(readyAmount) })}
        width="lg"
        confirmLabel={t('email_run.send_confirm_action')}
        cancelLabel={t('common.cancel')}
        pending={sendAll.isPending}
        onConfirm={() => sendAll.mutate()}
      >
        <section className="mt-4 overflow-hidden rounded-lg border border-line" aria-label={t('email_run.sample_title')}>
          <header className="border-b border-line bg-subtle px-4 py-2.5">
            <div className="text-[11.5px] font-semibold uppercase tracking-wide text-fg-faint">{t('email_run.sample_title')}</div>
            {sample.data ? <div className="mt-0.5 text-[13px] font-medium text-fg">{sample.data.subject}</div> : null}
          </header>
          <div className="max-h-[50vh] overflow-y-auto px-4 py-3">
            {sample.data ? (
              <>
                <MessageBody blocks={sample.data.blocks} />
                {sample.data.attachments.length > 0 ? <AttachmentList className="mt-4" items={sample.data.attachments} /> : null}
              </>
            ) : sample.isError ? null : <Skeleton className="h-40 w-full" />}
          </div>
        </section>
      </ConfirmDialog>
    </>
  );
}
