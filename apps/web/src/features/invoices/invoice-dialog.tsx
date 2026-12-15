import { ApiError } from '@sp/api-client';
import { InvoiceFormSchema, type InvoiceDetail, type InvoiceForm } from '@sp/contracts';
import { addMoney, mulMoney, parseMoneyInput } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Combobox, DatePicker, Dialog, DialogContent, Field, Input, Money, Select, Skeleton, Textarea, toast } from '@sp/ui';
import { INVOICE_TEMPLATES } from '@sp/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Eye, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { fetchCustomerOptions, fetchInvoice, fetchInvoiceVatOptions, fetchNextInvoiceNumber, fetchSpBankAccounts, openPdf, previewInvoicePdf, saveInvoice } from '@/api';
import { addDaysIso, todayIso } from '@/shared/dates';
import { CustomerDialog } from '../customers/customer-dialog';
import { detailToForm, emptyInvoiceForm, formToInput } from './form';
import { errorText } from '@/shared/error-text';

/** Radix Select has no empty item value; this stands for "follow the settings / default" and maps to `''` in the form. */
const AUTO = 'auto';
const CURRENCIES = [{ value: 'BAM', label: 'KM' }, { value: 'EUR', label: 'EUR' }, { value: 'USD', label: 'USD' }];
const dot = (v: string) => (v || '0').replace(',', '.');
const safeQty = (v: string) => (/^\d+(\.\d+)?$/.test(dot(v)) ? dot(v) : '0');
const safePrice = (v: string) => parseMoneyInput(v) ?? '0.00';

function InvoiceFormBody({ spId, id, version, initial, onClose, onSaved }: { spId: string; id: string | undefined; version: number | undefined; initial: InvoiceForm; onClose: () => void; onSaved: ((inv: InvoiceDetail) => void | Promise<void>) | undefined }) {
  const t = useT();
  const qc = useQueryClient();
  const { data: customers = [] } = useQuery({ queryKey: ['sp', spId, 'customer-options'], queryFn: () => fetchCustomerOptions(spId) });
  const { control, register, handleSubmit, getValues, setError, setValue, formState: { errors } } = useForm<InvoiceForm>({ resolver: zodResolver(InvoiceFormSchema), defaultValues: initial });
  const { fields, append, remove, move } = useFieldArray({ control, name: 'lines' });
  const lines = useWatch({ control, name: 'lines' });
  const currency = useWatch({ control, name: 'currency' }) ?? 'BAM';
  const type = useWatch({ control, name: 'type' }) ?? 'INVOICE';
  const issuedAt = useWatch({ control, name: 'issued_at' });
  const dueAt = useWatch({ control, name: 'due_at' });
  const customerId = useWatch({ control, name: 'customer_id' });
  const customer = customers.find((c) => c.id === customerId);
  /** The one dialog over a dialog (Q-WP-03): a new customer made without leaving the invoice. */
  const [newCustomer, setNewCustomer] = useState(false);
  const { data: banks } = useQuery({ queryKey: ['sp', spId, 'bank-accounts'], queryFn: () => fetchSpBankAccounts(spId) });
  const accounts = (banks?.rows ?? []).filter((b) => b.is_active);
  /** An SP in PDV on the issue date picks per line: the standard rate or 0 % with an exemption reason (business 26.5.2). */
  const { data: vat } = useQuery({ queryKey: ['sp', spId, 'invoice-vat', issuedAt], queryFn: () => fetchInvoiceVatOptions(spId, issuedAt), enabled: !!issuedAt });
  const inPdv = !!vat?.rate;
  // Gross for an SP in PDV: each line's PDV at its own rate, rounded per line like the API (business 26.5.2).
  const total = addMoney('0.00', ...lines.map((l) => {
    const net = mulMoney(safePrice(l.unit_price), safeQty(l.qty));
    return inPdv && l.vat !== '0' ? addMoney(net, mulMoney(net, Number(vat!.rate) / 100)) : net;
  }));

  /** A new document starts with the next free number; typing over it wins and is never replaced silently. */
  const touched = useRef(!!initial.number);
  useEffect(() => {
    if (id || touched.current || !issuedAt) return;
    let live = true;
    void fetchNextInvoiceNumber(spId, type, issuedAt).then((n) => { if (live && !touched.current) setValue('number', n); }).catch(() => undefined);
    return () => { live = false; };
  }, [spId, id, type, issuedAt, setValue]);

  const preview = useMutation({
    mutationFn: () => {
      const input = formToInput(getValues(), false);
      return previewInvoicePdf(spId, { draft: input, ...(input.template ? { template: input.template } : {}), ...(input.language ? { language: input.language } : {}) });
    },
    onSuccess: openPdf,
    onError: (e) => toast.error(errorText(t, e)),
  });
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
    onSuccess: async (inv) => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      void qc.invalidateQueries({ queryKey: ['firm'] });
      toast.success(t(id ? 'invoices.updated' : 'invoices.created'));
      try { await onSaved?.(inv); } catch (e) { toast.error(errorText(t, e)); }
      onClose();
    },
    onError: (e) => {
      if (!(e instanceof ApiError)) return toast.error(t('errors.INTERNAL'));
      if (e.code === 'INVOICE_NUMBER_TAKEN') {
        const p = e.params as { number?: string; suggested?: string } | undefined;
        if (p?.suggested) setValue('number', p.suggested);
        return toast.error(t('invoice_form.number_taken', { number: p?.number ?? '', suggested: p?.suggested ?? '' }));
      }
      if (e.fieldErrors) {
        for (const [path, key] of Object.entries(e.fieldErrors)) setError(path as keyof InvoiceForm, { message: key });
        return;
      }
      toast.error(errorText(t, e));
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
            <Button variant="ghost" disabled={preview.isPending} onClick={() => preview.mutate()}><Eye />{t('invoice_form.preview_pdf')}</Button>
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
        <form noValidate className="flex flex-col gap-4" onSubmit={(e) => e.preventDefault()}>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('invoice_form.type')}>
              <Controller control={control} name="type" render={({ field }) => (
                <Select value={field.value ?? 'INVOICE'} onValueChange={field.onChange}
                  options={(['INVOICE', 'PROFORMA'] as const).map((v) => ({ value: v, label: t(`invoice_type.${v}` as MessageKey) }))} />
              )} />
            </Field>
            <Field label={t('invoice_form.number')} hint={t('invoice_form.number_hint')} error={err(errors.number?.message)}>
              <Input className="font-figures" {...register('number', { onChange: () => { touched.current = true; } })} />
            </Field>
          </div>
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
              <Button variant="ghost" size="sm" className="mt-1 self-start" onClick={() => setNewCustomer(true)}><Plus />{t('invoice_form.new_customer')}</Button>
            </Field>
            <Field label={t('invoice_form.currency')}>
              <Controller control={control} name="currency" render={({ field }) => <Select value={field.value ?? 'BAM'} onValueChange={field.onChange} options={CURRENCIES} />} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('invoice_form.issued')}>
              <Controller control={control} name="issued_at" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('filter.from')} />} />
            </Field>
            <Field label={t('invoice_form.due')} error={err(errors.due_at?.message)} hint={issuedAt && dueAt === issuedAt ? t('invoice_form.due_same_day') : undefined}>
              <Controller control={control} name="due_at" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('filter.to')} />} />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={t('invoice_form.payment_account')}>
              <Controller control={control} name="payment_account_id" render={({ field }) => (
                <Select value={field.value || AUTO} onValueChange={(v) => field.onChange(v === AUTO ? '' : v)}
                  options={[{ value: AUTO, label: t('invoice_form.payment_account_default') }, ...accounts.map((b) => ({ value: b.id, label: [b.bank_name, b.kind === 'FOREIGN' ? (b.iban ?? b.account_number) : b.account_number, b.currency].filter(Boolean).join(' · ') }))]} />
              )} />
            </Field>
            <Field label={t('invoice_form.language')}>
              <Controller control={control} name="language" render={({ field }) => (
                <Select value={field.value ?? 'ba'} onValueChange={field.onChange} options={(['ba', 'en'] as const).map((v) => ({ value: v, label: t(`settings.language.${v}` as MessageKey) }))} />
              )} />
            </Field>
            <Field label={t('invoice_form.template')}>
              <Controller control={control} name="template" render={({ field }) => (
                <Select value={field.value || AUTO} onValueChange={(v) => field.onChange(v === AUTO ? '' : v)}
                  options={[{ value: AUTO, label: t('invoice_form.template_follow') }, ...INVOICE_TEMPLATES.map((v) => ({ value: v, label: t(`settings.template.${v}` as MessageKey) }))]} />
              )} />
            </Field>
          </div>
          {customer?.type === 'DOMESTIC_PERSON' ? (
            <Field label={t('invoice_form.fiscal')}><Input {...register('fiscal_receipt_number')} /></Field>
          ) : null}

          <div className="flex flex-col gap-2">
            <div className="text-[12px] font-medium text-fg-muted">{t('invoice_form.lines')}</div>
            {fields.map((f, i) => (
              <div key={f.id} className="rounded-md border border-line bg-subtle p-3">
                <div className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_80px_80px_110px_auto]">
                  <Field label={t('invoice_form.description')} error={err(errors.lines?.[i]?.description?.message)} className="col-span-2 sm:col-span-1">
                    <Input {...register(`lines.${i}.description`)} />
                  </Field>
                  <Field label={t('invoice_form.qty')} error={err(errors.lines?.[i]?.qty?.message)}>
                    <Input inputMode="decimal" className="text-right font-figures" {...register(`lines.${i}.qty`)} />
                  </Field>
                  <Field label={t('invoice_form.unit')}>
                    <Input maxLength={20} {...register(`lines.${i}.unit`)} />
                  </Field>
                  <Field label={t('invoice_form.unit_price')} error={err(errors.lines?.[i]?.unit_price?.message)}>
                    <Input inputMode="decimal" className="text-right font-figures" placeholder="0,00" {...register(`lines.${i}.unit_price`)} />
                  </Field>
                  <div className="flex items-end max-sm:col-span-2 max-sm:justify-end">
                    <Button variant="ghost" size="icon" aria-label={t('invoice_form.move_up')} disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUp /></Button>
                    <Button variant="ghost" size="icon" aria-label={t('invoice_form.move_down')} disabled={i === fields.length - 1} onClick={() => move(i, i + 1)}><ArrowDown /></Button>
                    <Button variant="ghost" size="icon" aria-label={t('common.remove')} disabled={fields.length === 1} onClick={() => remove(i)}><Trash2 /></Button>
                  </div>
                  {inPdv ? (
                    <div className="col-span-2 grid grid-cols-[110px_1fr] gap-2 sm:col-span-5">
                      <Field label={t('invoice_form.vat_rate')}>
                        <Controller control={control} name={`lines.${i}.vat`} render={({ field }) => (
                          <Select value={field.value === '0' ? '0' : 'std'} onValueChange={(v) => field.onChange(v === '0' ? '0' : '')}
                            options={[{ value: 'std', label: t('invoice_form.vat_standard', { rate: String(Number(vat!.rate)) }) }, { value: '0', label: t('invoice_form.vat_zero') }]} />
                        )} />
                      </Field>
                      {lines[i]?.vat === '0' ? (
                        <Field label={t('invoice_form.vat_exempt')} error={err(errors.lines?.[i]?.vat_exempt_reason?.message)}>
                          <Controller control={control} name={`lines.${i}.vat_exempt_reason`} render={({ field }) => (
                            <Select value={field.value || undefined} onValueChange={field.onChange} placeholder={t('invoice_form.vat_exempt')}
                              options={vat!.exempt_reasons.map((r) => ({ value: r.code, label: r.label }))} />
                          )} />
                        </Field>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
            {errors.lines?.message ? <p className="text-[12px] text-danger">{err(errors.lines.message)}</p> : null}
            <Button variant="soft" size="sm" className="self-start" onClick={() => append({ description: '', qty: '1', unit: '', unit_price: '' })}><Plus />{t('invoice_form.add_line')}</Button>
          </div>

          <Field label={t('invoice_form.note')}>
            <Textarea rows={2} {...register('note')} />
          </Field>
          <div className="text-[13px] text-fg-muted sm:hidden">
            {t('invoice_form.total')}: <span className="text-[15px] font-semibold text-fg"><Money amount={total} currency={currency} /></span>
          </div>
        </form>
      </DialogContent>
      <CustomerDialog
        spId={spId}
        open={newCustomer}
        onClose={() => setNewCustomer(false)}
        onSaved={(customerId) => { void qc.invalidateQueries({ queryKey: ['sp', spId, 'customer-options'] }).then(() => pick(customerId, (v) => setValue('customer_id', v))); }}
      />
    </Dialog>
  );
}

/** `id` set = edit; `id` undefined while open = create. The edit form starts from the server's current row (and version). */
export function InvoiceDialog({ spId, open, id, onClose, prefill, onSaved }: {
  spId: string; open: boolean; id?: string | undefined; onClose: () => void;
  /** Starting values of a new invoice (an invoice made from a bank line). */
  prefill?: Partial<InvoiceForm> | undefined;
  /** Runs after a successful save, before the dialog closes (links the bank line). */
  onSaved?: ((inv: InvoiceDetail) => void | Promise<void>) | undefined;
}) {
  const { data } = useQuery({ queryKey: ['sp', spId, 'invoice', id], queryFn: () => fetchInvoice(spId, id!), enabled: open && !!id });
  if (!open) return null;
  if (id && !data) {
    return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent title="…" footer={null}><Skeleton className="h-40 w-full" /></DialogContent></Dialog>;
  }
  const today = todayIso();
  return <InvoiceFormBody key={data?.version ?? 'new'} spId={spId} id={id} version={data?.version} initial={data ? detailToForm(data) : { ...emptyInvoiceForm(today, addDaysIso(today, 15)), ...prefill }} onClose={onClose} onSaved={onSaved} />;
}
