import { ApiError } from '@sp/api-client';
import type { OverviewRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { AttachmentList, Button, MessageBody, Money, Sheet, SheetContent, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchEmailPreview, fetchOverviewRow, startEmailRun } from '@/api';
import { Link } from '@tanstack/react-router';
import { DetailRow, DetailSection } from '../shared/detail';
import { openLinesSearch } from '../firm-transactions/definition';
import { errorText } from '@/shared/error-text';

/** What the entrepreneur would receive, with a send / resend action for this one entrepreneur. */
export function PreviewSheet({ id, month, onClose, onBack, onEdit }: { id: string | undefined; month: string; onClose: () => void; onBack?: (() => void) | undefined; onEdit?: ((step: number) => void) | undefined }) {
  const t = useT();
  const qc = useQueryClient();
  const row = useQuery({ queryKey: ['firm', 'overview', month, 'row', id], queryFn: () => fetchOverviewRow(id!, month), enabled: !!id });
  const preview = useQuery({ queryKey: ['firm', 'email-run', month, 'preview', id], queryFn: () => fetchEmailPreview(id!, month), enabled: !!id, retry: false });
  const send = useMutation({
    mutationFn: (r: OverviewRow) => startEmailRun(month, [r.id], r.readiness === 'ALREADY_SENT'),
    onSuccess: (out) => {
      void qc.invalidateQueries({ queryKey: ['firm'] });
      toast.success(t('email_run.queued_toast', { count: out.queued }));
      onClose();
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const r = row.data;
  const p = preview.data;
  const canSend = r && (r.readiness === 'READY' || r.readiness === 'ALREADY_SENT');
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      {r ? (
        <SheetContent
          onBack={onBack} backLabel={onBack ? t('common.back') : undefined}
          title={r.name}
          description={t('email_run.preview')}
          footer={
            canSend ? (
              <Button className="flex-1" disabled={send.isPending} onClick={() => send.mutate(r)}>
                {r.readiness === 'ALREADY_SENT' ? t('email_run.resend') : t('email_run.send_one')}
              </Button>
            ) : (
              <>
                <p className="flex-1 text-[13px] text-fg-muted">{t('email_run.not_ready_hint', { reason: t(`readiness.${r.readiness}`) })}</p>
                {onEdit && (r.readiness === 'NO_EMAIL' || r.readiness === 'MISSING_DATA') ? (
                  <Button variant="secondary" className="flex-none" onClick={() => onEdit(r.readiness === 'NO_EMAIL' ? 2 : 1)}>{t('email_run.fix_data')}</Button>
                ) : null}
                {r.readiness === 'OPEN_QUESTIONS' ? (
                  <Button asChild variant="secondary" className="flex-none">
                    <Link to="/all-statements" search={openLinesSearch(r.id)}>{t('email_run.resolve_open')}</Link>
                  </Button>
                ) : null}
              </>
            )
          }
        >
          {p ? (
            <>
              <DetailSection>
                <dl>
                  <DetailRow label={t('email_run.preview_to')}>{p.to.join(', ')}</DetailRow>
                  <DetailRow label={t('email_run.preview_subject')}>{p.subject}</DetailRow>
                  <DetailRow label={t('email_run.preview_total')}><Money amount={p.total} /></DetailRow>
                </dl>
              </DetailSection>
              <DetailSection>
                <MessageBody blocks={p.blocks} />
              </DetailSection>
              {p.attachments.length > 0 || p.attachments_missing.length > 0 ? (
                <DetailSection title={t('email_run.preview_attachments')}>
                  {p.attachments_missing.length > 0 ? (
                    <p className="mb-2.5 text-[13px] text-st-warning">{t('email_run.attachments_missing', { fields: p.attachments_missing.map((f) => t(`forms.field.${f}` as MessageKey)).join(', ') })}</p>
                  ) : null}
                  <AttachmentList items={p.attachments.map((a) => ({ name: a.filename, size: a.size, contentType: a.content_type, onOpen: () => openFile(a.data_base64, a.content_type) }))} />
                </DetailSection>
              ) : null}
            </>
          ) : null}
        </SheetContent>
      ) : null}
    </Sheet>
  );
}

/** Opens an attached file in a new tab (the browser shows a PDF inline). */
function openFile(base64: string, contentType: string): void {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
