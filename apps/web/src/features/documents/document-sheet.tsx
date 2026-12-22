import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError } from '@sp/api-client';
import { CUSTOMER_TYPES, DocumentReviewFormSchema, effectiveCustomerType, type CustomerType, type DocumentConfirm, type DocumentDetail, type DocumentReviewForm } from '@sp/contracts';
import { parseMoneyInput } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, DatePicker, Field, Input, Select, Sheet, SheetContent, Skeleton, StatusBadge, Textarea, cn, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, FileCheck, FileSearch, History, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { confirmDocument, createCustomerFrom, discardDocument, fetchDocument, markManual, quoteScan, scanDocuments, useCustomerOptions } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { pairTypeAndCountry } from '../customers/form';
import { DOCUMENT_STATUS } from './definition';
import { guessAddress } from '@/shared/countries';
import { CountryCombobox } from '@/shared/country-combobox';
import { errorText } from '@/shared/error-text';
import { revealFirstError } from '@/shared/reveal-error';

const NEW_CUSTOMER = '__new__';
const FORM_ID = 'document-review';
/** Where the customer operation's field errors show in this form. */
const CUSTOMER_ERRORS: Record<string, keyof DocumentReviewForm> = { name: 'counterparty_name', tax_id: 'counterparty_tax_id', country: 'customer_country', address: 'customer_address', city: 'customer_city' };
/** Fields the scanner read with confidence below this get the amber outline (business 9.3.4). */
const LOW = 0.8;
const SCAN_POLL_MS = 2000;

const toForm = (d: DocumentDetail): DocumentReviewForm => {
  const x = d.extraction?.fields;
  const at = guessAddress({ address: x?.counterparty_address, country: x?.counterparty_country, tax_id: x?.counterparty_tax_id });
  return {
    number: x?.number ?? '', issued_at: x?.issued_at ?? '', due_at: x?.due_at ?? x?.issued_at ?? '', currency: x?.currency ?? 'BAM', total: x?.total ?? '',
    counterparty_name: x?.counterparty_name ?? '', counterparty_tax_id: x?.counterparty_tax_id ?? '', counterparty_account: x?.counterparty_account ?? '',
    payment_reference: x?.payment_reference ?? '', category: x?.suggested_category ?? '', notes: x?.notes ?? '', vat_amount: x?.vat_amount ?? '',
    customer_id: d.suggested_customer_id ?? NEW_CUSTOMER,
    customer_type: at.country === 'BA' ? 'DOMESTIC_COMPANY' : 'FOREIGN', customer_country: at.country, customer_address: at.address, customer_city: at.city, customer_postal_code: at.postal_code,
  };
};

function Viewer({ doc }: { doc: DocumentDetail }) {
  const t = useT();
  const image = doc.mime?.startsWith('image/');
  return (
    <div className="space-y-2">
      <div className="h-72 overflow-hidden rounded-md border border-line bg-subtle">
        {image ? <img src={doc.file_url} alt={doc.file_name} className="size-full object-contain" /> : <iframe src={doc.file_url} title={doc.file_name} className="size-full" />}
      </div>
      <a href={doc.file_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[12.5px] text-accent underline"><FileSearch className="size-3.5" />{t('documents.review.open_file')}</a>
    </div>
  );
}

/** The review form beside the original (business 9.3.4): nothing is saved until the user confirms. */
function ReviewForm({ spId, doc, lineId, onDone }: { spId: string; doc: DocumentDetail; lineId?: string | undefined; onDone: (saved: DocumentDetail) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const customers = useCustomerOptions(spId);
  const invoice = doc.kind === 'ISSUED_INVOICE';
  const { control, register, handleSubmit, setError, setValue, formState: { errors, isSubmitted } } = useForm<DocumentReviewForm>({ resolver: zodResolver(DocumentReviewFormSchema), defaultValues: toForm(doc) });
  const customerId = useWatch({ control, name: 'customer_id' });
  const newCustomer = invoice && (!customerId || customerId === NEW_CUSTOMER);
  const country = useWatch({ control, name: 'customer_country' }) ?? '';
  const customerType = effectiveCustomerType(country, useWatch({ control, name: 'customer_type' }) ?? 'DOMESTIC_COMPANY');
  const change = (to: Parameters<typeof pairTypeAndCountry>[1]) => {
    const next = pairTypeAndCountry({ type: customerType, country }, to);
    setValue('customer_type', next.type);
    setValue('customer_country', next.country, { shouldValidate: isSubmitted });
  };
  /** The form is longer than the sheet and the button is outside it: an error must never stay out of sight. */
  const showErrors = () => { toast.error(t('documents.review.check_fields')); revealFirstError(FORM_ID); };
  const conf = doc.extraction?.confidence ?? {};
  const flag = (key: string) => (doc.extraction && conf[key] !== undefined && conf[key]! < LOW ? 'border-st-warning ring-1 ring-st-warning/40' : '');
  const err = (m?: string) => (m ? t(m as MessageKey) : undefined);
  const save = useMutation({
    mutationFn: async (f: DocumentReviewForm) => {
      let customerId = f.customer_id && f.customer_id !== NEW_CUSTOMER ? f.customer_id : undefined;
      if (invoice && !customerId) {
        customerId = (await createCustomerFrom(spId, {
          name: f.counterparty_name, type: customerType, country,
          ...(f.counterparty_tax_id ? { tax_id: f.counterparty_tax_id } : {}), ...(f.customer_address ? { address: f.customer_address } : {}), ...(f.customer_city ? { city: f.customer_city } : {}), ...(f.customer_postal_code ? { postal_code: f.customer_postal_code } : {}),
        })).id;
        // Should the confirmation itself fail, the next try uses this customer instead of making another.
        await qc.invalidateQueries({ queryKey: ['sp', spId, 'customer-options'] });
        setValue('customer_id', customerId);
      }
      const body: DocumentConfirm = {
        expected_version: doc.version, number: f.number, issued_at: f.issued_at, due_at: f.due_at, currency: f.currency, total: parseMoneyInput(f.total) ?? f.total,
        counterparty_name: f.counterparty_name,
        ...(f.counterparty_tax_id ? { counterparty_tax_id: f.counterparty_tax_id } : {}), ...(f.counterparty_account ? { counterparty_account: f.counterparty_account } : {}),
        ...(f.payment_reference ? { payment_reference: f.payment_reference } : {}), ...(f.category ? { category: f.category } : {}), ...(f.notes ? { notes: f.notes } : {}),
        ...(customerId ? { customer_id: customerId } : {}),
        ...(invoice && lineId ? { line_id: lineId } : {}),
        ...(!invoice && f.vat_amount && parseMoneyInput(f.vat_amount) ? { vat_amount: parseMoneyInput(f.vat_amount)! } : {}),
      };
      return confirmDocument(spId, doc.id, body);
    },
    onSuccess: (saved) => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast.success(t('documents.review.confirmed')); onDone(saved); },
    onError: (e) => {
      if (e instanceof ApiError && (e.code === 'DOCUMENT_DUPLICATE' || e.code === 'INVOICE_NUMBER_TAKEN')) { setError('number', { message: e.messageKey }); return revealFirstError(FORM_ID); }
      if (e instanceof ApiError && e.fieldErrors) {
        const shown = Object.entries(e.fieldErrors).filter(([k]) => CUSTOMER_ERRORS[k]);
        for (const [k, message] of shown) setError(CUSTOMER_ERRORS[k]!, { message });
        if (shown.length > 0) return showErrors();
      }
      toast.error(errorText(t, e));
    },
  });
  const options = [...(invoice ? [{ value: NEW_CUSTOMER, label: t('documents.review.customer_new') }] : []), ...customers];
  return (
    <form noValidate id={FORM_ID} className="flex flex-col gap-3 px-5 py-4" onSubmit={(e) => void handleSubmit((f) => save.mutate(f), showErrors)(e)}>
      <p className="text-[12.5px] text-fg-muted">{t(doc.source === 'MANUAL' ? 'documents.review.manual_hint' : 'documents.review.hint')}</p>
      {doc.extraction?.warnings.map((w) => (
        <p key={w.code} className="rounded-md bg-st-warning-bg px-3 py-2 text-[12.5px] text-st-warning">{t(`documents.review.warning.${w.code}` as MessageKey, { detail: w.detail ?? '' })}</p>
      ))}
      <Field label={t('documents.review.number')} error={err(errors.number?.message)}><Input className={cn(flag('number'))} {...register('number')} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('documents.review.issued_at')} error={err(errors.issued_at?.message)}>
          <Controller control={control} name="issued_at" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('documents.review.issued_at')} className={flag('issued_at')} />} />
        </Field>
        <Field label={t('documents.review.due_at')} error={err(errors.due_at?.message)}>
          <Controller control={control} name="due_at" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('documents.review.due_at')} className={flag('due_at')} />} />
        </Field>
      </div>
      <Field label={t(invoice ? 'documents.review.counterparty_invoice' : 'documents.review.counterparty_bill')} error={err(errors.counterparty_name?.message)}>
        <Input className={flag('counterparty_name')} {...register('counterparty_name')} />
      </Field>
      <Field label={t('documents.review.tax_id')} error={err(errors.counterparty_tax_id?.message)}><Input className={flag('counterparty_tax_id')} {...register('counterparty_tax_id')} /></Field>
      {invoice ? (
        <Field label={t('documents.review.customer')} hint={newCustomer ? t('documents.review.customer_new_hint') : customerId === doc.suggested_customer_id ? t('documents.review.customer_matched') : undefined}>
          <Controller control={control} name="customer_id" render={({ field }) => <Select value={field.value || NEW_CUSTOMER} onValueChange={field.onChange} options={options.map((o) => ({ value: o.value, label: o.label }))} />} />
        </Field>
      ) : null}
      {newCustomer ? (
        <>
          <Field label={t('customer_form.kind')}>
            <Select value={customerType} onValueChange={(k) => change({ type: k as CustomerType })} options={CUSTOMER_TYPES.map((k) => ({ value: k, label: t(`customer_type.${k}`) }))} />
          </Field>
          <div className="grid grid-cols-[1fr_8rem] gap-3">
            <Field label={t('customer_form.address')} error={err(errors.customer_address?.message)}><Input {...register('customer_address')} /></Field>
            <Field label={t('customer_form.postal_code')}><Input {...register('customer_postal_code')} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('customer_form.country')} error={err(errors.customer_country?.message)}><Controller control={control} name="customer_country" render={({ field }) => <CountryCombobox value={field.value} onChange={(c) => change({ country: c })} />} /></Field>
            <Field label={t('customer_form.city')} error={err(errors.customer_city?.message)}><Input {...register('customer_city')} /></Field>
          </div>
        </>
      ) : null}
      {invoice ? null : <Field label={t('documents.review.account')}><Input className={flag('counterparty_account')} {...register('counterparty_account')} /></Field>}
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('documents.review.total')} error={err(errors.total?.message)}><Input inputMode="decimal" className={flag('total')} {...register('total')} /></Field>
        <Field label={t('documents.review.currency')}>
          <Controller control={control} name="currency" render={({ field }) => <Select value={field.value} onValueChange={field.onChange} options={['BAM', 'EUR', 'USD'].map((c) => ({ value: c, label: c }))} />} />
        </Field>
      </div>
      {invoice ? null : (
        <>
          <Field label={t('documents.vat_amount')} hint={t('documents.vat_amount_hint')} error={err(errors.vat_amount?.message)}>
            <Input inputMode="decimal" className={flag('vat_amount')} {...register('vat_amount')} />
          </Field>
          <Field label={t('documents.review.reference')}><Input {...register('payment_reference')} /></Field>
          <Field label={t('documents.review.category')}><Input className={flag('suggested_category')} {...register('category')} /></Field>
        </>
      )}
      <Field label={t('documents.review.notes')}><Textarea rows={2} {...register('notes')} /></Field>
      {doc.extraction && doc.extraction.lines.length > 0 ? (
        <DetailSection title={t('documents.review.lines')} className="px-0">
          <ul className="space-y-1 text-[13px]">
            {doc.extraction.lines.map((l, i) => <li key={i} className="flex justify-between gap-3"><span className="truncate">{l.description}</span><span className="tabular-nums">{l.quantity} × {l.unit_price}</span></li>)}
          </ul>
        </DetailSection>
      ) : null}
    </form>
  );
}

export function DocumentSheet({ spId, id, onClose, onBack, lineId, onConfirmed, onOpenInvoice }: {
  spId: string; id: string | undefined; onClose: () => void; onBack?: (() => void) | undefined;
  /** The bank line the upload was started from: the confirmed invoice is linked to it. */
  lineId?: string | undefined;
  onConfirmed?: ((saved: DocumentDetail) => void) | undefined;
  /** Opens the created invoice in place (firm pages); without it the sheet links to the SP's own page. */
  onOpenInvoice?: ((id: string) => void) | undefined;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const { data: doc } = useQuery({ queryKey: ['sp', spId, 'document', id], queryFn: () => fetchDocument(spId, id!), enabled: !!id,
    // The live stream is not open on every page that shows this sheet, so a running scan is polled.
    refetchInterval: (q) => (q.state.data?.status === 'SCANNING' ? SCAN_POLL_MS : false) });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); void qc.invalidateQueries({ queryKey: ['firm'] }); };
  const fail = (e: unknown) => { toast.error(errorText(t, e)); setConfirm(false); };
  const discard = useMutation({ mutationFn: () => discardDocument(spId, id!), onSuccess: () => { refresh(); toast.success(t('documents.review.discarded')); setConfirm(false); onClose(); }, onError: fail });
  const manual = useMutation({ mutationFn: () => markManual(spId, [id!]), onSuccess: refresh, onError: fail });
  const again = useMutation({
    mutationFn: async () => { await quoteScan(spId, [id!]); return scanDocuments(spId, [id!], false); },
    onSuccess: (r) => { refresh(); toast.success(t('documents.scan.started', { credits: r.charged })); }, onError: fail,
  });
  const status = doc ? DOCUMENT_STATUS[doc.status] : undefined;
  // It turned out to be a bank statement: gone from this list, but the open sheet says where it went.
  const moved = doc?.result?.entity === 'statement';
  const reviewing = doc?.status === 'EXTRACTED' || doc?.status === 'MANUAL';
  // UPLOADED: the upload dialog was closed before scanning; the file goes on from here.
  const retry = doc?.status === 'FAILED' || doc?.status === 'UPLOADED';
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {doc ? (
          <SheetContent
            width="lg"
            onBack={onBack} backLabel={onBack ? t('common.back') : undefined}
            title={doc.file_name}
            description={t(moved ? 'documents.review.result_statement' : doc.kind === 'ISSUED_INVOICE' ? 'documents.review.title_invoice' : 'documents.review.title_bill')}
            footer={reviewing || retry ? (
              <>
                <Button variant="ghost" onClick={() => setConfirm(true)}><Trash2 />{t('documents.review.discard')}</Button>
                {retry ? <Button variant="secondary" disabled={manual.isPending} onClick={() => manual.mutate()}>{t('documents.review.manual')}</Button> : null}
                {retry ? <Button className="flex-1" disabled={again.isPending} onClick={() => again.mutate()}>{doc.status === 'UPLOADED' ? t('documents.scan.submit', { cost: doc.page_count ?? 0 }) : t('documents.review.scan_again')}</Button> : null}
                {reviewing ? <Button className="flex-1" type="submit" form={FORM_ID}><Check />{t('documents.review.confirm')}</Button> : null}
              </>
            ) : undefined}
          >
            <DetailSection>
              <div className="mb-3 flex items-center justify-between gap-3">
                {status && !moved ? <StatusBadge tone={status.tone}>{t(status.label)}</StatusBadge> : null}
                {doc.failure_reason ? <span className="text-[12.5px] text-fg-muted">{t(`documents.failure.${doc.failure_reason}` as MessageKey)}</span> : null}
              </div>
              {doc.status === 'SCANNING' ? <p role="status" className="mb-3 text-[13px] text-fg-muted">{t('documents.review.scanning')}</p> : null}
              {doc.status !== 'DUPLICATE' ? <Viewer doc={doc} /> : null}
            </DetailSection>
            {/* The key starts the form anew for another document or version. Not `reset()`: it forgets the registered inputs, and
                the React Compiler keeps their old `register()`, so what is typed afterwards never reaches the form. */}
            {reviewing ? <ReviewForm key={`${doc.id}:${doc.version}`} spId={spId} doc={doc} lineId={lineId} onDone={(saved) => { refresh(); onConfirmed?.(saved); }} /> : null}
            {doc.result ? (
              <DetailSection icon={FileCheck} title={t('documents.review.result_' + (moved ? 'statement' : doc.result.entity === 'invoice' ? 'invoice' : 'bill') as MessageKey)}>
                {moved ? (
                  <div className="space-y-2 text-[13px]">
                    <p className="text-fg-muted">{t('documents.review.moved_to_statements')}</p>
                    <Link to="/sp/$spId/statement-files" params={{ spId }} className="text-accent underline">{t('documents.review.open_statements')}</Link>
                  </div>
                ) : doc.result.entity === 'invoice' && doc.result.id
                  ? onOpenInvoice ? <Button variant="secondary" size="sm" onClick={() => onOpenInvoice(doc.result!.id!)}>{t('documents.review.open_invoice')}</Button> : <Link to="/sp/$spId/invoices" params={{ spId }} search={{ item: doc.result.id }} className="text-[13px] text-accent underline">{t('documents.review.open_invoice')}</Link>
                  : doc.result.entity === 'supplier_invoice'
                    ? <Link to="/sp/$spId/receivables-book" params={{ spId }} search={{ tab: 'payables' }} className="text-[13px] text-accent underline">{t('documents.result_supplier_invoice')}</Link>
                    : null}
              </DetailSection>
            ) : null}
            <DetailSection icon={History} title={t('documents.review.history')}>
              <dl>
                {doc.history.map((h, i) => (
                  <DetailRow key={i} label={<DateText value={h.at.slice(0, 10)} />}>
                    {t(`documents.history.${h.action}` as MessageKey, { credits: h.credits })}{h.member ? ` · ${h.member}` : ''}
                  </DetailRow>
                ))}
              </dl>
            </DetailSection>
          </SheetContent>
        ) : id ? <SheetContent title="…"><div className="p-5"><Skeleton className="h-40 w-full" /></div></SheetContent> : null}
      </Sheet>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={t('documents.review.discard')} description={t('documents.review.discard_body')} confirmLabel={t('documents.review.discard')} cancelLabel={t('common.cancel')} pending={discard.isPending} destructive onConfirm={() => discard.mutate()} />
    </>
  );
}
