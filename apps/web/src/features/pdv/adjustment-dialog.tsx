import type { VatMonth } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, Dialog, DialogContent, Field, Input, Textarea, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { setVatAdjustment } from '@/api';
import { errorText } from '@/shared/error-text';

/** The accountant's correction of a PDV month (business 26.5.5): a signed amount with a reason; 0 removes it. */
export function AdjustmentDialog({ spId, month, onClose }: { spId: string; month: VatMonth | undefined; onClose: () => void }) {
  if (!month) return null;
  return <Body key={month.period} spId={spId} month={month} onClose={onClose} />;
}

function Body({ spId, month, onClose }: { spId: string; month: VatMonth; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { register, handleSubmit, setError, formState: { errors } } = useForm<{ amount: string; reason: string }>({
    defaultValues: { amount: month.adjustment === '0.00' ? '' : month.adjustment.replace('.', ','), reason: month.adjustment_reason ?? '' },
  });
  const save = useMutation({
    mutationFn: (v: { amount: string; reason: string }) => setVatAdjustment(spId, { period: month.period, amount: v.amount.trim() || '0', reason: v.reason }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); void qc.invalidateQueries({ queryKey: ['firm'] }); toast.success(t('pdv.adjustment_saved')); onClose(); },
    onError: (e) => setError('amount', { message: errorText(t, e) }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('pdv.adjustment_title', { period: month.period })}
        description={t('pdv.adjustment_hint')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form="vat-adjustment-form" disabled={save.isPending}>{t('common.save')}</Button>
          </>
        }
      >
        <form noValidate id="vat-adjustment-form" className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((v) => save.mutate(v))(e)}>
          <Field label={t('pdv.col.adjustment')} error={errors.amount?.message}>
            <Input autoFocus inputMode="decimal" className="text-right font-figures" {...register('amount')} />
          </Field>
          <Field label={t('pdv.adjustment_reason')}><Textarea rows={3} {...register('reason')} /></Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
