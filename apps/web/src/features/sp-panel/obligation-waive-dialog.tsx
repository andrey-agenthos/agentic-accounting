import { ApiError } from '@sp/api-client';
import type { ObligationRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Dialog, DialogContent, Field, Textarea, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { waiveObligation } from '@/api';
import { errorText } from '@/shared/error-text';

const FORM_ID = 'obligation-waive-form';
type Values = { reason: string };

/** Waives an open charge with a reason (business 8.1: the owner can waive the service fee). The reason is audited; a waiver is undone nowhere in the app. */
export function ObligationWaiveDialog({ spId, obligation, onClose }: { spId: string; obligation: ObligationRow; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { register, handleSubmit, setError, formState: { errors } } = useForm<Values>({ defaultValues: { reason: '' } });
  const save = useMutation({
    mutationFn: (v: Values) => waiveObligation(spId, obligation, v.reason.trim()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['firm'] });
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      toast.success(t('sp_panel.waived'));
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [path, key] of Object.entries(e.fieldErrors)) setError(path as keyof Values, { message: key });
        return;
      }
      toast.error(errorText(t, e));
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`${t('sp_panel.waive_title')} · ${obligation.period}`}
        description={t('sp_panel.waive_hint')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form={FORM_ID} disabled={save.isPending}>{t('sp_panel.waive')}</Button>
          </>
        }
      >
        <form noValidate id={FORM_ID} onSubmit={(e) => void handleSubmit((v) => save.mutate(v))(e)}>
          <Field label={t('sp_panel.waive_reason')} error={errors.reason?.message ? t(errors.reason.message as MessageKey) : undefined}>
            <Textarea rows={3} maxLength={300} {...register('reason', { validate: (v) => v.trim().length > 0 || 'common.required' })} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
