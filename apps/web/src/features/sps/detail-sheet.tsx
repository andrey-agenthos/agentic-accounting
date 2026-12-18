import { ApiError } from '@sp/api-client';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Code, ConfirmDialog, DateText, Money, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Briefcase, Pencil, Receipt, Trash2, User } from 'lucide-react';
import { useState } from 'react';
import { deleteSpDraft, fetchSp } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { SpUserCard } from './sp-user-card';
import { errorText } from '@/shared/error-text';

const TONE = { DRAFT: 'warning', ACTIVE: 'success', PAUSED: 'progress', CLOSED: 'muted', ENDED: 'muted' } as const;

export function SpDetailSheet({ id, onClose, onEdit }: { id: string | undefined; onClose: () => void; onEdit: (id: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const { data: sp } = useQuery({ queryKey: ['firm', 'sp', id], queryFn: () => fetchSp(id!), enabled: !!id });
  const remove = useMutation({
    mutationFn: () => deleteSpDraft(id!),
    onSuccess: () => { qc.removeQueries({ queryKey: ['firm', 'sp', id] }); void qc.invalidateQueries({ queryKey: ['firm'] }); toast.success(t('sps.deleted')); setConfirm(false); onClose(); },
    onError: (e) => { toast.error(errorText(t, e)); setConfirm(false); },
  });
  const address = sp ? [sp.address, [sp.postal_code, sp.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
  const draft = sp?.status === 'DRAFT';
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {sp ? (
          <SheetContent
            title={sp.name}
            description={sp.owner_name}
            actions={<Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => onEdit(sp.id)}><Pencil /></Button>}
            footer={draft ? (
              <>
                <Button variant="primary" className="flex-1" onClick={() => onEdit(sp.id)}>{t('sps.continue')}</Button>
                <Button variant="ghost" onClick={() => setConfirm(true)}><Trash2 />{t('sps.delete_draft')}</Button>
              </>
            ) : null}
          >
            <DetailSection>
              <div className="flex items-center gap-2">
                <StatusBadge tone={TONE[sp.status]}>{t(`sp_status.${sp.status}` as MessageKey)}</StatusBadge>
                {sp.assignees.length === 0 ? <StatusBadge tone="warning">{t('sps.unassigned')}</StatusBadge> : null}
              </div>
            </DetailSection>
            <DetailSection icon={Briefcase} title={t('sps.detail_business')}>
              <dl>
                <DetailRow label={t('sp_form.jib')}><Code>{sp.jib || '—'}</Code></DetailRow>
                <DetailRow label={t('sp_form.activity_code')}><Code>{sp.activity_code || '—'}</Code></DetailRow>
                <DetailRow label={t('sp_form.activity_type')}>{sp.activity_type ? t(`activity_type.${sp.activity_type}` as MessageKey) : '—'}</DetailRow>
                <DetailRow label={t('sp_form.registration_date')}>{sp.registration_date ? <DateText value={sp.registration_date} /> : '—'}</DetailRow>
                <DetailRow label={t('sp_form.municipality')}>{sp.municipality || '—'}</DetailRow>
                <DetailRow label={t('sp_form.address')}>{address || '—'}</DetailRow>
              </dl>
            </DetailSection>
            <DetailSection icon={User} title={t('sps.detail_owner')}>
              <dl>
                <DetailRow label={t('sp_form.jmbg')}><Code>{sp.jmbg_masked || '—'}</Code></DetailRow>
                <DetailRow label={t('sp_form.contact_email')}>{sp.contact_email || '—'}</DetailRow>
                <DetailRow label={t('sp_form.phone')}>{sp.phone || '—'}</DetailRow>
              </dl>
            </DetailSection>
            <DetailSection icon={Receipt} title={t('sps.detail_service')}>
              <dl>
                <DetailRow label={t('sp_form.monthly_fee')}>{sp.monthly_fee ? <Money amount={sp.monthly_fee} currency="BAM" /> : '—'}</DetailRow>
                <DetailRow label={t('sps.col.assignees')}>{sp.assignees.map((a) => a.name).join(', ') || '—'}</DetailRow>
              </dl>
            </DetailSection>
            <SpUserCard sp={sp} />
          </SheetContent>
        ) : null}
      </Sheet>
      {sp ? (
        <ConfirmDialog
          open={confirm}
          onOpenChange={setConfirm}
          title={t('sps.delete_title')}
          description={t('sps.delete_body', { name: sp.name })}
          confirmLabel={t('sps.delete_draft')}
          cancelLabel={t('common.cancel')}
          destructive
          pending={remove.isPending}
          onConfirm={() => remove.mutate()}
        />
      ) : null}
    </>
  );
}
