import { zodResolver } from '@hookform/resolvers/zod';
import { FEE_CHARGE_MODES, FirmSettingsFormSchema, type FirmSettings } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Field, Input, Select, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { fetchFirmSettings, saveFirmSettings } from '@/api';
import { useCan } from '../statements/use-role';
import { BankAccounts } from './bank-accounts';
import { BillingTab } from './billing-tab';
import { Card, TabbedPage, fieldError, useErrorToast } from './common';
import { CloseFirmCard } from './close-firm-card';
import { DataCard } from './data-card';

type Form = z.input<typeof FirmSettingsFormSchema>;

const toForm = (s: FirmSettings): Form => ({
  name: s.name, jib: s.jib ?? '', address: s.address ?? '', city: s.city ?? '', municipality: s.municipality ?? '', email: s.email ?? '', phone: s.phone ?? '',
  license_number: s.license_number ?? '', default_fee: s.default_fee ?? '', fee_due_day: s.fee_due_day, fee_charge_mode: s.fee_charge_mode, fee_slip_purpose: s.fee_slip_purpose ?? '',
});

function ProfileForm({ settings, readOnly }: { settings: FirmSettings; readOnly: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const { control, register, handleSubmit, formState: { errors, isDirty } } = useForm<Form>({ resolver: zodResolver(FirmSettingsFormSchema), defaultValues: toForm(settings) });
  const save = useMutation({
    mutationFn: (f: Form) => saveFirmSettings({ ...f, expected_version: settings.version }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['firm', 'settings'] }); toast.success(t('common.saved')); },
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
      </Card>
      {readOnly ? <p className="text-[13px] text-fg-muted">{t('settings.owner_only')}</p> : <div><Button type="submit" variant="primary" disabled={!isDirty || save.isPending}>{t('common.save')}</Button></div>}
    </form>
  );
}

export function FirmSettingsPage({ tab, onTab }: { tab: string | undefined; onTab: (tab: string) => void }) {
  const can = useCan();
  const { data } = useQuery({ queryKey: ['firm', 'settings'], queryFn: fetchFirmSettings });
  const owner = can('firm_settings:write');
  const tabs = [
    { key: 'profile', label: 'settings.tab_firm' as const, content: data ? <ProfileForm key={data.version} settings={data} readOnly={!owner} /> : null },
    { key: 'bank', label: 'settings.tab_bank' as const, content: <BankAccounts scope={{ kind: 'firm' }} readOnly={!owner} /> },
    ...(can('billing:manage') ? [{ key: 'billing', label: 'settings.tab_billing' as const, content: <BillingTab canManage /> }] : []),
    ...(can('export:firm') ? [{ key: 'data', label: 'settings.tab_data' as const, content: <><DataCard scope={{ kind: 'firm' }} canExport /><CloseFirmCard firmName={data?.name ?? ''} closedAt={data?.closed_at ?? null} /></> }] : []),
  ];
  return <TabbedPage title="settings.firm_title" description="settings.firm_description" tabs={tabs} tab={tab} onTab={onTab} />;
}
