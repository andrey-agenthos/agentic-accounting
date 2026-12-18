import { ApiError } from '@sp/api-client';
import type { OverviewIssue, OverviewRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { AttachmentList, Button, MessageBody, Money, Sheet, SheetContent, toast } from '@sp/ui';
import { Paperclip, TriangleAlert } from 'lucide-react';
import { useTaskText } from '../attention/task-text';
import { useCan } from '../statements/use-role';
import type { TaskKind } from '@/shared/firm-search';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchEmailPreview, fetchOverviewRow, startEmailRun } from '@/api';
import { Link } from '@tanstack/react-router';
import { DetailRow, DetailSection } from '../shared/detail';
import { openLinesSearch } from '../firm-transactions/definition';
import { errorText } from '@/shared/error-text';

/** What the entrepreneur would receive, with a send / resend action for this one entrepreneur. */
/** What a blocking task (step Priprema) is fixed with, and who may do it (business 6.2.1, 28). Same fixes as the entrepreneur panel; the label is the task's own button. */
const BLOCKER_FIX: Partial<Record<OverviewIssue['code'], { task: TaskKind; permission: Parameters<ReturnType<typeof useCan>>[0] }>> = {
  missing_statement: { task: 'statement.upload', permission: 'statements:write' },
  open_lines: { task: 'lines', permission: 'review:read' },
  missing_data: { task: 'sp.edit', permission: 'sps:write' },
};

export function PreviewSheet({ id, month, onClose, onBack, onEdit, onTask }: {
  id: string | undefined; month: string; onClose: () => void; onBack?: (() => void) | undefined; onEdit?: ((step: number) => void) | undefined;
  /** Starts a task for this entrepreneur in place (statement upload, the open lines). */
  onTask?: ((kind: TaskKind) => void) | undefined;
}) {
  const t = useT();
  const text = useTaskText();
  const can = useCan();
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
  const blockers = (r?.issues ?? []).filter((i) => i.step === 'prepare');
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
                {r.readiness === 'OPEN_QUESTIONS' && !onTask ? (
                  <Button asChild variant="secondary" className="flex-none">
                    <Link to="/all-statements" search={openLinesSearch(r.id)}>{t('email_run.resolve_open')}</Link>
                  </Button>
                ) : null}
              </>
            )
          }
        >
          {blockers.length > 0 ? (
            <DetailSection icon={TriangleAlert} title={t('email_run.blockers')}>
              {blockers.map((i) => {
                const fix = BLOCKER_FIX[i.code];
                const missing = Array.isArray(i.params['missing']) ? i.params['missing'] : [];
                // The data dialog opens on the contact step when contact is all that is missing.
                const step = missing.length === 1 && missing[0] === 'contact' ? 3 : 1;
                const allowed = fix && can(fix.permission);
                return (
                  <div key={i.code} className="flex items-center justify-between gap-3 border-b border-line py-1.5 text-[13.5px] last:border-b-0">
                    <span className="min-w-0">{text.title(i, month)}</span>
                    {fix && allowed ? (
                      <Button
                        size="sm" variant="secondary" className="flex-none"
                        onClick={() => (fix.task === 'sp.edit' ? onEdit?.(step) : onTask?.(fix.task))}
                        disabled={fix.task === 'sp.edit' ? !onEdit : !onTask}
                      >{text.action(i.code)}</Button>
                    ) : null}
                  </div>
                );
              })}
            </DetailSection>
          ) : null}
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
                <DetailSection icon={Paperclip} title={t('email_run.preview_attachments')}>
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
