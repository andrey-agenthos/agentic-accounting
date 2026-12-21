import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError } from '@sp/api-client';
import { EmailAliasInputSchema, FirmCreateSchema, MEMBER_ROLES, TeamInviteSchema, type FirmSettings, type MemberRole, type Me } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Banner, Button, Checkbox, Field, Input, Select, Skeleton, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { fetchEmailIntake, fetchFirmSettings, inviteMember, saveFirmSettings, setEmailAlias } from '@/api';
import { createFirm, fetchMe, finishOnboarding, signOut } from '@/api/auth';
import { TabulaLogo } from '@/app/logo';
import { errorText } from '@/shared/error-text';
import { AliasField, suggestionsOf } from '../settings/alias-field';

export const STEPS = ['firm', 'email', 'team'] as const;
type StepKey = (typeof STEPS)[number];
const msg = (t: ReturnType<typeof useT>, m: string | undefined) => (m ? t(m as MessageKey) : undefined);

function Stepper({ step }: { step: number }) {
  const t = useT();
  return (
    <nav aria-label={t('onboarding.title')} className="flex flex-col gap-3">
      <p className="text-[12px] font-medium text-fg-muted">{t('onboarding.step_label', { n: step, total: STEPS.length })}</p>
      <ol className="flex gap-2">
        {STEPS.map((key, i) => {
          const done = i + 1 < step;
          const current = i + 1 === step;
          return (
            <li key={key} aria-current={current ? 'step' : undefined} className="flex flex-1 flex-col gap-1.5">
              <span className={`h-1 rounded-full ${done || current ? 'bg-accent' : 'bg-line'}`} />
              <span className={`flex items-center gap-1 text-[12px] ${current ? 'font-semibold text-fg' : 'text-fg-muted'}`}>
                {done ? <Check className="size-3 text-accent" strokeWidth={3} /> : null}
                {t(`onboarding.step.${key}` as MessageKey)}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function StepFrame({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-[20px] font-semibold tracking-tight">{title}</h2>
        <p className="mt-1 text-[13.5px] text-fg-muted">{hint}</p>
      </div>
      {children}
    </div>
  );
}

// ── Step 1: the firm ──────────────────────────────────────────────────────────────────────────

type FirmForm = z.input<typeof FirmCreateSchema>;
const textOf = (v: string | null | undefined) => v ?? '';

function FirmStep({ me, onDone }: { me: Me; onDone: () => void }) {
  const qc = useQueryClient();
  const hasFirm = !!me.active;
  const settings = useQuery({ queryKey: ['firm', 'settings'], queryFn: fetchFirmSettings, enabled: hasFirm });
  if (hasFirm && settings.isPending) return <Skeleton className="h-72 w-full" />;
  return <FirmFields me={me} existing={settings.data} onDone={async () => { await qc.invalidateQueries({ queryKey: ['firm', 'settings'] }); onDone(); }} />;
}

function FirmFields({ me, existing, onDone }: { me: Me; existing: FirmSettings | undefined; onDone: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { register, control, handleSubmit, setError, formState: { errors } } = useForm<FirmForm>({
    resolver: zodResolver(FirmCreateSchema),
    defaultValues: existing
      ? { name: existing.name, address: textOf(existing.address), city: textOf(existing.city), municipality: textOf(existing.municipality), phone: textOf(existing.phone), email: textOf(existing.email), marketing_consent: false }
      : { name: me.firm_prefill?.name ?? '', address: '', city: me.firm_prefill?.city ?? '', municipality: '', phone: me.firm_prefill?.phone ?? '', email: me.user.email, marketing_consent: false },
  });
  const save = useMutation({
    mutationFn: async (f: FirmForm) => {
      const v = FirmCreateSchema.parse(f);
      if (!existing) return void (await createFirm(v));
      // Coming back to step 1: the firm exists, so this is an edit of the firm settings.
      await saveFirmSettings({
        name: v.name, jib: textOf(existing.jib), address: v.address ?? '', city: v.city ?? '', municipality: v.municipality, email: v.email, phone: v.phone,
        license_number: textOf(existing.license_number), default_fee: existing.default_fee ?? '', fee_due_day: existing.fee_due_day,
        fee_charge_mode: existing.fee_charge_mode, fee_slip_purpose: textOf(existing.fee_slip_purpose), expected_version: existing.version,
      });
    },
    onSuccess: async () => {
      qc.setQueryData(['me'], await fetchMe());
      onDone();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors) for (const [field, key] of Object.entries(e.fieldErrors)) setError(field as keyof FirmForm, { message: key });
      else toast.error(errorText(t, e));
    },
  });
  return (
    <StepFrame title={t('onboarding.firm.title')} hint={t('onboarding.firm.hint')}>
      <form noValidate id="firm-step" className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((f) => save.mutate(f))(e)}>
        <Field label={t('onboarding.firm.name')} error={msg(t, errors.name?.message)}><Input autoComplete="organization" autoFocus {...register('name')} /></Field>
        <Field label={t('onboarding.firm.address')} error={msg(t, errors.address?.message)}><Input autoComplete="street-address" {...register('address')} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('onboarding.firm.city')} error={msg(t, errors.city?.message)}><Input autoComplete="address-level2" {...register('city')} /></Field>
          <Field label={t('onboarding.firm.municipality')} error={msg(t, errors.municipality?.message)}><Input {...register('municipality')} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('onboarding.firm.phone')} error={msg(t, errors.phone?.message)}><Input type="tel" autoComplete="tel" {...register('phone')} /></Field>
          <Field label={t('onboarding.firm.email')} error={msg(t, errors.email?.message)} hint={t('onboarding.firm.email_hint')}><Input type="email" autoComplete="email" {...register('email')} /></Field>
        </div>
        {!existing ? (
          <label className="flex items-center gap-2.5 text-[13px] text-fg-muted">
            <Controller control={control} name="marketing_consent" render={({ field }) => <Checkbox checked={field.value === true} onCheckedChange={(c) => field.onChange(c === true)} />} />
            <span>{t('onboarding.firm.marketing')}</span>
          </label>
        ) : null}
      </form>
      <div className="flex justify-end">
        <Button type="submit" form="firm-step" variant="primary" disabled={save.isPending}>{t('onboarding.next')}</Button>
      </div>
    </StepFrame>
  );
}

// ── Step 2: the email import address ──────────────────────────────────────────────────────────

function EmailStep({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const intake = useQuery({ queryKey: ['firm', 'email-intake'], queryFn: fetchEmailIntake });
  const [saveSuggestions, setSaveSuggestions] = useState<string[]>([]);
  const { register, handleSubmit, setError, setValue, watch, formState: { errors } } = useForm<{ alias: string }>({ resolver: zodResolver(EmailAliasInputSchema), values: { alias: intake.data?.alias ?? '' } });
  const save = useMutation({
    mutationFn: (v: { alias: string }) => (v.alias === intake.data?.alias ? Promise.resolve(intake.data) : setEmailAlias(v.alias)),
    onSuccess: (data) => { qc.setQueryData(['firm', 'email-intake'], data); onDone(); },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors?.['alias']) { setError('alias', { message: e.fieldErrors['alias'] }); setSaveSuggestions(suggestionsOf(e)); }
      else toast.error(errorText(t, e));
    },
  });
  if (intake.isPending) return <Skeleton className="h-56 w-full" />;
  if (intake.isError || !intake.data) return <Banner tone="danger">{t('errors.INTERNAL')}</Banner>;
  const domain = intake.data.address.split('@')[1] ?? '';
  return (
    <StepFrame title={t('onboarding.email.title')} hint={t('onboarding.email.hint')}>
      <form noValidate id="email-step" className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((v) => save.mutate(v))(e)}>
        <AliasField
          label={t('onboarding.email.alias')} value={watch('alias') ?? ''} current={intake.data.alias} domain={domain}
          error={msg(t, errors.alias?.message)} saveSuggestions={saveSuggestions}
          onPick={(a) => { setValue('alias', a, { shouldValidate: true }); setSaveSuggestions([]); }}
          inputProps={{ autoFocus: true, ...register('alias') }}
        />
        <p className="text-[12.5px] text-fg-muted">{t('onboarding.email.senders_hint')}</p>
      </form>
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>{t('onboarding.back')}</Button>
        <Button type="submit" form="email-step" variant="primary" disabled={save.isPending}>{t('onboarding.next')}</Button>
      </div>
    </StepFrame>
  );
}

// ── Step 3: the team (optional) ───────────────────────────────────────────────────────────────

type TeamForm = z.infer<typeof TeamInviteSchema>;

function TeamStep({ onBack, onFinish, finishing }: { onBack: () => void; onFinish: () => void; finishing: boolean }) {
  const t = useT();
  const [sent, setSent] = useState<Array<{ email: string; role: MemberRole }>>([]);
  const { control, handleSubmit, reset, setError, formState: { errors } } = useForm<TeamForm>({ resolver: zodResolver(TeamInviteSchema), defaultValues: { email: '', role: 'ACCOUNTANT' } });
  const invite = useMutation({
    mutationFn: (f: TeamForm) => inviteMember(f.email, f.role),
    onSuccess: (_row, f) => { setSent((s) => [...s, { email: f.email.toLowerCase(), role: f.role }]); reset({ email: '', role: f.role }); toast.success(t('team.invited')); },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'ALREADY_MEMBER') setError('email', { message: e.messageKey });
      else toast.error(errorText(t, e));
    },
  });
  const options = MEMBER_ROLES.map((r) => ({ value: r, label: t(`role.${r}` as MessageKey) }));
  return (
    <StepFrame title={t('onboarding.team.title')} hint={t('onboarding.team.hint')}>
      <form noValidate className="grid gap-3 sm:grid-cols-[1fr_180px_auto] sm:items-end" onSubmit={(e) => void handleSubmit((f) => invite.mutate(f))(e)}>
        <Field label={t('invite_form.email')} error={msg(t, errors.email?.message)}>
          <Controller control={control} name="email" render={({ field }) => <Input type="email" autoFocus value={field.value} onChange={field.onChange} onBlur={field.onBlur} ref={field.ref} name={field.name} />} />
        </Field>
        <Field label={t('invite_form.role')}>
          <Controller control={control} name="role" render={({ field }) => <Select value={field.value} onValueChange={(v) => field.onChange(v as MemberRole)} options={options} />} />
        </Field>
        <Button type="submit" variant="secondary" disabled={invite.isPending}>{t('invite_form.submit')}</Button>
      </form>
      <div className="flex flex-col gap-1.5">
        <p className="text-[12px] font-medium text-fg-muted">{t('onboarding.team.invited')}</p>
        {sent.length === 0
          ? <p className="text-[13px] text-fg-faint">{t('onboarding.team.none')}</p>
          : <ul className="flex flex-col gap-1 text-[13.5px]">{sent.map((s) => <li key={s.email} className="flex justify-between"><span>{s.email}</span><span className="text-fg-muted">{t(`role.${s.role}` as MessageKey)}</span></li>)}</ul>}
      </div>
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>{t('onboarding.back')}</Button>
        <Button variant="primary" disabled={finishing} onClick={onFinish}>{sent.length === 0 ? t('onboarding.skip') : t('onboarding.finish')}</Button>
      </div>
    </StepFrame>
  );
}

// ── The page ─────────────────────────────────────────────────────────────────────────────────

/** The firm wizard (business 05 §5.1.3): outside the shell because there is no firm behind it yet. The step lives in `?step=`. */
export function OnboardingPage({ step }: { step: number }) {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: me } = useQuery({ queryKey: ['me'], queryFn: fetchMe, staleTime: Infinity });
  const finish = useMutation({
    mutationFn: finishOnboarding,
    onSuccess: async () => {
      qc.setQueryData(['me'], await fetchMe());
      await navigate({ to: '/', replace: true });
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  if (!me) return null;
  // Nothing exists before step 1 is saved, so a later step in the URL falls back to it.
  const current = me.active ? Math.min(Math.max(step, 1), STEPS.length) : 1;
  const go = (n: number) => void navigate({ to: '/onboarding', search: { step: n } });
  const invitation = me.pending_invitations[0];
  const key: StepKey = STEPS[current - 1]!;
  return (
    <main className="min-h-dvh bg-bg">
      <header className="flex items-center justify-between border-b border-line bg-surface px-6 py-3">
        <TabulaLogo className="h-7 w-auto text-fg" label={t('app.name')} />
        <Button variant="ghost" size="sm" onClick={() => void signOut().then(() => { qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' }); qc.setQueryData(['me'], null); })}>{t('login.sign_out')}</Button>
      </header>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-10">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight">{t('onboarding.title')}</h1>
          <p className="mt-1.5 text-[14px] text-fg-muted">{t('onboarding.hint')}</p>
        </div>
        {invitation && !me.active ? <Banner tone="warning">{t('onboarding.invitation_notice', { firm: invitation.firm_name })}</Banner> : null}
        <Stepper step={current} />
        <div className="rounded-lg border border-line bg-surface p-6 shadow-pop">
          {key === 'firm' ? <FirmStep me={me} onDone={() => go(2)} /> : null}
          {key === 'email' ? <EmailStep onBack={() => go(1)} onDone={() => go(3)} /> : null}
          {key === 'team' ? <TeamStep onBack={() => go(2)} onFinish={() => finish.mutate()} finishing={finish.isPending} /> : null}
        </div>
      </div>
    </main>
  );
}
