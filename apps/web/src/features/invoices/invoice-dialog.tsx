import { InvoiceFormSchema, type InvoiceForm } from '@sp/contracts';
import { addMoney, mulMoney } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Combobox, DatePicker, Dialog, DialogContent, Field, Input, Money, Textarea, toast } from '@sp/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { createInvoice, useCustomerOptions } from '@/api';
import { TODAY, addDays } from '@/mock/rng';

const dot = (v: string) => (v || '0').replace(',', '.');
const safe = (v: string) => (/^\d+(\.\d+)?$/.test(dot(v)) ? dot(v) : '0');

function InvoiceFormBody({ spId, onClose }: { spId: string; onClose: () => void }) {
  const customerOptions = useCustomerOptions(spId);
  const t = useT();
  const qc = useQueryClient();
  const { control, register, handleSubmit, formState: { errors } } = useForm<InvoiceForm>({
    resolver: zodResolver(InvoiceFormSchema),
    defaultValues: { customer_id: '', issued_at: TODAY, due_at: addDays(TODAY, 15), note: '', lines: [{ description: '', qty: '1', unit_price: '' }] },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const lines = useWatch({ control, name: 'lines' });
  const total = addMoney('0.00', ...lines.map((l) => mulMoney(safe(l.unit_price), safe(l.qty))));
  const err = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);

  const create = useMutation({
    mutationFn: ({ form, issue }: { form: InvoiceForm; issue: boolean }) => createInvoice(spId, form, issue),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      toast.success(t('invoices.created'));
      onClose();
    },
  });
  const submit = (issue: boolean) => handleSubmit((form) => create.mutate({ form, issue }));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="lg"
        title={t('invoice_form.title')}
        description={t('invoice_form.subtitle')}
        footer={
          <>
            <div className="mr-auto text-[13px] text-fg-muted max-sm:hidden">
              {t('invoice_form.total')}: <span className="text-[15px] font-semibold text-fg"><Money amount={total} /></span>
            </div>
            <Button variant="secondary" disabled={create.isPending} onClick={() => void submit(false)()}>{t('invoice_form.save_draft')}</Button>
            <Button disabled={create.isPending} onClick={() => void submit(true)()}>{t('invoice_form.issue')}</Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => e.preventDefault()}>
          <Field label={t('invoice_form.customer')} error={err(errors.customer_id?.message)}>
            <Controller
              control={control}
              name="customer_id"
              render={({ field }) => (
                <Combobox
                  options={customerOptions}
                  value={field.value || undefined}
                  onChange={field.onChange}
                  placeholder={t('invoice_form.customer_ph')}
                  searchPlaceholder={t('filter.search_values')}
                  emptyText={t('filter.no_values')}
                />
              )}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('invoice_form.issued')}>
              <Controller control={control} name="issued_at" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('filter.from')} />} />
            </Field>
            <Field label={t('invoice_form.due')} error={err(errors.due_at?.message)}>
              <Controller control={control} name="due_at" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('filter.to')} />} />
            </Field>
          </div>

          <div className="flex flex-col gap-2">
            <div className="text-[12px] font-medium text-fg-muted">{t('invoice_form.lines')}</div>
            {fields.map((f, i) => (
              <div key={f.id} className="rounded-md border border-line bg-subtle p-3">
                <div className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_80px_110px_auto]">
                  <Field label={t('invoice_form.description')} error={err(errors.lines?.[i]?.description?.message)} className="col-span-2 sm:col-span-1">
                    <Input {...register(`lines.${i}.description`)} />
                  </Field>
                  <Field label={t('invoice_form.qty')} error={err(errors.lines?.[i]?.qty?.message)}>
                    <Input inputMode="decimal" className="text-right font-figures" {...register(`lines.${i}.qty`)} />
                  </Field>
                  <Field label={t('invoice_form.unit_price')} error={err(errors.lines?.[i]?.unit_price?.message)}>
                    <Input inputMode="decimal" className="text-right font-figures" placeholder="0,00" {...register(`lines.${i}.unit_price`)} />
                  </Field>
                  <div className="flex items-end max-sm:col-span-2 max-sm:justify-end">
                    <Button variant="ghost" size="icon" aria-label={t('common.remove')} disabled={fields.length === 1} onClick={() => remove(i)}><Trash2 /></Button>
                  </div>
                </div>
              </div>
            ))}
            {errors.lines?.message ? <p className="text-[12px] text-danger">{err(errors.lines.message)}</p> : null}
            <Button variant="soft" size="sm" className="self-start" onClick={() => append({ description: '', qty: '1', unit_price: '' })}><Plus />{t('invoice_form.add_line')}</Button>
          </div>

          <Field label={t('invoice_form.note')}>
            <Textarea rows={2} {...register('note')} />
          </Field>
          <div className="text-[13px] text-fg-muted sm:hidden">
            {t('invoice_form.total')}: <span className="text-[15px] font-semibold text-fg"><Money amount={total} /></span>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function InvoiceDialog({ spId, open, onClose }: { spId: string; open: boolean; onClose: () => void }) {
  return open ? <InvoiceFormBody spId={spId} onClose={onClose} /> : null;
}
