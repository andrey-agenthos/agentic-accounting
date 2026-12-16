import { ApiError } from '@sp/api-client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AUTO_APPLY_CLASSES, INCOME_COLUMN_VALUES, INVOICE_TEMPLATES, LANGUAGES, SP_EMAIL_TYPES, SpSettingsFormSchema, type SpSettings,
} from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Checkbox, Combobox, ConfirmDialog, DatePicker, DateText, Dialog, DialogContent, Field, FileDrop, Input, Money, RadioCard, RadioGroup, Select, Switch, Textarea, toast } from '@sp/ui';
import { Check, ImageIcon, Plus } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';
import { addSpFee, endSp, fetchLocations, fetchSp, fetchSpSettings, fileToBlob, previewInvoicePdf, removeSpFee, saveSpSettings, updateSpFee } from '@/api';
import { useCan } from '../statements/use-role';
import { BankAccounts } from './bank-accounts';
import { Card, TabbedPage, fieldError, numberExample, useErrorToast } from './common';
import { CategoryCard } from './category-card';
import { DataCard } from './data-card';
import { TemplateThumb } from './template-thumb';

type Form = z.input<typeof SpSettingsFormSchema>;

const ACCENT_PRESETS = ['#1f4e8c', '#0f766e', '#15803d', '#b45309', '#b91c1c', '#7c3aed', '#be185d', '#374151'] as const;
const LOGO_MAX_BYTES = 200 * 1024;
const HEX = /^#[0-9a-fA-F]{6}$/;

/** The unsaved template, colour and language rendered by the server on a sample invoice (business 17.2.4). */
function TemplatePreview({ spId, template, accent, language }: { spId: string; template: 'classic' | 'modern'; accent: string; language: 'ba' | 'en' }) {
  const t = useT();
  const [url, setUrl] = useState<string>();
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    let made: string | undefined;
    setLoading(true);
    const timer = setTimeout(() => {
      previewInvoicePdf(spId, { template, language, ...(HEX.test(accent) ? { accent_color: accent } : {}) })
        .then((f) => { if (!live) return; made = URL.createObjectURL(fileToBlob(f)); setUrl(made); })
        .catch(() => undefined)
        .finally(() => live && setLoading(false));
    }, 500);
    return () => { live = false; clearTimeout(timer); if (made) URL.revokeObjectURL(made); };
  }, [spId, template, accent, language]);
  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-[520px] overflow-hidden rounded-md border border-line bg-subtle">
        {url ? <iframe title={t('settings.preview_title')} src={url} className="size-full" /> : null}
        {loading ? <div className="absolute inset-0 grid place-items-center bg-surface/60 text-[13px] text-fg-muted">{t('settings.preview_loading')}</div> : null}
      </div>
    </div>
  );
}

const toForm = (s: SpSettings): Form => ({
  invoice_number_pattern: s.invoice_number_pattern, proforma_number_pattern: s.proforma_number_pattern, credit_note_number_pattern: s.credit_note_number_pattern,
  number_width: s.number_width, number_reset_yearly: s.number_reset_yearly, logo: s.logo ?? '', show_bam_equivalent: s.show_bam_equivalent, show_payment_reference: s.show_payment_reference,
  payment_terms_days: s.payment_terms_days, default_income_column: s.default_income_column, template: s.template,
  accent_color: s.accent_color ?? '', document_language: s.document_language, notes: s.notes ?? '', footer: s.footer ?? '', place_of_issue: s.place_of_issue ?? '',
  valid_without_stamp: s.valid_without_stamp, non_vat_note: s.non_vat_note ?? '', treasury_account: s.treasury_account ?? '',
  auto_apply_classes: s.auto_apply_classes as Form['auto_apply_classes'], category_extras: s.category_extras, email_opt_outs: s.email_opt_outs as Form['email_opt_outs'],
});

/** One settings form; every tab edits a slice of it and saves the whole row (optimistic concurrency by `version`). */
function SettingsForm({ spId, settings, part }: { spId: string; settings: SpSettings; part: 'invoicing' | 'automation' | 'notifications' }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const locations = useQuery({ queryKey: ['reference', 'locations'], queryFn: fetchLocations, staleTime: Infinity });
  const accounts = (locations.data ?? []).flatMap((l) => l.public_revenue_accounts).sort((a, b) => a.order - b.order);
  const { control, register, handleSubmit, setValue, setError, formState: { errors, isDirty } } = useForm<Form>({ resolver: zodResolver(SpSettingsFormSchema), defaultValues: toForm(settings) });
  const save = useMutation({
    mutationFn: (f: Form) => {
      const { treasury_account, ...rest } = f;
      return saveSpSettings(spId, { ...rest, ...(settings.restricted_read_only ? {} : { treasury_account }), expected_version: settings.version });
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId, 'settings'] }); toast.success(t('common.saved')); },
    onError,
  });
  const tpl = useWatch({ control, name: 'template' });
  const accent = useWatch({ control, name: 'accent_color' }) ?? '';
  const docLang = useWatch({ control, name: 'document_language' });
  const logo = useWatch({ control, name: 'logo' }) ?? '';
  const width = useWatch({ control, name: 'number_width' });
  const patterns = useWatch({ control, name: ['invoice_number_pattern', 'proforma_number_pattern', 'credit_note_number_pattern'] });
  const color = HEX.test(accent) ? accent : ACCENT_PRESETS[0];
  const pickLogo = (files: File[]) => {
    const file = files[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > LOGO_MAX_BYTES) return setError('logo', { message: 'settings.err_logo' });
    const reader = new FileReader();
    reader.onload = () => setValue('logo', String(reader.result), { shouldDirty: true, shouldValidate: true });
    reader.readAsDataURL(file);
  };
  const toggle = (name: 'auto_apply_classes' | 'email_opt_outs', value: string, on: boolean, current: string[]) => (on ? [...current, value] : current.filter((v) => v !== value));
  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((f) => save.mutate(f))(e)}>
      {part === 'invoicing' ? (
        <>
          <Card title={t('settings.invoicing_title')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('settings.payment_terms')} error={fieldError(t, errors.payment_terms_days?.message)}><Input type="number" min={0} max={365} {...register('payment_terms_days', { valueAsNumber: true })} /></Field>
              <Field label={t('settings.income_column')}>
                <Controller control={control} name="default_income_column" render={({ field }) => <Select value={field.value} onValueChange={field.onChange} options={INCOME_COLUMN_VALUES.map((c) => ({ value: c, label: t(`settings.income_column.${c}` as MessageKey) }))} />} />
              </Field>
              <Field label={t('settings.document_language')}>
                <Controller control={control} name="document_language" render={({ field }) => <Select value={field.value} onValueChange={field.onChange} options={LANGUAGES.map((c) => ({ value: c, label: t(`settings.language.${c}` as MessageKey) }))} />} />
              </Field>
              <Field label={t('settings.place_of_issue')}><Input {...register('place_of_issue')} /></Field>
              <Field label={t('settings.non_vat_note')} className="sm:col-span-2"><Input {...register('non_vat_note')} /></Field>
              <Field label={t('settings.notes')} className="sm:col-span-2"><Textarea rows={2} {...register('notes')} /></Field>
              <Field label={t('settings.footer')} className="sm:col-span-2"><Textarea rows={2} {...register('footer')} /></Field>
            </div>
            <label className="flex items-center gap-2 text-[13.5px]">
              <Controller control={control} name="show_bam_equivalent" render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} />} />
              {t('settings.show_bam')}
            </label>
            <label className="flex items-center gap-2 text-[13.5px]">
              <Controller control={control} name="show_payment_reference" render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} />} />
              {t('settings.show_reference')}
            </label>
            <label className="flex items-center gap-2 text-[13.5px]">
              <Controller control={control} name="valid_without_stamp" render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} />} />
              {t('settings.valid_without_stamp')}
            </label>
          </Card>
          <Card title={t('settings.numbering_title')} hint={t('settings.numbering_hint')}>
            <div className="grid gap-4 sm:grid-cols-2">
              {([
                ['invoice_number_pattern', 'settings.number_pattern', patterns[0]],
                ['proforma_number_pattern', 'settings.proforma_pattern', patterns[1]],
                ['credit_note_number_pattern', 'settings.credit_pattern', patterns[2]],
              ] as const).map(([name, label, value]) => (
                <Field key={name} label={t(label)} hint={t('settings.number_example', { value: numberExample(value ?? '', width) })} error={fieldError(t, errors[name]?.message)}><Input {...register(name)} /></Field>
              ))}
              <Field label={t('settings.number_width')} error={fieldError(t, errors.number_width?.message)}><Input type="number" min={1} max={9} {...register('number_width', { valueAsNumber: true })} /></Field>
            </div>
            <p className="text-[12.5px] text-fg-muted">{t('settings.number_pattern_hint')}</p>
            <label className="flex items-center gap-2 text-[13.5px]">
              <Controller control={control} name="number_reset_yearly" render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} />} />
              {t('settings.number_reset')}
            </label>
          </Card>
          <Card title={t('settings.appearance_title')}>
            <Field label={t('settings.template')} hint={t('settings.template_hint')}>
              <Controller control={control} name="template" render={({ field }) => (
                <RadioGroup value={field.value} onValueChange={field.onChange} aria-label={t('settings.template')} className="flex flex-wrap gap-3">
                  {INVOICE_TEMPLATES.map((c) => (
                    <RadioCard key={c} value={c} className="w-40">
                      <TemplateThumb template={c} color={color} logo={logo} />
                      <span className="text-[13px] font-medium">{t(`settings.template.${c}` as MessageKey)}</span>
                      <span className="text-[12px] text-fg-muted">{t(`settings.template.${c}_desc` as MessageKey)}</span>
                    </RadioCard>
                  ))}
                </RadioGroup>
              )} />
            </Field>
            <Field label={t('settings.accent_color')} hint={t('settings.accent_hint')} error={fieldError(t, errors.accent_color?.message)}>
              <div className="flex flex-wrap gap-2">
                {(HEX.test(accent) && !ACCENT_PRESETS.some((c) => c === accent.toLowerCase()) ? [...ACCENT_PRESETS, accent.toLowerCase()] : ACCENT_PRESETS).map((c) => {
                  const on = color.toLowerCase() === c;
                  return (
                    <button key={c} type="button" aria-label={c} aria-pressed={on} onClick={() => setValue('accent_color', c, { shouldDirty: true, shouldValidate: true })}
                      className={`grid size-8 place-items-center rounded-full border-2 text-white ${on ? 'border-fg' : 'border-transparent'}`} style={{ backgroundColor: c }}>
                      {on ? <Check className="size-4" /> : null}
                    </button>
                  );
                })}
              </div>
            </Field>
            <Field label={t('settings.logo')} hint={t('settings.logo_pick')} error={fieldError(t, errors.logo?.message)}>
              <div className="flex items-center gap-3">
                <FileDrop multiple={false} accept="image/png,image/jpeg" onFiles={pickLogo} className="size-20 flex-none overflow-hidden rounded-lg bg-surface p-0">
                  {logo ? <img src={logo} alt="" className="size-full object-contain p-1.5" /> : <ImageIcon className="size-7 text-fg-faint" aria-hidden />}
                  <span className="sr-only">{t(logo ? 'settings.logo_change' : 'settings.logo_add')}</span>
                </FileDrop>
                {logo ? <Button variant="ghost" size="sm" onClick={() => setValue('logo', '', { shouldDirty: true })}>{t('settings.logo_remove')}</Button> : null}
              </div>
            </Field>
          </Card>
          <Card title={t('settings.preview_title')}><TemplatePreview spId={spId} template={tpl} accent={accent} language={docLang} /></Card>
        </>
      ) : null}
      {part === 'automation' ? (
        <>
          <Card title={t('settings.treasury_title')} hint={settings.restricted_read_only ? t('settings.restricted_hint') : t('settings.treasury_hint')}>
            <Field label={t('settings.treasury_account')}><Input disabled={settings.restricted_read_only} className="font-figures" {...register('treasury_account')} /></Field>
            {accounts.length > 0 && !settings.restricted_read_only ? (
              <Field label={t('settings.treasury_pick')}>
                <Combobox
                  value={undefined}
                  onChange={(n) => setValue('treasury_account', n, { shouldDirty: true })}
                  placeholder={t('settings.treasury_pick_ph')}
                  searchPlaceholder={t('common.search')}
                  emptyText={t('filter.no_values')}
                  options={accounts.map((a) => ({ value: a.account_number, label: a.bank_name, hint: a.account_number }))}
                />
              </Field>
            ) : null}
          </Card>
          <Card title={t('settings.auto_apply_title')} hint={t('settings.auto_apply_hint')}>
            <Controller control={control} name="auto_apply_classes" render={({ field }) => (
              <div className="flex flex-col gap-2">
                {AUTO_APPLY_CLASSES.map((c) => (
                  <label key={c} className="flex items-center gap-2 text-[13.5px]">
                    <Checkbox checked={(field.value ?? []).includes(c)} onCheckedChange={(v) => field.onChange(toggle('auto_apply_classes', c, v === true, field.value ?? []))} />
                    {t(`settings.auto_class.${c}` as MessageKey)}
                  </label>
                ))}
              </div>
            )} />
          </Card>
        </>
      ) : null}
      {part === 'notifications' ? (
        <Card title={t('settings.notifications_title')} hint={t('settings.notifications_hint')}>
          <Controller control={control} name="email_opt_outs" render={({ field }) => (
            <div className="flex flex-col gap-2">
              {SP_EMAIL_TYPES.map((c) => (
                <label key={c} className="flex items-center gap-2 text-[13.5px]">
                  <Switch checked={!(field.value ?? []).includes(c)} onCheckedChange={(on) => field.onChange(toggle('email_opt_outs', c, !on, field.value ?? []))} />
                  {t(`settings.email_type.${c}` as MessageKey)}
                </label>
              ))}
            </div>
          )} />
        </Card>
      ) : null}
      <div><Button type="submit" variant="primary" disabled={!isDirty || save.isPending}>{t('common.save')}</Button></div>
    </form>
  );
}

type FeeRow = SpSettings['fee_schedule'][number];

function FeeCard({ spId, settings }: { spId: string; settings: SpSettings }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const [editing, setEditing] = useState<FeeRow | 'new' | null>(null);
  const remove = useMutation({ mutationFn: (id: string) => removeSpFee(spId, id), onSuccess: () => void qc.invalidateQueries({ queryKey: ['sp', spId, 'settings'] }), onError });
  const ro = settings.restricted_read_only;
  return (
    <Card
      title={t('settings.fee_title')}
      hint={ro ? t('settings.restricted_hint') : t('settings.fee_hint')}
      actions={ro ? undefined : <Button size="sm" onClick={() => setEditing('new')}><Plus />{t('common.add')}</Button>}
    >
      <ul className="divide-y divide-line">
        {settings.fee_schedule.map((f) => (
          <li key={f.id} className="flex items-center justify-between py-2.5 text-[13.5px]">
            <span>{t('settings.fee_from')} <DateText value={f.valid_from} /></span>
            <span className="flex items-center gap-3">
              <Money amount={f.amount} />
              {ro ? null : (
                <>
                  <Button variant="ghost" size="sm" onClick={() => setEditing(f)}>{t('common.edit')}</Button>
                  <Button variant="ghost" size="sm" onClick={() => remove.mutate(f.id)}>{t('common.remove')}</Button>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      {editing ? <FeeDialog spId={spId} row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}

/** Adds or corrects one entry of the fee schedule (business 08, "Changes are dated"): from which date, and the monthly amount. */
function FeeDialog({ spId, row, onClose }: { spId: string; row: FeeRow | null; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const [from, setFrom] = useState(row?.valid_from ?? '');
  const [amount, setAmount] = useState(row ? row.amount.replace('.', ',') : '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => (row ? updateSpFee(spId, row.id, { valid_from: from, amount }) : addSpFee(spId, { valid_from: from, amount })),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId, 'settings'] }); toast.success(t('common.saved')); onClose(); },
    onError: (e) => (e instanceof ApiError && e.fieldErrors ? setErrors(e.fieldErrors) : onError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="sm"
        title={t(row ? 'settings.fee_edit_title' : 'settings.fee_add_title')}
        footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={!from || !amount || save.isPending} onClick={() => save.mutate()}>{t('common.save')}</Button></>}
      >
        <div className="flex flex-col gap-4">
          <Field label={t('settings.fee_from')} error={fieldError(t, errors['valid_from'])}>
            <DatePicker value={from} onChange={(v) => { setFrom(v); setErrors({}); }} placeholder={t('settings.fee_from')} />
          </Field>
          <Field label={t('settings.fee_amount')} error={fieldError(t, errors['amount'])}>
            <Input inputMode="decimal" className="text-right font-figures" value={amount} onChange={(e) => { setAmount(e.target.value); setErrors({}); }} />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Ending an SP (OWNER): the books stay read-only for the retention period; an SP without booked data may be purged at once. */
function EndSpCard({ spId }: { spId: string }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const [open, setOpen] = useState(false);
  const { data: sp } = useQuery({ queryKey: ['firm', 'sp', spId], queryFn: () => fetchSp(spId) });
  const end = useMutation({
    mutationFn: () => endSp(spId, sp!.version),
    onSuccess: () => { void qc.invalidateQueries(); toast.success(t('settings.end_done')); setOpen(false); },
    onError,
  });
  if (!sp || sp.status === 'ENDED') return null;
  return (
    <Card title={t('settings.end_title')} hint={t('settings.end_hint')}>
      <div><Button variant="danger" onClick={() => setOpen(true)}>{t('settings.end_action')}</Button></div>
      <ConfirmDialog open={open} onOpenChange={setOpen} destructive pending={end.isPending} title={t('settings.end_title')} description={t('settings.end_body')}
        confirmLabel={t('settings.end_action')} cancelLabel={t('common.cancel')} onConfirm={() => end.mutate()} />
    </Card>
  );
}

export function SpSettingsPage({ spId, tab, onTab }: { spId: string; tab: string | undefined; onTab: (tab: string) => void }) {
  const can = useCan();
  const { data } = useQuery({ queryKey: ['sp', spId, 'settings'], queryFn: () => fetchSpSettings(spId) });
  const form = (part: 'invoicing' | 'automation' | 'notifications') => (data ? <SettingsForm key={`${part}-${data.version}`} spId={spId} settings={data} part={part} /> : null);
  const tabs = [
    { key: 'category', label: 'category.title' as const, content: <CategoryCard spId={spId} canEdit={can('sps:write')} /> },
    { key: 'invoicing', label: 'settings.tab_invoicing' as const, content: form('invoicing') },
    { key: 'bank', label: 'settings.tab_bank' as const, content: <BankAccounts scope={{ kind: 'sp', spId }} readOnly={!can('sp_restricted:write')} /> },
    { key: 'fee', label: 'settings.tab_fee' as const, content: data ? <FeeCard spId={spId} settings={data} /> : null },
    { key: 'automation', label: 'settings.tab_automation' as const, content: form('automation') },
    { key: 'notifications', label: 'settings.tab_notifications' as const, content: form('notifications') },
    { key: 'data', label: 'settings.tab_data' as const, content: <><DataCard scope={{ kind: 'sp', spId }} canExport={can('export:sp')} />{can('lifecycle:sp') ? <EndSpCard spId={spId} /> : null}</> },
  ];
  return <TabbedPage title="settings.sp_title" description="settings.sp_description" tabs={tabs} tab={tab} onTab={onTab} />;
}
