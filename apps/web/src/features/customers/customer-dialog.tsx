import { ApiError } from '@sp/api-client';
import { CustomerInputSchema, effectiveCustomerType, type CustomerForm, type CustomerType } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Dialog, DialogContent, Field, Input, RadioGroup, RadioItem, Select, Skeleton, toast } from '@sp/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { fetchCustomer, saveCustomer } from '@/api';
import { CountryCombobox } from '@/shared/country-combobox';
import { errorText } from '@/shared/error-text';
import { revealFirstError } from '@/shared/reveal-error';
import { emptyCustomerForm, pairTypeAndCountry, rowToForm } from './form';

const FORM_ID = 'customer-form';
const CURRENCIES = [{ value: 'BAM', label: 'KM' }, { value: 'EUR', label: 'EUR' }, { value: 'USD', label: 'USD' }];
const TYPES = ['DOMESTIC_COMPANY', 'DOMESTIC_PERSON', 'FOREIGN'] as const;

function Body({ spId, id, version, initial, onClose, onSaved }: { spId: string; id: string | undefined; version: number | undefined; initial: CustomerForm; onClose: () => void; onSaved: ((customerId: string) => void) | undefined }) {
  const t = useT();
  const qc = useQueryClient();
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const { control, register, handleSubmit, setError, setValue, formState: { errors, isSubmitted } } = useForm<CustomerForm>({
    resolver: zodResolver(CustomerInputSchema),
    defaultValues: initial,
  });
  const country = useWatch({ control, name: 'country' });
  const type = useWatch({ control, name: 'type' });
  const effective = effectiveCustomerType(country ?? 'BA', type ?? 'DOMESTIC_COMPANY');
  const change = (to: Parameters<typeof pairTypeAndCountry>[1]) => {
    const next = pairTypeAndCountry({ type: effective, country: country ?? '' }, to);
    setValue('type', next.type, { shouldDirty: true });
    setValue('country', next.country, { shouldDirty: true, shouldValidate: isSubmitted });
    if ((next.type === 'FOREIGN') === (effective === 'FOREIGN')) return;
    // Domestic <-> foreign: the currency follows, and the server picks the document language and format again.
    setValue('default_currency', next.type === 'FOREIGN' ? 'EUR' : 'BAM');
    setValue('document_language', undefined);
    setValue('number_format', undefined);
  };

  const save = useMutation({
    mutationFn: ({ form, allowDuplicate }: { form: CustomerForm; allowDuplicate: boolean }) => saveCustomer(spId, form, { ...(id ? { id } : {}), ...(version ? { version } : {}), allowDuplicate }),
    onSuccess: (saved) => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast.success(t('customers.saved')); onSaved?.(saved.id); onClose(); },
    onError: (e) => {
      if (!(e instanceof ApiError)) return toast.error(t('errors.INTERNAL'));
      if (e.code === 'CUSTOMER_DUPLICATE') return setDuplicate(String(e.params?.['name'] ?? ''));
      if (e.fieldErrors) {
        for (const [path, key] of Object.entries(e.fieldErrors)) setError(path as keyof CustomerForm, { message: key });
        revealFirstError(FORM_ID);
        return;
      }
      toast.error(errorText(t, e));
    },
  });
  const submit = (allowDuplicate: boolean) => handleSubmit((form) => save.mutate({ form, allowDuplicate }));
  const err = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t(id ? 'customer_form.title_edit' : 'customer_form.title_new')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            {duplicate !== null ? (
              <Button variant="primary" form={FORM_ID} type="button" disabled={save.isPending} onClick={() => void submit(true)()}>{t('customer_form.duplicate_confirm')}</Button>
            ) : (
              <Button type="submit" form={FORM_ID} disabled={save.isPending}>{t('common.save')}</Button>
            )}
          </>
        }
      >
        <form noValidate id={FORM_ID} className="flex flex-col gap-4" onSubmit={(e) => void submit(false)(e)}>
          {duplicate !== null ? (
            <div role="alert" className="rounded-md border border-st-warning/40 bg-st-warning-bg px-3 py-2.5 text-[13px]">
              <div className="font-medium">{t('customer_form.duplicate_title')}</div>
              <div className="text-fg-muted">{t('customer_form.duplicate_body', { name: duplicate })}</div>
            </div>
          ) : null}
          <Field label={t('customer_form.kind')}>
            <RadioGroup value={effective} onValueChange={(k) => change({ type: k as CustomerType })} className="flex flex-wrap gap-x-5 gap-y-2">
              {TYPES.map((k) => (
                <label key={k} className="flex items-center gap-2 text-[14px]"><RadioItem value={k} />{t(`customer_type.${k}`)}</label>
              ))}
            </RadioGroup>
          </Field>
          <Field label={t('customer_form.name')} error={err(errors.name?.message)}><Input autoFocus {...register('name')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('customer_form.tax_id')} error={err(errors.tax_id?.message)}><Input inputMode="numeric" className="font-figures" {...register('tax_id')} /></Field>
            <Field label={t('customer_form.pdv')} error={err(errors.pdv_number?.message)}><Input inputMode="numeric" className="font-figures" {...register('pdv_number')} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('customer_form.country')} error={err(errors.country?.message)}>
              <Controller control={control} name="country" render={({ field }) => <CountryCombobox value={field.value} onChange={(c) => change({ country: c })} />} />
            </Field>
            <Field label={t('customer_form.city')} error={err(errors.city?.message)}><Input {...register('city')} /></Field>
          </div>
          <div className="grid grid-cols-[1fr_8rem] gap-3">
            <Field label={t('customer_form.address')} error={err(errors.address?.message)}><Input {...register('address')} /></Field>
            <Field label={t('customer_form.postal_code')}><Input {...register('postal_code')} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('customer_form.email')} error={err(errors.email?.message)}><Input type="email" {...register('email')} /></Field>
            <Field label={t('customer_form.phone')}><Input type="tel" {...register('phone')} /></Field>
          </div>
          <Field label={t('customer_form.currency')}>
            <Controller control={control} name="default_currency" render={({ field }) => (
              <Select value={field.value ?? 'BAM'} onValueChange={field.onChange} options={CURRENCIES} />
            )} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `id` set = edit; `id` undefined while open = create. The edit form starts from the server's current row (and version). */
export function CustomerDialog({ spId, open, id, onClose, onSaved }: { spId: string; open: boolean; id?: string | undefined; onClose: () => void; /** The saved customer's id: a dialog opened from the invoice form picks it (Q-WP-03). */ onSaved?: ((customerId: string) => void) | undefined }) {
  const { data } = useQuery({ queryKey: ['sp', spId, 'customer', id], queryFn: () => fetchCustomer(spId, id!), enabled: open && !!id });
  if (!open) return null;
  if (id && !data) {
    return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent title="…" footer={null}><Skeleton className="h-40 w-full" /></DialogContent></Dialog>;
  }
  return <Body key={data?.version ?? 'new'} spId={spId} id={id} version={data?.version} initial={data ? rowToForm(data) : emptyCustomerForm()} onClose={onClose} onSaved={onSaved} />;
}
