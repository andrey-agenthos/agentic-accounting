import { ApiError } from '@sp/api-client';
import { firmActionUrl, isOpenStateNotification, NOTIFICATION_CATALOGUE, type ListInput, type Me, type NotificationRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Dialog, DialogContent, ListView, Skeleton, StatusBadge, Switch, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CheckCheck, Settings } from 'lucide-react';
import { fetchPreferences, listNotifications, markNotifications, savePreferences } from '@/api';
import { fetchMe } from '@/api/auth';
import { parseTask } from '@/shared/firm-search';
import { useFirmLayer } from '../sp-panel/use-firm-layer';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { useDocumentEvents } from '../documents/live-events';
import { notificationsListDef } from './definition';
import { errorText } from '@/shared/error-text';

/** Preferences are `?edit=prefs` in the URL: the type × channel matrix of business 18.3. */
function PreferencesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  // A firm member sees open states in "Čeka vas", so the bell has no switch for them.
  const firmMember = qc.getQueryData<Me | null>(['me'])?.active?.role !== 'SP_USER';
  const { data } = useQuery({ queryKey: ['notifications', 'preferences'], queryFn: fetchPreferences, enabled: open });
  const save = useMutation({
    mutationFn: (item: { type: NotificationRow['type']; in_app?: boolean; email?: boolean }) => savePreferences([item]),
    onSuccess: (res) => { qc.setQueryData(['notifications', 'preferences'], res); toast.success(t('notifications.prefs.saved')); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent width="lg" title={t('notifications.prefs.title')} description={t('notifications.prefs.hint')}>
        {data ? (
          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="text-left text-[11.5px] uppercase tracking-wide text-fg-faint">
                <th className="py-1 font-semibold">{t('notifications.prefs.type')}</th>
                <th className="w-24 py-1 text-center font-semibold">{t('notifications.prefs.in_app')}</th>
                <th className="w-24 py-1 text-center font-semibold">{t('notifications.prefs.email')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.items.map((i) => (
                <tr key={i.type}>
                  <td className="py-2 pr-2">
                    <div>{t(`notifications.type.${i.type}.title` as MessageKey, { count: 0 })}</div>
                    <StatusBadge tone={i.severity === 'CRITICAL' ? 'danger' : i.severity === 'WARNING' ? 'warning' : 'info'}>{t(`notifications.severity.${i.severity}` as MessageKey)}</StatusBadge>
                  </td>
                  <td className="text-center">
                    {firmMember && isOpenStateNotification(i.type)
                      ? <span className="text-[12px] text-fg-faint">{t('notifications.prefs.in_attention')}</span>
                      : <Switch checked={i.in_app} disabled={i.in_app_locked || save.isPending} onCheckedChange={(v) => save.mutate({ type: i.type, in_app: v })} aria-label={t('notifications.prefs.in_app')} />}
                  </td>
                  <td className="text-center"><Switch checked={i.email} disabled={save.isPending || !NOTIFICATION_CATALOGUE[i.type].recipients.length} onCheckedChange={(v) => save.mutate({ type: i.type, email: v })} aria-label={t('notifications.prefs.email')} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Skeleton className="h-40 w-full" />}
      </DialogContent>
    </Dialog>
  );
}

/** "Obavještenja": the inbox of the signed-in user, grouped by the list's own filters, with bulk read/done/dismiss. */
export function NotificationsPage({ search, onSearch }: { search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  useDocumentEvents(undefined);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['notifications'] });
  const layer = useFirmLayer();
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe, staleTime: Infinity });
  const spUser = (me.data as Me | null | undefined)?.active?.role === 'SP_USER';
  /** A firm member stays on the firm screens: an entrepreneur's page opens as the panel (and its task) over this list (UI-09). */
  const open = (url: string) => {
    if (spUser) return void navigate({ href: url });
    const target = new URL(firmActionUrl(url), window.location.origin);
    const sp = target.searchParams.get('sp');
    if (target.pathname === '/notifications' && sp) {
      const task = parseTask(target.searchParams.get('task') ?? undefined);
      return task ? layer.openTask(sp, task.kind, task.id) : layer.openPanel(sp);
    }
    void navigate({ href: `${target.pathname}${target.search}` });
  };
  const mark = (action: 'READ' | 'DISMISS') => async (ids?: readonly string[]) => { await markNotifications(action, ids ? [...ids] : undefined); refresh(); };
  /** The stored title and body are in the default locale; the app renders them again in the viewer's from type + params. */
  const fetchPage = async (input: ListInput) => {
    const page = await listNotifications(input);
    return { ...page, items: page.items.map((n) => ({ ...n, title: t(`notifications.type.${n.type}.title` as MessageKey, n.params), body: t(`notifications.type.${n.type}.body` as MessageKey, n.params) })) };
  };
  const definition = {
    ...notificationsListDef,
    bulkActions: [
      { key: 'read', label: 'notifications.mark_read' as const, run: mark('READ') },
      { key: 'dismiss', label: 'notifications.dismiss' as const, destructive: true, run: mark('DISMISS') },
    ],
  };
  return (
    <>
      <ListView
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={fetchPage}
        queryScope={['notifications']}
        onOpenRow={(r) => {
          void mark('READ')([r.id]);
          if (r.action_url) open(r.action_url);
        }}
        actions={
          <>
            <Button variant="secondary" onClick={() => void mark('READ')()}><CheckCheck />{t('notifications.mark_all')}</Button>
            <Button variant="ghost" size="icon" aria-label={t('notifications.prefs.title')} onClick={() => onSearch({ edit: 'prefs' })}><Settings /></Button>
          </>
        }
      />
      <PreferencesDialog open={search.edit === 'prefs'} onClose={() => onSearch({ edit: undefined })} />
    </>
  );
}
