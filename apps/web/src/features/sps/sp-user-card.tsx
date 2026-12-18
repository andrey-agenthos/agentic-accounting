import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError } from '@sp/api-client';
import { SpUserInviteSchema, type SpRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, Field, Input, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { disableSpUser, enableSpUser, inviteSpUser, resendSpUser, revokeSpUser } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { errorText } from '@/shared/error-text';

type Form = z.infer<typeof SpUserInviteSchema>;
const TONE = { NOT_INVITED: 'muted', INVITED: 'info', ACTIVE: 'success', DISABLED: 'danger' } as const;

/** Invite, resend, revoke, disable and re-enable the SP's own login (business 5.2a). Hidden from the SP themselves by the API. */
export function SpUserCard({ sp, className }: { sp: SpRow; className?: string }) {
  const t = useT();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const { register, handleSubmit, formState: { errors } } = useForm<Form>({ resolver: zodResolver(SpUserInviteSchema), defaultValues: { email: sp.contact_email ?? '' } });
  const done = (message: MessageKey) => { void qc.invalidateQueries({ queryKey: ['firm'] }); toast.success(t(message)); setConfirm(false); };
  const fail = (e: unknown) => { toast.error(errorText(t, e)); setConfirm(false); };
  const invite = useMutation({ mutationFn: (f: Form) => inviteSpUser(sp.id, f.email), onSuccess: () => done('sp_user.sent'), onError: fail });
  const resend = useMutation({ mutationFn: () => resendSpUser(sp.id), onSuccess: () => done('sp_user.sent'), onError: fail });
  const revoke = useMutation({ mutationFn: () => revokeSpUser(sp.id), onSuccess: () => done('sp_user.updated'), onError: fail });
  const disable = useMutation({ mutationFn: () => disableSpUser(sp.id), onSuccess: () => done('sp_user.updated'), onError: fail });
  const enable = useMutation({ mutationFn: () => enableSpUser(sp.id), onSuccess: () => done('sp_user.updated'), onError: fail });
  const { state, email, expires_at } = sp.user;
  return (
    <DetailSection icon={KeyRound} title={t('sp_user.title')} {...(className ? { className } : {})}>
      <dl>
        <DetailRow label={t('sps.col.user')}><StatusBadge tone={TONE[state]}>{t(`sp_user_state.${state}` as MessageKey)}</StatusBadge></DetailRow>
        {email ? <DetailRow label={t('sp_user.email')}>{email}</DetailRow> : null}
        {expires_at ? <DetailRow label={t('sp_user.expires')}><DateText value={expires_at} /></DetailRow> : null}
      </dl>
      {state === 'NOT_INVITED' ? (
        <form noValidate className="mt-3 flex flex-col gap-3" onSubmit={(e) => void handleSubmit((f) => invite.mutate(f))(e)}>
          <p className="text-[12.5px] text-fg-muted">{t('sp_user.not_invited')}</p>
          <Field label={t('sp_user.email')} error={errors.email?.message ? t(errors.email.message as MessageKey) : undefined}><Input type="email" {...register('email')} /></Field>
          <Button type="submit" variant="secondary" disabled={invite.isPending}>{t('sp_user.send')}</Button>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {state === 'INVITED' ? (
            <>
              <Button variant="secondary" onClick={() => resend.mutate()} disabled={resend.isPending}>{t('sp_user.resend')}</Button>
              <Button variant="ghost" onClick={() => revoke.mutate()} disabled={revoke.isPending}>{t('sp_user.revoke')}</Button>
            </>
          ) : null}
          {state === 'ACTIVE' ? <Button variant="ghost" onClick={() => setConfirm(true)}>{t('sp_user.disable')}</Button> : null}
          {state === 'DISABLED' ? <Button variant="secondary" onClick={() => enable.mutate()} disabled={enable.isPending}>{t('sp_user.enable')}</Button> : null}
        </div>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('sp_user.disable_title')}
        description={t('sp_user.disable_body', { email: email ?? '' })}
        confirmLabel={t('sp_user.disable')}
        cancelLabel={t('common.cancel')}
        destructive
        pending={disable.isPending}
        onConfirm={() => disable.mutate()}
      />
    </DetailSection>
  );
}
