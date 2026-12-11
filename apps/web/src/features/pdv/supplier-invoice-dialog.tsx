import { ApiError } from '@sp/api-client';
import { SupplierInvoiceFieldsSchema, type SupplierInvoiceFields, type SupplierInvoiceRow } from '@sp/contracts';
import { addMoney, parseMoneyInput } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DatePicker, Dialog, DialogContent, Field, Input, Money, Switch, Textarea, toast } from '@sp/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { createSupplierInvoice, updateSupplierInvoice } from '@/api';
import { todayIso } from '@/shared/dates';
import { errorText } from '@/shared/error-text';

const FORM_ID = 'supplier-invoice-form';
const comma = (s: string) => s.replace('.', ',');

/** New or edit supplier invoice (business 26.5.3): the PDV it carries is deducted in the month it was received. */
export function SupplierInvoiceDialog({ spId, invoice, open, onClose }: { spId: string; invoice: SupplierInvoiceRow | undefined; open: boolean; onClose: () => void }) {
  if (!open) return null;
  return <Body key={invoice ? `${invoice.id}:${invoice.version}` : 'new'} spId={spId} invoice={invoice} onClose={onClose} />;
}

function Body({ spId, invoice, onClose }: { spId: string; invoice: SupplierInvoiceRow | undefined; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { control, register, handleSubmit, setValue, setError, formState: { errors } } = useForm<SupplierInvoiceFields>({
    resolver: zodResolver(SupplierInvoiceFieldsSchema),
    defaultValues: invoice
      ? {
        supplier_name: invoice.supplier_name, supplier_tax_id: invoice.supplier_tax_id ?? '', number: invoice.number, invoice_date: invoice.invoice_date,
        received_date: invoice.received_date, due_date: invoice.due_date ?? '', net_amount: comma(invoice.net_amount), vat_amount: comma(invoice.vat_amount),
        vat_deductible: invoice.vat_deductible, note: invoice.note ?? '',
      }
      : { supplier_name: '', supplier_tax_id: '', number: '', invoice_date: todayIso(), received_date: todayIso(), due_date: '', net_amount: '', vat_amount: '', vat_deductible: true, note: '' },
  });
  const [net, vat] = useWatch({ control, name: ['net_amount', 'vat_amount'] });
  const netMoney = parseMoneyInput(net ?? '');
  const vatMoney = parseMoneyInput(vat ?? '');
  const save = useMutation({
    mutationFn: (v: SupplierInvoiceFields) => (invoice ? updateSupplierInvoice(spId, invoice.id, invoice.version, v) : createSupplierInvoice(spId, v)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); void qc.invalidateQueries({ queryKey: ['firm'] }); toast.success(t('pdv.supplier_saved')); onClose(); },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [path, key] of Object.entries(e.fieldErrors)) setError(path.replace(/^fields\./, '') as keyof SupplierInvoiceFields, { message: key });
        return;
      }
      toast.error(errorText(t, e));
    },
  });
  const err = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t(invoice ? 'pdv.supplier_edit' : 'pdv.supplier_new')}
        description={t('pdv.supplier_hint')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form={FORM_ID} disabled={save.isPending}>{t('common.save')}</Button>
          </>
        }
      >
        <form noValidate id={FORM_ID} className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((v) => save.mutate(v))(e)}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_160px]">
            <Field label={t('pdv.col.supplier')} error={err(errors.supplier_name?.message)}><Input autoFocus {...register('supplier_name')} /></Field>
            <Field label={t('pdv.supplier_tax_id')} error={err(errors.supplier_tax_id?.message)}><Input inputMode="numeric" className="font-figures" {...register('supplier_tax_id')} /></Field>
          </div>
          <Field label={t('pdv.col.number')} error={err(errors.number?.message)}><Input className="font-figures" {...register('number')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('pdv.col.invoice_date')} error={err(errors.invoice_date?.message)}>
              <Controller control={control} name="invoice_date" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('pdv.col.invoice_date')} />} />
            </Field>
            <Field label={t('pdv.col.received_date')} error={err(errors.received_date?.message)} hint={t('pdv.received_hint')}>
              <Controller control={control} name="received_date" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('pdv.col.received_date')} />} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('pdv.col.net')} error={err(errors.net_amount?.message)}>
              <Input
                inputMode="decimal"
                className="text-right font-figures"
                {...register('net_amount', {
                  // Suggest 17 % of the base while the PDV field is still empty; the accountant types what the invoice says.
                  onBlur: (e: { target: { value: string } }) => {
                    const base = parseMoneyInput(e.target.value);
                    if (base && !vat) setValue('vat_amount', comma((Math.round(Number(base) * 17) / 100).toFixed(2)));
                  },
                })}
              />
            </Field>
            <Field label={t('pdv.col.vat')} error={err(errors.vat_amount?.message)}><Input inputMode="decimal" className="text-right font-figures" {...register('vat_amount')} /></Field>
          </div>
          {netMoney && vatMoney ? (
            <div className="flex justify-between text-[13px] text-fg-muted"><span>{t('pdv.col.total')}</span><Money amount={addMoney(netMoney, vatMoney)} /></div>
          ) : null}
          <label className="flex items-center justify-between gap-3 text-[13px]">
            <span>
              <span className="block font-medium">{t('pdv.deductible_label')}</span>
              <span className="block text-fg-muted">{t('pdv.deductible_hint')}</span>
            </span>
            <Controller control={control} name="vat_deductible" render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} />} />
          </label>
          <Field label={t('pdv.note')}><Textarea rows={2} {...register('note')} /></Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
