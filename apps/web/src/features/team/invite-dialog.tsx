import { ApiError } from '@sp/api-client';
import { zodResolver } from '@hookform/resolvers/zod';
import { MEMBER_ROLES, TeamInviteSchema, type MemberRole } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Dialog, DialogContent, Field, Input, Select, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { inviteMember } from '@/api';

type Form = z.infer<typeof TeamInviteSchema>;
const FORM_ID = 'invite-member-form';

export function InviteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { control, register, handleSubmit, setError, formState: { errors } } = useForm<Form>({
    resolver: zodResolver(TeamInviteSchema),
    defaultValues: { email: '', role: 'ACCOUNTANT' },
  });
  const invite = useMutation({
    mutationFn: (f: Form) => inviteMember(f.email, f.role),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['firm', 'team'] }); toast.success(t('team.invited')); onClose(); },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'ALREADY_MEMBER') return setError('email', { message: e.messageKey });
      toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL'));
    },
  });
  const options = MEMBER_ROLES.map((r) => ({ value: r, label: t(`role.${r}` as MessageKey) }));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('invite_form.title')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form={FORM_ID} variant="primary" disabled={invite.isPending}>{t('invite_form.submit')}</Button>
          </>
        }
      >
        <form noValidate id={FORM_ID} className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((f) => invite.mutate(f))(e)}>
          <Field label={t('invite_form.email')} error={errors.email?.message ? t(errors.email.message as MessageKey) : undefined}>
            <Input type="email" autoFocus {...register('email')} />
          </Field>
          <Field label={t('invite_form.role')}>
            <Controller control={control} name="role" render={({ field }) => <Select value={field.value} onValueChange={(v) => field.onChange(v as MemberRole)} options={options} />} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
