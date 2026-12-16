import { zodResolver } from '@hookform/resolvers/zod';
import { AccountUpdateSchema, DELETE_CONFIRMATION, THEMES, UI_LANGUAGES, type Account } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useI18n, useT } from '@sp/messages/react';
import { Button, ConfirmDialog, Field, Input, Select, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { deleteAccount, exportAccount, fetchAccount, saveAccount, saveAccountPreferences } from '@/api';
import { signOut } from '@/api/auth';
import { Card, TabbedPage, downloadFile, fieldError, trimOrNull, useErrorToast } from './common';
import { ConnectedAppsCard } from './connected-apps';

type Form = z.input<typeof AccountUpdateSchema>;

function ProfileCard({ account }: { account: Account }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const { register, handleSubmit, formState: { errors, isDirty } } = useForm<Form>({ resolver: zodResolver(AccountUpdateSchema), defaultValues: { name: account.name, phone: account.phone ?? '' } });
  const save = useMutation({
    mutationFn: (f: Form) => saveAccount({ ...(f.name ? { name: f.name } : {}), phone: trimOrNull(f.phone) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['account'] }); void qc.invalidateQueries({ queryKey: ['me'] }); toast.success(t('common.saved')); },
    onError,
  });
  return (
    <form noValidate onSubmit={(e) => void handleSubmit((f) => save.mutate(f))(e)}>
      <Card title={t('account.profile')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('account.name')} error={fieldError(t, errors.name?.message)}><Input {...register('name')} /></Field>
          <Field label={t('account.email')} hint={t('account.email_hint')}><Input value={account.email} disabled readOnly /></Field>
          <Field label={t('account.phone')}><Input {...register('phone')} /></Field>
        </div>
        <div><Button type="submit" variant="primary" disabled={!isDirty || save.isPending}>{t('common.save')}</Button></div>
      </Card>
    </form>
  );
}

function PreferencesCard({ account }: { account: Account }) {
  const t = useT();
  const { setLocale } = useI18n();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const save = useMutation({
    mutationFn: (p: { language: Account['language']; theme: Account['theme'] }) => saveAccountPreferences(p),
    onSuccess: (a) => { setLocale(a.language); void qc.invalidateQueries({ queryKey: ['account'] }); toast.success(t('common.saved')); },
    onError,
  });
  return (
    <Card title={t('account.preferences')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('account.language')}>
          <Select value={account.language} onValueChange={(v) => save.mutate({ language: v as Account['language'], theme: account.theme })} options={UI_LANGUAGES.map((l) => ({ value: l, label: t(`shell.language_${l}` as MessageKey) }))} />
        </Field>
        <Field label={t('account.theme')}>
          <Select value={account.theme} onValueChange={(v) => save.mutate({ language: account.language, theme: v as Account['theme'] })} options={THEMES.map((l) => ({ value: l, label: t(`account.theme.${l}` as MessageKey) }))} />
        </Field>
      </div>
    </Card>
  );
}

function DataCard({ account }: { account: Account }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const exp = useMutation({
    mutationFn: exportAccount,
    onSuccess: (data) => downloadFile(`my-data-${account.id}.json`, JSON.stringify(data, null, 2), 'application/json'),
    onError,
  });
  const del = useMutation({
    mutationFn: () => deleteAccount(DELETE_CONFIRMATION),
    onSuccess: () => { toast.success(t('account.deleted')); void signOut().then(() => { qc.clear(); qc.setQueryData(['me'], null); }); },
    onError: (e) => { setOpen(false); onError(e); },
  });
  return (
    <>
      <Card title={t('account.my_data')} hint={t('account.my_data_hint')}>
        <div><Button disabled={exp.isPending} onClick={() => exp.mutate()}>{t('account.download')}</Button></div>
      </Card>
      <Card title={t('account.delete_title')} hint={t('account.delete_hint')}>
        <div><Button variant="danger" onClick={() => setOpen(true)}>{t('account.delete_action')}</Button></div>
      </Card>
      <ConfirmDialog
        open={open} onOpenChange={setOpen} destructive pending={del.isPending || typed !== DELETE_CONFIRMATION}
        title={t('account.delete_title')}
        description={<span className="flex flex-col gap-3"><span>{t('account.delete_body', { phrase: DELETE_CONFIRMATION })}</span><Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={t('account.delete_phrase')} /></span>}
        confirmLabel={t('account.delete_action')} cancelLabel={t('common.cancel')} onConfirm={() => del.mutate()}
      />
    </>
  );
}

export function AccountPage({ tab, onTab }: { tab: string | undefined; onTab: (tab: string) => void }) {
  const { data } = useQuery({ queryKey: ['account'], queryFn: fetchAccount });
  const tabs = data ? [
    { key: 'profile', label: 'account.tab_profile' as const, content: <ProfileCard key={data.name + data.phone} account={data} /> },
    { key: 'preferences', label: 'account.tab_preferences' as const, content: <PreferencesCard account={data} /> },
    { key: 'data', label: 'account.tab_data' as const, content: <DataCard account={data} /> },
    { key: 'apps', label: 'account.tab_apps' as const, content: <ConnectedAppsCard /> },
  ] : [{ key: 'profile', label: 'account.tab_profile' as const, content: null }];
  return <TabbedPage title="account.title" tabs={tabs} tab={tab} onTab={onTab} />;
}
