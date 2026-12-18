import { ApiError } from '@sp/api-client';
import { MEMBER_ROLES, type MemberRole, type TeamRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Checkbox, ConfirmDialog, DateText, Select, Sheet, SheetContent, Skeleton, StatusBadge, toast } from '@sp/ui';
import { KeyRound, Users } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  assignSps, changeRole, disableMember, enableMember, fetchTeamRow, listSps, removeMember, resendInvitation, revokeInvitation,
} from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { errorText } from '@/shared/error-text';

type Confirm = 'disable' | 'remove' | 'revoke' | null;
const TONE = { ACTIVE: 'success', INVITED: 'info', DISABLED: 'muted' } as const;

function Assignments({ row }: { row: TeamRow }) {
  const t = useT();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['firm', 'sps', 'all'], queryFn: () => listSps({ first: 200, sort: [{ field: 'name', direction: 'asc' }] }) });
  const assigned = new Set((data?.items ?? []).filter((s) => s.assignees.some((a) => a.user_id === row.user_id)).map((s) => s.id));
  const [draft, setDraft] = useState<Set<string>>(assigned);
  const key = [...assigned].sort().join(',');
  useEffect(() => setDraft(new Set(key ? key.split(',') : [])), [key]);
  const save = useMutation({
    mutationFn: () => assignSps(row.id, [...draft].filter((id) => !assigned.has(id)), [...assigned].filter((id) => !draft.has(id))),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['firm'] }); toast.success(t('team.assigned_saved')); },
    onError: () => toast.error(t('errors.INTERNAL')),
  });
  const dirty = draft.size !== assigned.size || [...draft].some((id) => !assigned.has(id));
  return (
    <DetailSection icon={Users} title={t('team.detail_assignments')}>
      <p className="mb-2 text-[12.5px] text-fg-muted">{t('team.assign_hint')}</p>
      {!data ? <Skeleton className="h-20 w-full" /> : data.items.length === 0 ? <p className="text-[13px] text-fg-muted">{t('team.assign_none')}</p> : (
        <ul className="max-h-64 overflow-y-auto rounded-md border border-line">
          {data.items.map((s) => (
            <li key={s.id}>
              <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[13.5px] hover:bg-hover">
                <Checkbox
                  checked={draft.has(s.id)}
                  onCheckedChange={(c) => setDraft((d) => { const n = new Set(d); if (c === true) n.add(s.id); else n.delete(s.id); return n; })}
                />
                <span className="min-w-0 flex-1 truncate">{s.name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <Button className="mt-3" variant="secondary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{t('team.assign_save')}</Button>
    </DetailSection>
  );
}

export function MemberSheet({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<Confirm>(null);
  const { data: row } = useQuery({ queryKey: ['firm', 'team', id], queryFn: () => fetchTeamRow(id!), enabled: !!id });
  const refresh = (message: MessageKey) => { void qc.invalidateQueries({ queryKey: ['firm'] }); toast.success(t(message)); setConfirm(null); };
  const fail = (e: unknown) => { toast.error(errorText(t, e)); setConfirm(null); };
  const role = useMutation({ mutationFn: (r: MemberRole) => changeRole(row!, r), onSuccess: () => refresh('team.updated'), onError: fail });
  const disable = useMutation({ mutationFn: () => disableMember(row!), onSuccess: () => refresh('team.updated'), onError: fail });
  const enable = useMutation({ mutationFn: () => enableMember(row!), onSuccess: () => refresh('team.updated'), onError: fail });
  const remove = useMutation({ mutationFn: () => removeMember(row!.id), onSuccess: () => { refresh('team.removed'); onClose(); }, onError: fail });
  const resend = useMutation({ mutationFn: () => resendInvitation(row!.id), onSuccess: () => refresh('team.resent'), onError: fail });
  const revoke = useMutation({ mutationFn: () => revokeInvitation(row!.id), onSuccess: () => { refresh('team.revoked'); onClose(); }, onError: fail });
  const pending = disable.isPending || remove.isPending || revoke.isPending;

  const name = row ? (row.name ?? row.email) : '';
  const roleOptions = MEMBER_ROLES.map((r) => ({ value: r, label: t(`role.${r}` as MessageKey) }));
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {row ? (
          <SheetContent
            title={name}
            description={row.email}
            footer={
              row.kind === 'INVITATION' ? (
                <>
                  <Button variant="secondary" onClick={() => resend.mutate()} disabled={resend.isPending}>{t('team.resend')}</Button>
                  <Button variant="ghost" onClick={() => setConfirm('revoke')}>{t('team.revoke')}</Button>
                </>
              ) : (
                <>
                  {row.status === 'DISABLED'
                    ? <Button variant="secondary" onClick={() => enable.mutate()} disabled={enable.isPending}>{t('team.enable')}</Button>
                    : <Button variant="secondary" onClick={() => setConfirm('disable')}>{t('team.disable')}</Button>}
                  <Button variant="ghost" onClick={() => setConfirm('remove')}>{t('team.remove')}</Button>
                </>
              )
            }
          >
            <DetailSection icon={KeyRound} title={t('team.detail_account')}>
              <dl>
                <DetailRow label={t('team.col.status')}><StatusBadge tone={TONE[row.status]}>{t(`member_status.${row.status}` as MessageKey)}</StatusBadge></DetailRow>
                <DetailRow label={t('team.col.role')}>
                  {row.kind === 'MEMBER' ? (
                    <Select size="sm" className="w-40" value={row.role} options={roleOptions} onValueChange={(r) => role.mutate(r as MemberRole)} />
                  ) : t(`role.${row.role}` as MessageKey)}
                </DetailRow>
                {row.expires_at ? <DetailRow label={t('team.col.expires')}><DateText value={row.expires_at} /></DetailRow> : null}
              </dl>
            </DetailSection>
            {row.kind === 'MEMBER' && row.status === 'ACTIVE' ? <Assignments row={row} /> : null}
          </SheetContent>
        ) : null}
      </Sheet>
      {row ? (
        <ConfirmDialog
          open={confirm !== null}
          onOpenChange={(o) => !o && setConfirm(null)}
          title={t(`team.${confirm ?? 'disable'}_title` as MessageKey)}
          description={t(`team.${confirm ?? 'disable'}_body` as MessageKey, { name })}
          confirmLabel={t(confirm === 'remove' ? 'team.remove' : confirm === 'revoke' ? 'team.revoke' : 'team.disable')}
          cancelLabel={t('common.cancel')}
          destructive={confirm === 'remove'}
          pending={pending}
          onConfirm={() => (confirm === 'remove' ? remove.mutate() : confirm === 'revoke' ? revoke.mutate() : disable.mutate())}
        />
      ) : null}
    </>
  );
}
