import { zodResolver } from '@hookform/resolvers/zod';
import { FEE_CHARGE_MODES, FirmSettingsFormSchema, INCOME_BOOK_VERSIONS, type FirmSettings } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Field, Input, RadioCard, RadioGroup, Select, Switch, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { fetchFirmSettings, saveFirmSettings } from '@/api';
import { useCan } from '../statements/use-role';
import { BankAccounts } from './bank-accounts';
import { BillingTab } from './billing-tab';
import { Card, SettingsSection, fieldError, useErrorToast } from './common';
import { CloseFirmCard } from './close-firm-card';
import { DataCard } from './data-card';
import { LogoField } from './logo-field';

type Form = z.input<typeof FirmSettingsFormSchema>;

const toForm = (s: FirmSettings): Form => ({
  name: s.name, jib: s.jib ?? '', address: s.address ?? '', city: s.city ?? '', municipality: s.municipality ?? '', email: s.email ?? '', phone: s.phone ?? '',
  license_number: s.license_number ?? '', logo: s.logo ?? '', default_fee: s.default_fee ?? '', fee_due_day: s.fee_due_day, fee_charge_mode: s.fee_charge_mode, fee_slip_purpose: s.fee_slip_purpose ?? '',
  income_book_version: s.income_book_version, fees_accountants_see_collection: s.fees_accountants_see_collection,
});

function ProfileForm({ settings, readOnly }: { settings: FirmSettings; readOnly: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const { control, register, handleSubmit, setValue, setError, formState: { errors, isDirty } } = useForm<Form>({ resolver: zodResolver(FirmSettingsFormSchema), defaultValues: toForm(settings) });
  const save = useMutation({
    mutationFn: (f: Form) => saveFirmSettings({ ...f, expected_version: settings.version }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['firm', 'settings'] });
      // The income book layout travels with each SP's income summary.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'sp' && q.queryKey[2] === 'income-summary' });
      toast.success(t('common.saved'));
    },
    onError,
  });
  const text = (name: keyof Form, label: MessageKey) => (
    <Field label={t(label)} error={fieldError(t, errors[name]?.message as string | undefined)}><Input disabled={readOnly} {...register(name as 'name')} /></Field>
  );
  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((f) => save.mutate(f))(e)}>
      <Card title={t('settings.firm_profile')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {text('name', 'settings.firm_name')}
          {text('jib', 'settings.firm_jib')}
          {text('address', 'settings.address')}
          {text('city', 'settings.city')}
          {text('municipality', 'settings.municipality')}
          {text('email', 'settings.email')}
          {text('phone', 'settings.phone')}
          {text('license_number', 'settings.license_number')}
        </div>
        {/* Heads the emails the firm sends to its SPs (obligations, invitations); Tabula's logo while none is set. */}
        <Controller control={control} name="logo" render={({ field }) => (
          <LogoField
            value={field.value ?? ''}
            onChange={(v) => setValue('logo', v, { shouldDirty: true, shouldValidate: true })}
            onInvalid={() => setError('logo', { message: 'settings.err_logo' })}
            error={fieldError(t, errors.logo?.message)}
            hint="settings.firm_logo_hint"
            disabled={readOnly}
          />
        )} />
      </Card>
      <Card title={t('settings.fee_defaults')} hint={t('settings.fee_defaults_hint')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {text('default_fee', 'settings.default_fee')}
          <Field label={t('settings.fee_due_day')} error={fieldError(t, errors.fee_due_day?.message)}>
            <Input type="number" min={1} max={28} disabled={readOnly} {...register('fee_due_day', { valueAsNumber: true })} />
          </Field>
          <Field label={t('settings.fee_charge_mode')}>
            <Controller control={control} name="fee_charge_mode" render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange} options={FEE_CHARGE_MODES.map((m) => ({ value: m, label: t(`settings.fee_mode.${m}` as MessageKey) }))} />
            )} />
          </Field>
          {text('fee_slip_purpose', 'settings.fee_slip_purpose')}
        </div>
        {/* Business 29.3, Q-FC-01: Naplata is the owner's; accountants see it, for their own entrepreneurs, only when this is on. */}
        <label className="mt-4 flex items-start gap-2.5 text-[13.5px]">
          <Controller control={control} name="fees_accountants_see_collection" render={({ field }) => (
            <Switch checked={!!field.value} disabled={readOnly} onCheckedChange={field.onChange} className="mt-0.5" />
          )} />
          <span>
            <span className="block">{t('settings.fees_accountants_see_collection')}</span>
            <span className="block text-[12.5px] text-fg-muted">{t('settings.fees_accountants_see_collection_hint')}</span>
          </span>
        </label>
      </Card>
      {/* Business 26.3: the one switch between the two income book layouts; the data never changes. */}
      <Card title={t('books.title')} hint={t('books.hint')}>
        <Field label={t('books.income_version')}>
          <Controller control={control} name="income_book_version" render={({ field }) => (
            <RadioGroup value={field.value} onValueChange={field.onChange} disabled={readOnly} aria-label={t('books.income_version')} className="grid gap-3 sm:grid-cols-2">
              {INCOME_BOOK_VERSIONS.map((v) => (
                <RadioCard key={v} value={v} className="p-3">
                  <span className="text-[13.5px] font-semibold">{t(v === 'V1' ? 'books.income_v1' : 'books.income_v2')}</span>
                  <span className="text-[12.5px] text-fg-muted">{t(v === 'V1' ? 'books.income_v1_hint' : 'books.income_v2_hint')}</span>
                </RadioCard>
              ))}
            </RadioGroup>
          )} />
        </Field>
      </Card>
      {readOnly ? <p className="text-[13px] text-fg-muted">{t('settings.owner_only')}</p> : <div><Button type="submit" variant="primary" disabled={!isDirty || save.isPending}>{t('common.save')}</Button></div>}
    </form>
  );
}

function useFirmSettings() {
  return useQuery({ queryKey: ['firm', 'settings'], queryFn: fetchFirmSettings }).data;
}

/** Settings → Firm: the firm profile and the default fee data. */
export function FirmProfileSection() {
  const can = useCan();
  const data = useFirmSettings();
  return (
    <SettingsSection title="settings.tab_firm" description="settings.section_firm_hint">
      {data ? <ProfileForm key={data.version} settings={data} readOnly={!can('firm_settings:write')} /> : null}
    </SettingsSection>
  );
}

export function FirmBankSection() {
  const can = useCan();
  return (
    <SettingsSection title="settings.tab_bank">
      <BankAccounts scope={{ kind: 'firm' }} readOnly={!can('firm_settings:write')} />
    </SettingsSection>
  );
}

export function FirmSubscriptionSection() {
  return (
    <SettingsSection title="settings.tab_billing" description="settings.section_billing_hint">
      <BillingTab canManage />
    </SettingsSection>
  );
}

/** Settings → Advanced: "download my data" and closing the firm. */
export function FirmAdvancedSection() {
  const data = useFirmSettings();
  return (
    <SettingsSection title="settings.tab_advanced" description="settings.section_advanced_hint">
      <DataCard scope={{ kind: 'firm' }} canExport />
      <CloseFirmCard firmName={data?.name ?? ''} closedAt={data?.closed_at ?? null} />
    </SettingsSection>
  );
}
