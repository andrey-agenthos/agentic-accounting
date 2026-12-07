import { ApiError } from '@sp/api-client';
import type { TaxDetail } from '@sp/contracts';
import { parseMoneyInput } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DatePicker, Dialog, DialogContent, Field, Input, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { markTaxPaid } from '@/api';
import { todayIso } from '@/shared/dates';

const FORM_ID = 'tax-pay-form';
type Values = { paid_on: string; amount: string };

/** "Mark as paid" (business 15.3): the date and the amount, which defaults to what is still owed. */
export function PayDialog({ spId, tax, onClose }: { spId: string; tax: TaxDetail; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { control, register, handleSubmit, setError, formState: { errors } } = useForm<Values>({ defaultValues: { paid_on: todayIso(), amount: tax.remaining.replace('.', ',') } });
  const save = useMutation({
    mutationFn: (v: Values) => {
      const amount = parseMoneyInput(v.amount);
      if (!amount) throw new ApiError(400, 'VALIDATION_FAILED', 'invoice_form.err_price', undefined, { amount: 'invoice_form.err_price' }, undefined);
      return markTaxPaid(spId, tax, v.paid_on, amount);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast.success(t('taxes.paid_recorded')); onClose(); },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [path, key] of Object.entries(e.fieldErrors)) setError(path as keyof Values, { message: key });
        return;
      }
      toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL'));
    },
  });
  const err = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('taxes.pay_title')}
        description={t('taxes.pay_hint')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form={FORM_ID} disabled={save.isPending}>{t('taxes.pay_confirm')}</Button>
          </>
        }
      >
        <form noValidate id={FORM_ID} className="grid grid-cols-2 gap-3" onSubmit={(e) => void handleSubmit((v) => save.mutate(v))(e)}>
          <Field label={t('taxes.pay_date')} error={err(errors.paid_on?.message)}>
            <Controller control={control} name="paid_on" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('filter.from')} />} />
          </Field>
          <Field label={t('taxes.pay_amount')} error={err(errors.amount?.message)}>
            <Input inputMode="decimal" className="text-right font-figures" {...register('amount', { required: 'invoice_form.err_price' })} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
