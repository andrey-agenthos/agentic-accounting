import { ApiError } from '@sp/api-client';
import { InvoiceFormSchema, type InvoiceForm } from '@sp/contracts';
import { addMoney, mulMoney, parseMoneyInput } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Combobox, DatePicker, Dialog, DialogContent, Field, Input, Money, Select, Skeleton, Textarea, toast } from '@sp/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { fetchCustomerOptions, fetchInvoice, saveInvoice } from '@/api';
import { addDaysIso, todayIso } from '@/shared/dates';
import { detailToForm, emptyInvoiceForm, formToInput } from './form';

const CURRENCIES = [{ value: 'BAM', label: 'KM' }, { value: 'EUR', label: 'EUR' }, { value: 'USD', label: 'USD' }];
const dot = (v: string) => (v || '0').replace(',', '.');
const safeQty = (v: string) => (/^\d+(\.\d+)?$/.test(dot(v)) ? dot(v) : '0');
const safePrice = (v: string) => parseMoneyInput(v) ?? '0.00';

function InvoiceFormBody({ spId, id, version, initial, onClose }: { spId: string; id: string | undefined; version: number | undefined; initial: InvoiceForm; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { data: customers = [] } = useQuery({ queryKey: ['sp', spId, 'customer-options'], queryFn: () => fetchCustomerOptions(spId) });
  const { control, register, handleSubmit, setError, setValue, formState: { errors } } = useForm<InvoiceForm>({ resolver: zodResolver(InvoiceFormSchema), defaultValues: initial });
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const lines = useWatch({ control, name: 'lines' });
  const currency = useWatch({ control, name: 'currency' }) ?? 'BAM';
  const total = addMoney('0.00', ...lines.map((l) => mulMoney(safePrice(l.unit_price), safeQty(l.qty))));
  const err = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);

  /** Choosing a customer prefills currency and due date from their defaults (business 17.2.1). */
  const pick = (customerId: string, onChange: (v: string) => void) => {
    onChange(customerId);
    const c = customers.find((x) => x.id === customerId);
    if (!c || id) return;
    setValue('currency', c.default_currency ?? 'BAM');
    if (c.payment_terms_days !== null) setValue('due_at', addDaysIso(todayIso(), c.payment_terms_days));
  };

  const save = useMutation({
    mutationFn: ({ form, issue }: { form: InvoiceForm; issue: boolean }) => saveInvoice(spId, formToInput(form, issue), { ...(id ? { id } : {}), ...(version ? { version } : {}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      toast.success(t(id ? 'invoices.updated' : 'invoices.created'));
      onClose();
    },
    onError: (e) => {
      if (!(e instanceof ApiError)) return toast.error(t('errors.INTERNAL'));
      if (e.fieldErrors) {
        for (const [path, key] of Object.entries(e.fieldErrors)) setError(path as keyof InvoiceForm, { message: key });
        return;
      }
      toast.error(t(e.messageKey as MessageKey));
    },
  });
  const submit = (issue: boolean) => handleSubmit((form) => save.mutate({ form, issue }));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="lg"
        title={t(id ? 'invoice_form.title_edit' : 'invoice_form.title')}
        description={t('invoice_form.subtitle')}
        footer={
          <>
            <div className="mr-auto text-[13px] text-fg-muted max-sm:hidden">
              {t('invoice_form.total')}: <span className="text-[15px] font-semibold text-fg"><Money amount={total} currency={currency} /></span>
            </div>
            {id ? (
              <Button disabled={save.isPending} onClick={() => void submit(false)()}>{t('invoice_form.save')}</Button>
            ) : (
              <>
                <Button variant="secondary" disabled={save.isPending} onClick={() => void submit(false)()}>{t('invoice_form.save_draft')}</Button>
                <Button disabled={save.isPending} onClick={() => void submit(true)()}>{t('invoice_form.issue')}</Button>
              </>
            )}
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => e.preventDefault()}>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <Field label={t('invoice_form.customer')} error={err(errors.customer_id?.message)}>
              <Controller
                control={control}
                name="customer_id"
                render={({ field }) => (
                  <Combobox
                    options={customers.map((c) => ({ value: c.id, label: c.name, hint: c.city ?? '' }))}
                    value={field.value || undefined}
                    onChange={(v) => pick(v, field.onChange)}
                    placeholder={t('invoice_form.customer_ph')}
                    searchPlaceholder={t('filter.search_values')}
                    emptyText={t('filter.no_values')}
                  />
                )}
              />
            </Field>
            <Field label={t('invoice_form.currency')}>
              <Controller control={control} name="currency" render={({ field }) => <Select value={field.value ?? 'BAM'} onValueChange={field.onChange} options={CURRENCIES} />} />
            </Field>
          </div>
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
            {t('invoice_form.total')}: <span className="text-[15px] font-semibold text-fg"><Money amount={total} currency={currency} /></span>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `id` set = edit; `id` undefined while open = create. The edit form starts from the server's current row (and version). */
export function InvoiceDialog({ spId, open, id, onClose }: { spId: string; open: boolean; id?: string | undefined; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ['sp', spId, 'invoice', id], queryFn: () => fetchInvoice(spId, id!), enabled: open && !!id });
  if (!open) return null;
  if (id && !data) {
    return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent title="…" footer={null}><Skeleton className="h-40 w-full" /></DialogContent></Dialog>;
  }
  const today = todayIso();
  return <InvoiceFormBody key={data?.version ?? 'new'} spId={spId} id={id} version={data?.version} initial={data ? detailToForm(data) : emptyInvoiceForm(today, addDaysIso(today, 15))} onClose={onClose} />;
}
