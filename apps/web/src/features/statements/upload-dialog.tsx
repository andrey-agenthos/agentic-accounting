import { ApiError } from '@sp/api-client';
import type { UploadRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Dialog, DialogContent, FileDrop, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp } from 'lucide-react';
import { fetchUploads, uploadStatementFiles } from '@/api';

const ACTIVE = ['QUEUED', 'PROCESSING', 'PENDING_UPLOAD'];
const TONES = { QUEUED: 'info', PROCESSING: 'info', PENDING_UPLOAD: 'neutral', COMPLETED: 'success', FAILED: 'danger', DUPLICATE: 'warning' } as const;

function UploadStatus({ row }: { row: UploadRow }) {
  const t = useT();
  const label = row.status === 'QUEUED' && row.queue_position !== null && row.queue_position > 0
    ? t('statements.upload_queued_ahead', { count: row.queue_position })
    : t(`statements.upload_status.${row.status}` as MessageKey);
  return (
    <div className="flex flex-col items-end gap-0.5 text-right">
      <StatusBadge tone={TONES[row.status]}>{label}</StatusBadge>
      {row.status === 'FAILED' && row.failure_reason ? <span className="text-[12px] text-fg-muted">{t(`statements.failure.${row.failure_reason}` as MessageKey)}</span> : null}
      {row.status === 'COMPLETED' ? <span className="text-[12px] text-fg-muted">{t('statements.upload_statements', { count: row.statement_count })}</span> : null}
    </div>
  );
}

/** Upload statement files and follow their processing (business 11.1 to 11.3). Open state is `?new` in the URL. */
export function UploadDialog({ spId, open, onClose }: { spId: string; open: boolean; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const uploads = useQuery({
    queryKey: ['sp', spId, 'uploads'],
    queryFn: () => fetchUploads(spId),
    enabled: open,
    refetchInterval: (q) => (q.state.data?.some((u) => ACTIVE.includes(u.status)) ? 5000 : false),
  });
  const send = useMutation({
    mutationFn: (files: File[]) => uploadStatementFiles(spId, files),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); },
    onError: (e) => toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL')),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent width="lg" title={t('statements.upload_title')} description={t('statements.upload_hint')}>
        <div className="space-y-4">
          <FileDrop accept="application/pdf,.pdf" disabled={send.isPending} onFiles={(f) => send.mutate(f)}>
            <FileUp className="size-6 text-fg-muted" />
            <span className="text-[14px] font-medium">{t(send.isPending ? 'statements.uploading' : 'statements.upload_drop')}</span>
            <span className="text-[12.5px] text-fg-muted">{t('statements.upload_limits')}</span>
          </FileDrop>
          {(uploads.data ?? []).length > 0 ? (
            <ul className="divide-y divide-line rounded-md border border-line">
              {uploads.data!.slice(0, 12).map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="min-w-0 truncate text-[13.5px]">{u.file_name}</span>
                  <UploadStatus row={u} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
