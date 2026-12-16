import type { Connection } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, DateTimeText, Skeleton, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchConnections, revokeConnection } from '@/api';
import { Card, useErrorToast } from './common';

/** Apps the user connected through OAuth (an AI assistant over MCP), each bound to one firm or SP; revoking ends it at once. */
export function ConnectedAppsCard() {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const { data, isPending } = useQuery({ queryKey: ['connections'], queryFn: fetchConnections });
  const [revoking, setRevoking] = useState<Connection | null>(null);
  const revoke = useMutation({
    mutationFn: (id: string) => revokeConnection(id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['connections'] }); toast.success(t('account.apps_revoked')); setRevoking(null); },
    onError: (e) => { setRevoking(null); onError(e); },
  });
  const rows = data ?? [];
  return (
    <Card title={t('account.apps_title')} hint={t('account.apps_hint')}>
      {isPending ? <Skeleton className="h-12 w-full" /> : null}
      {!isPending && rows.length === 0 ? <p className="text-[13px] text-fg-muted">{t('account.apps_empty')}</p> : null}
      {rows.length > 0 ? (
        <ul className="divide-y divide-line">
          {rows.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-medium">{c.client_name}</div>
                <div className="truncate text-[12.5px] text-fg-muted">
                  {[c.firm_name, c.sp_name].filter(Boolean).join(' · ')}
                  {' · '}{t('account.apps_connected')} <DateText value={c.created_at} />
                  {' · '}{c.last_used_at ? <>{t('account.apps_last_used')} <DateTimeText value={c.last_used_at} /></> : t('account.apps_never_used')}
                </div>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setRevoking(c)}>{t('account.apps_revoke')}</Button>
            </li>
          ))}
        </ul>
      ) : null}
      <ConfirmDialog
        open={!!revoking} onOpenChange={(o) => { if (!o) setRevoking(null); }} destructive pending={revoke.isPending}
        title={t('account.apps_revoke_title')} description={t('account.apps_revoke_body', { client: revoking?.client_name ?? '' })}
        confirmLabel={t('account.apps_revoke')} cancelLabel={t('common.cancel')} onConfirm={() => { if (revoking) revoke.mutate(revoking.id); }}
      />
    </Card>
  );
}
