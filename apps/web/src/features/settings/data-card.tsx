import type { ExportRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DateTimeText, Figure, StatusBadge, type StatusTone, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { fetchFirmExports, fetchSpExports, firmExportLink, requestFirmExport, requestSpExport, spExportLink } from '@/api';
import { Card, useErrorToast } from './common';

const TONE: Record<ExportRow['status'], StatusTone> = { QUEUED: 'progress', RUNNING: 'progress', READY: 'success', FAILED: 'danger', EXPIRED: 'muted' };
const sizeKb = (b: number | null) => (b == null ? '' : `${Math.max(1, Math.round(b / 1024))} KB`);

/** "Download my data" (business 19.5): request an export, then fetch the link once it is ready. */
export function DataCard({ scope, canExport }: { scope: { kind: 'firm' } | { kind: 'sp'; spId: string }; canExport: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const key = scope.kind === 'firm' ? ['firm', 'exports'] : ['sp', scope.spId, 'exports'];
  const { data } = useQuery({
    queryKey: key,
    queryFn: async () => (scope.kind === 'firm' ? (await fetchFirmExports()).rows : (await fetchSpExports(scope.spId)).rows),
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING') ? 3000 : false),
  });
  const request = useMutation({
    mutationFn: () => (scope.kind === 'firm' ? requestFirmExport() : requestSpExport(scope.spId)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: key }); toast.success(t('settings.export_requested')); },
    onError,
  });
  const download = useMutation({
    mutationFn: (id: string) => (scope.kind === 'firm' ? firmExportLink(id) : spExportLink(scope.spId, id)),
    onSuccess: (link) => { window.location.assign(link.url); },
    onError,
  });
  const rows = data ?? [];
  return (
    <Card
      title={t(scope.kind === 'firm' ? 'settings.export_firm_title' : 'settings.export_sp_title')}
      hint={t('settings.export_hint')}
      actions={canExport ? <Button size="sm" variant="primary" disabled={request.isPending} onClick={() => request.mutate()}>{t('settings.export_request')}</Button> : undefined}
    >
      {rows.length === 0 ? <p className="text-[13px] text-fg-muted">{t('settings.export_empty')}</p> : null}
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2.5 text-[13.5px]">
            <div className="flex min-w-0 items-center gap-2">
              <StatusBadge tone={TONE[r.status]}>{t(`settings.export_status.${r.status}` as MessageKey)}</StatusBadge>
              <DateTimeText value={r.requested_at} />
              {r.size_bytes ? <Figure className="text-fg-faint">{sizeKb(r.size_bytes)}</Figure> : null}
            </div>
            {r.status === 'READY' ? <Button size="sm" variant="secondary" disabled={download.isPending} onClick={() => download.mutate(r.id)}><Download />{t('settings.export_download')}</Button> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
