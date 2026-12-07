import { zodResolver } from '@hookform/resolvers/zod';
import {
  AUTO_APPLY_CLASSES, INCOME_COLUMN_VALUES, INVOICE_TEMPLATES, LANGUAGES, SP_EMAIL_TYPES, SpSettingsFormSchema, type SpSettings,
} from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Checkbox, ConfirmDialog, DateText, Field, Input, Money, Select, Switch, Textarea, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { addSpFee, endSp, fetchSp, fetchSpSettings, removeSpFee, saveSpSettings } from '@/api';
import { useCan } from '../statements/use-role';
import { BankAccounts } from './bank-accounts';
import { Card, TabbedPage, errorText, useErrorToast } from './common';
import { DataCard } from './data-card';

type Form = z.input<typeof SpSettingsFormSchema>;

const toForm = (s: SpSettings): Form => ({
  invoice_number_pattern: s.invoice_number_pattern, payment_terms_days: s.payment_terms_days, default_income_column: s.default_income_column, template: s.template,
  accent_color: s.accent_color ?? '', document_language: s.document_language, notes: s.notes ?? '', footer: s.footer ?? '', place_of_issue: s.place_of_issue ?? '',
  valid_without_stamp: s.valid_without_stamp, non_vat_note: s.non_vat_note ?? '', treasury_account: s.treasury_account ?? '',
  auto_apply_classes: s.auto_apply_classes as Form['auto_apply_classes'], category_extras: s.category_extras, email_opt_outs: s.email_opt_outs as Form['email_opt_outs'],
});

/** One settings form; every tab edits a slice of it and saves the whole row (optimistic concurrency by `version`). */
function SettingsForm({ spId, settings, part }: { spId: string; settings: SpSettings; part: 'invoicing' | 'automation' | 'notifications' }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const { control, register, handleSubmit, formState: { errors, isDirty } } = useForm<Form>({ resolver: zodResolver(SpSettingsFormSchema), defaultValues: toForm(settings) });
  const save = useMutation({
    mutationFn: (f: Form) => {
      const { treasury_account, ...rest } = f;
      return saveSpSettings(spId, { ...rest, ...(settings.restricted_read_only ? {} : { treasury_account }), expected_version: settings.version });
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId, 'settings'] }); toast.success(t('common.saved')); },
    onError,
  });
  const toggle = (name: 'auto_apply_classes' | 'email_opt_outs', value: string, on: boolean, current: string[]) => (on ? [...current, value] : current.filter((v) => v !== value));
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((f) => save.mutate(f))(e)}>
      {part === 'invoicing' ? (
        <Card title={t('settings.invoicing_title')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('settings.number_pattern')} hint={t('settings.number_pattern_hint')} error={errorText(t, errors.invoice_number_pattern?.message)}><Input {...register('invoice_number_pattern')} /></Field>
            <Field label={t('settings.payment_terms')} error={errorText(t, errors.payment_terms_days?.message)}><Input type="number" min={0} max={365} {...register('payment_terms_days', { valueAsNumber: true })} /></Field>
            <Field label={t('settings.income_column')}>
              <Controller control={control} name="default_income_column" render={({ field }) => <Select value={field.value} onValueChange={field.onChange} options={INCOME_COLUMN_VALUES.map((c) => ({ value: c, label: t(`settings.income_column.${c}` as MessageKey) }))} />} />
            </Field>
            <Field label={t('settings.template')}>
              <Controller control={control} name="template" render={({ field }) => <Select value={field.value} onValueChange={field.onChange} options={INVOICE_TEMPLATES.map((c) => ({ value: c, label: t(`settings.template.${c}` as MessageKey) }))} />} />
            </Field>
            <Field label={t('settings.accent_color')} error={errorText(t, errors.accent_color?.message)}><Input placeholder="#1f6feb" {...register('accent_color')} /></Field>
            <Field label={t('settings.document_language')}>
              <Controller control={control} name="document_language" render={({ field }) => <Select value={field.value} onValueChange={field.onChange} options={LANGUAGES.map((c) => ({ value: c, label: t(`settings.language.${c}` as MessageKey) }))} />} />
            </Field>
            <Field label={t('settings.place_of_issue')}><Input {...register('place_of_issue')} /></Field>
            <Field label={t('settings.non_vat_note')}><Input {...register('non_vat_note')} /></Field>
            <Field label={t('settings.notes')} className="sm:col-span-2"><Textarea rows={2} {...register('notes')} /></Field>
            <Field label={t('settings.footer')} className="sm:col-span-2"><Textarea rows={2} {...register('footer')} /></Field>
          </div>
          <label className="flex items-center gap-2 text-[13.5px]">
            <Controller control={control} name="valid_without_stamp" render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} />} />
            {t('settings.valid_without_stamp')}
          </label>
          <p className="text-[12.5px] text-fg-muted">{t('settings.pdv_status')}</p>
        </Card>
      ) : null}
      {part === 'automation' ? (
        <>
          <Card title={t('settings.treasury_title')} hint={settings.restricted_read_only ? t('settings.restricted_hint') : t('settings.treasury_hint')}>
            <Field label={t('settings.treasury_account')}><Input disabled={settings.restricted_read_only} {...register('treasury_account')} /></Field>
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

function FeeCard({ spId, settings }: { spId: string; settings: SpSettings }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const [from, setFrom] = useState('');
  const [amount, setAmount] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['sp', spId, 'settings'] });
  const add = useMutation({ mutationFn: () => addSpFee(spId, { valid_from: from, amount }), onSuccess: () => { void refresh(); setFrom(''); setAmount(''); toast.success(t('common.saved')); }, onError });
  const remove = useMutation({ mutationFn: (id: string) => removeSpFee(spId, id), onSuccess: () => void refresh(), onError });
  const ro = settings.restricted_read_only;
  return (
    <Card title={t('settings.fee_title')} hint={ro ? t('settings.restricted_hint') : t('settings.fee_hint')}>
      <ul className="divide-y divide-line">
        {settings.fee_schedule.map((f) => (
          <li key={f.id} className="flex items-center justify-between py-2.5 text-[13.5px]">
            <span>{t('settings.fee_from')} <DateText value={f.valid_from} /></span>
            <span className="flex items-center gap-3"><Money amount={f.amount} />{ro ? null : <Button variant="ghost" size="sm" onClick={() => remove.mutate(f.id)}>{t('common.remove')}</Button>}</span>
          </li>
        ))}
      </ul>
      {ro ? null : (
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('settings.fee_from')}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label={t('settings.fee_amount')}><Input value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Button variant="primary" disabled={!from || !amount || add.isPending} onClick={() => add.mutate()}>{t('common.add')}</Button>
        </div>
      )}
    </Card>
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
    { key: 'invoicing', label: 'settings.tab_invoicing' as const, content: form('invoicing') },
    { key: 'bank', label: 'settings.tab_bank' as const, content: <BankAccounts scope={{ kind: 'sp', spId }} readOnly={!can('sp_restricted:write')} /> },
    { key: 'fee', label: 'settings.tab_fee' as const, content: data ? <FeeCard spId={spId} settings={data} /> : null },
    { key: 'automation', label: 'settings.tab_automation' as const, content: form('automation') },
    { key: 'notifications', label: 'settings.tab_notifications' as const, content: form('notifications') },
    { key: 'data', label: 'settings.tab_data' as const, content: <><DataCard scope={{ kind: 'sp', spId }} canExport={can('export:sp')} />{can('lifecycle:sp') ? <EndSpCard spId={spId} /> : null}</> },
  ];
  return <TabbedPage title="settings.sp_title" description="settings.sp_description" tabs={tabs} tab={tab} onTab={onTab} />;
}
