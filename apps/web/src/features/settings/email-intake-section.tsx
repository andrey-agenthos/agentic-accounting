import { zodResolver } from '@hookform/resolvers/zod';
import { EmailAliasInputSchema, EmailSenderInputSchema, SENDER_KINDS, type EmailIntake, type EmailSender, type SenderKind } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, Dialog, DialogContent, Field, Input, RadioGroup, RadioItem, Select, StatusBadge, Switch, toast, type StatusTone } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Copy, Inbox, Mail, Trash2 } from 'lucide-react';
import { useEmailWaiting } from '../email-inbox/use-email-waiting';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { addEmailSender, fetchEmailIntake, listSps, removeEmailSender, setEmailAlias, updateEmailIntake } from '@/api';
import { useCan } from '../statements/use-role';
import { AliasField, suggestionsOf } from './alias-field';
import { Card, SettingsSection, fieldError, useErrorToast } from './common';

const NONE = '__none';
const QUERY_KEY = ['firm', 'email-intake'];
const TONE: Record<EmailIntake['state'], StatusTone> = { NOT_READY: 'warning', WAITING: 'info', ACTIVE: 'success', PAUSED: 'muted' };

/** The query every consumer of the email import state shares (this page, the overview banner). */
export function useEmailIntake(enabled = true) {
  return useQuery({ queryKey: QUERY_KEY, queryFn: fetchEmailIntake, enabled });
}

/** A mutation that returns the new state of the intake and puts it in the cache. */
function useIntakeMutation<V>(fn: (v: V) => Promise<EmailIntake>, done?: MessageKey) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => { qc.setQueryData(QUERY_KEY, data); if (done) toast.success(t(done)); },
    onError,
  });
}

function StatusCard({ intake }: { intake: EmailIntake }) {
  const t = useT();
  return (
    <Card title={t('email_intake.status_title')} actions={<StatusBadge tone={TONE[intake.state]}>{t(`email_intake.state.${intake.state}` as MessageKey)}</StatusBadge>}>
      <p className="text-[13.5px]">{t(`email_intake.state_desc.${intake.state}` as MessageKey)}</p>
      {intake.missing.length > 0 ? (
        <ul className="flex flex-col gap-1.5 text-[13px] text-fg-muted">
          {intake.missing.map((m) => <li key={m} className="flex gap-2"><span aria-hidden>•</span><span>{t(`email_intake.missing.${m}` as MessageKey)}</span></li>)}
        </ul>
      ) : null}
      <p className="text-[12.5px] text-fg-muted">
        {t('email_intake.last_received')}: {intake.last_received_at ? <DateText value={intake.last_received_at} /> : t('email_intake.never_received')}
      </p>
    </Card>
  );
}

function ChangeAliasDialog({ intake, open, onOpenChange }: { intake: EmailIntake; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const domain = intake.address.split('@')[1] ?? '';
  const [saveSuggestions, setSaveSuggestions] = useState<string[]>([]);
  const { register, handleSubmit, reset, setError, setValue, watch, formState: { errors } } = useForm<{ alias: string }>({
    resolver: zodResolver(EmailAliasInputSchema), values: { alias: intake.alias },
  });
  const change = useIntakeMutation((v: { alias: string }) => setEmailAlias(v.alias), 'email_intake.replaced');
  const submit = handleSubmit((v) => change.mutate(v, {
    onSuccess: () => { reset(); setSaveSuggestions([]); onOpenChange(false); },
    onError: (e) => { const m = (e as { fieldErrors?: Record<string, string> }).fieldErrors?.alias; if (m) setError('alias', { message: m }); setSaveSuggestions(suggestionsOf(e)); },
  }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('email_intake.replace_title')}
        footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button><Button variant="primary" disabled={change.isPending} onClick={() => void submit()}>{t('email_intake.replace')}</Button></>}
      >
        <form noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <p className="text-[13.5px] text-fg-muted">{t('email_intake.replace_body')}</p>
          <AliasField
            label={t('email_intake.alias')} value={watch('alias') ?? ''} current={intake.alias} domain={domain}
            error={fieldError(t, errors.alias?.message)} saveSuggestions={saveSuggestions}
            onPick={(a) => { setValue('alias', a, { shouldValidate: true }); setSaveSuggestions([]); }}
            inputProps={register('alias')}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AddressCard({ intake, canManage }: { intake: EmailIntake; canManage: boolean }) {
  const t = useT();
  const [changing, setChanging] = useState(false);
  const copy = () => { void navigator.clipboard?.writeText(intake.address).then(() => toast.success(t('email_intake.copied'))); };
  return (
    <Card title={t('email_intake.address_title')} hint={t('email_intake.address_hint')}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 basis-[16rem] items-center gap-2 rounded-md border border-line bg-canvas px-3 py-2">
          <Mail className="size-4 shrink-0 text-fg-muted" aria-hidden />
          <span className="min-w-0 flex-1 break-all font-mono text-[13px]" data-testid="email-intake-address">{intake.address}</span>
        </div>
        <Button variant="secondary" onClick={copy}><Copy className="size-4" aria-hidden />{t('email_intake.copy')}</Button>
        {canManage ? <Button variant="secondary" onClick={() => setChanging(true)}>{t('email_intake.replace')}</Button> : null}
      </div>
      {canManage ? <ChangeAliasDialog intake={intake} open={changing} onOpenChange={setChanging} /> : null}
    </Card>
  );
}

type SenderForm = z.input<typeof EmailSenderInputSchema>;

function AddSenderDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const sps = useQuery({ queryKey: ['sps', 'options'], queryFn: () => listSps({ first: 200, sort: [{ field: 'name', direction: 'asc' }] }), enabled: open });
  const { control, register, handleSubmit, reset, setError, watch, formState: { errors } } = useForm<SenderForm>({
    resolver: zodResolver(EmailSenderInputSchema), defaultValues: { kind: 'EMAIL', value: '', sp_id: null },
  });
  const kind = watch('kind');
  const add = useIntakeMutation((v: SenderForm) => addEmailSender(v), 'email_intake.sender_added');
  const submit = handleSubmit((v) => add.mutate(v, {
    onSuccess: () => { reset(); onOpenChange(false); },
    onError: (e) => { const m = (e as { fieldErrors?: Record<string, string> }).fieldErrors?.value; if (m) setError('value', { message: m }); },
  }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('email_intake.add_title')}
        footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button><Button variant="primary" disabled={add.isPending} onClick={() => void submit()}>{t('email_intake.add_sender')}</Button></>}
      >
        <form noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <Field label={t('email_intake.kind')}>
            <Controller control={control} name="kind" render={({ field }) => (
              <RadioGroup value={field.value} onValueChange={field.onChange} className="flex flex-col gap-2">
                {SENDER_KINDS.map((k) => (
                  <label key={k} className="flex items-center gap-2 text-[13.5px]"><RadioItem value={k} />{t(`email_intake.kind.${k}` as MessageKey)}</label>
                ))}
              </RadioGroup>
            )} />
          </Field>
          <Field label={t('email_intake.value')} hint={t('email_intake.value_hint')} error={fieldError(t, errors.value?.message)}>
            <Input autoComplete="off" {...register('value')} />
          </Field>
          {kind === 'BLOCK' ? null : (
            <Field label={t('email_intake.sp')}>
              <Controller control={control} name="sp_id" render={({ field }) => (
                <Select
                  value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                  options={[{ value: NONE, label: t('email_intake.sp_none') }, ...(sps.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))]}
                />
              )} />
            </Field>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SendersCard({ intake, canManage }: { intake: EmailIntake; canManage: boolean }) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<EmailSender | null>(null);
  const remove = useIntakeMutation((id: string) => removeEmailSender(id), 'email_intake.sender_removed');
  const chipTone = (k: SenderKind): StatusTone => (k === 'BLOCK' ? 'danger' : 'success');
  return (
    <Card
      title={t('email_intake.senders_title')} hint={t('email_intake.senders_hint')}
      actions={canManage ? <Button variant="primary" onClick={() => setAdding(true)}>{t('email_intake.add_sender')}</Button> : undefined}
    >
      {intake.senders.length === 0 ? <p className="text-[13.5px] text-fg-muted">{t('email_intake.no_senders')}</p> : (
        <ul className="flex flex-col divide-y divide-line">
          {intake.senders.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-medium">{s.value}</div>
                {s.sp_name ? <div className="truncate text-[12.5px] text-fg-muted">{s.sp_name}</div> : null}
              </div>
              <StatusBadge tone={chipTone(s.kind)}>{t(`email_intake.chip.${s.kind}` as MessageKey)}</StatusBadge>
              {canManage ? <Button variant="ghost" size="icon" aria-label={t('email_intake.remove')} onClick={() => setRemoving(s)}><Trash2 className="size-4" aria-hidden /></Button> : null}
            </li>
          ))}
        </ul>
      )}
      <AddSenderDialog open={adding} onOpenChange={setAdding} />
      <ConfirmDialog
        open={removing !== null} onOpenChange={(o) => { if (!o) setRemoving(null); }} destructive pending={remove.isPending}
        title={t('email_intake.remove_title')} description={t('email_intake.remove_body', { value: removing?.value ?? '' })}
        confirmLabel={t('email_intake.remove')} cancelLabel={t('common.cancel')}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
    </Card>
  );
}

function SwitchesCard({ intake }: { intake: EmailIntake }) {
  const t = useT();
  const update = useIntakeMutation((v: { auto_scan?: boolean; paused?: boolean }) => updateEmailIntake(v));
  const row = (id: string, label: MessageKey, hint: MessageKey, checked: boolean, onChange: (v: boolean) => void) => (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-[13.5px] font-medium">{t(label)}</label>
        <p className="text-[12.5px] text-fg-muted">{t(hint)}</p>
      </div>
      <Switch id={id} checked={checked} disabled={update.isPending} onCheckedChange={onChange} />
    </div>
  );
  return (
    <Card title={t('email_intake.switches_title')}>
      {row('email-auto-scan', 'email_intake.auto_scan', 'email_intake.auto_scan_hint', intake.auto_scan, (v) => update.mutate({ auto_scan: v }))}
      {row('email-paused', 'email_intake.paused', 'email_intake.paused_hint', intake.paused, (v) => update.mutate({ paused: v }))}
    </Card>
  );
}

/** Settings → Email import: the firm address, verified senders and the owner's switches, with the state of the whole set-up on top. */
/** The way to the held mail until the "Waiting for you" hub mounts the list as a tab. */
function HeldMailCard() {
  const t = useT();
  const held = useEmailWaiting();
  return (
    <Card title={t('email_messages.title')} hint={t('email_messages.settings_hint')}>
      <Link to="/email-inbox" search={{ tab: 'HELD' }} className="inline-flex items-center gap-2 text-[13.5px] font-medium text-accent">
        <Inbox className="size-4" />{t('email_messages.settings_link', { count: held })}
      </Link>
    </Card>
  );
}

export function EmailIntakeSection() {
  const can = useCan();
  const { data } = useEmailIntake();
  return (
    <SettingsSection title="settings.tab_email_import" description="settings.section_email_hint">
      {data ? (
        <>
          <StatusCard intake={data} />
          {can('email_messages:read') ? <HeldMailCard /> : null}
          <AddressCard intake={data} canManage={can('email_intake:manage')} />
          <SendersCard intake={data} canManage={can('email_senders:manage')} />
          {can('email_intake:manage') ? <SwitchesCard intake={data} /> : null}
        </>
      ) : null}
    </SettingsSection>
  );
}
