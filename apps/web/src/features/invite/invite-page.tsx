import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError } from '@sp/api-client';
import { InvitationAcceptSchema, type InvitationPreview } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DateText, Field, Input, Skeleton } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { acceptInvitation, acceptInvitationSignedIn, previewInvitation } from '@/api';
import { fetchMe, signIn } from '@/api/auth';
import { TabulaLogo } from '@/app/logo';

const NewAccountSchema = InvitationAcceptSchema.omit({ token: true });
type NewAccount = z.infer<typeof NewAccountSchema>;

function Card({ children }: { children: React.ReactNode }) {
  const t = useT();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-bg p-4">
      <TabulaLogo className="h-8 w-auto text-fg" label={t('app.name')} />
      <div className="flex w-full max-w-sm flex-col gap-4 rounded-lg border border-line bg-surface p-6 shadow-pop">{children}</div>
    </main>
  );
}

/** Lands the new user in the right place: an SP owner in their own workspace, everyone else in the firm. */
function useFinish() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    const me = await fetchMe();
    qc.setQueryData(['me'], me);
    const spId = me?.active?.sp_id;
    if (spId) await navigate({ to: '/sp/$spId/$section', params: { spId, section: 'dashboard' } });
    else await navigate({ to: '/overview', search: {} });
  };
}

function NewAccountForm({ token, preview }: { token: string; preview: InvitationPreview }) {
  const t = useT();
  const finish = useFinish();
  const { register, handleSubmit, formState: { errors } } = useForm<NewAccount>({ resolver: zodResolver(NewAccountSchema), defaultValues: { name: '', password: '' } });
  const accept = useMutation({
    mutationFn: async (f: NewAccount) => { await acceptInvitation({ token, ...f }); await signIn(preview.email, f.password); },
    onSuccess: finish,
  });
  const error = accept.error instanceof ApiError ? (accept.error.messageKey as MessageKey) : accept.isError ? 'errors.INTERNAL' : undefined;
  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((f) => accept.mutate(f))(e)}>
      <Field label={t('login.email')}><Input value={preview.email} readOnly disabled /></Field>
      <Field label={t('invite.name')} error={errors.name?.message ? t(errors.name.message as MessageKey) : undefined}><Input autoComplete="name" autoFocus {...register('name')} /></Field>
      <Field label={t('invite.password')} hint={t('invite.password_hint')} error={errors.password?.message ? t(errors.password.message as MessageKey) : error ? t(error) : undefined}>
        <Input type="password" autoComplete="new-password" {...register('password')} />
      </Field>
      <Button type="submit" variant="primary" disabled={accept.isPending}>{t('invite.accept_new')}</Button>
    </form>
  );
}

function ExistingAccount({ token, preview }: { token: string; preview: InvitationPreview }) {
  const t = useT();
  const finish = useFinish();
  const { data: me } = useQuery({ queryKey: ['me'], queryFn: fetchMe, staleTime: Infinity });
  const signedIn = me?.user.email.toLowerCase() === preview.email;
  const { register, handleSubmit } = useForm<{ password: string }>({ defaultValues: { password: '' } });
  const accept = useMutation({ mutationFn: () => acceptInvitationSignedIn(token), onSuccess: finish });
  const login = useMutation({
    mutationFn: async (f: { password: string }) => { await signIn(preview.email, f.password); await acceptInvitationSignedIn(token); },
    onSuccess: finish,
  });
  const failure = (accept.error ?? login.error) as unknown;
  const error = failure instanceof ApiError ? (failure.messageKey as MessageKey) : failure ? 'errors.INTERNAL' : undefined;
  if (signedIn) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-fg-muted">{t('invite.signed_as', { email: preview.email })}</p>
        {error ? <p className="text-[12px] text-danger">{t(error)}</p> : null}
        <Button variant="primary" disabled={accept.isPending} onClick={() => accept.mutate()}>{t('invite.accept')}</Button>
      </div>
    );
  }
  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((f) => login.mutate(f))(e)}>
      <p className="text-[13px] text-fg-muted">{t('invite.signin_hint')}</p>
      <Field label={t('login.email')}><Input value={preview.email} readOnly disabled /></Field>
      <Field label={t('login.password')} error={error ? t(error) : undefined}><Input type="password" autoComplete="current-password" autoFocus {...register('password')} /></Field>
      <Button type="submit" variant="primary" disabled={login.isPending}>{t('invite.accept')}</Button>
    </form>
  );
}

export function InvitePage({ token }: { token: string | undefined }) {
  const t = useT();
  const { data, isPending, isError } = useQuery({ queryKey: ['invite', token], queryFn: () => previewInvitation(token!), enabled: !!token, retry: false });
  if (token && isPending) return <Card><Skeleton className="h-40 w-full" /></Card>;
  if (!token || isError || !data) {
    return (
      <Card>
        <h1 className="text-[18px] font-semibold">{t('invite.invalid_title')}</h1>
        <p className="text-[13px] text-fg-muted">{t('invite.invalid_body')}</p>
        <Button variant="secondary" onClick={() => { window.location.assign('/'); }}>{t('invite.go_app')}</Button>
      </Card>
    );
  }
  const intro = data.kind === 'MEMBER'
    ? t('invite.intro_member', { inviter: data.inviter_name, firm: data.firm_name, role: t(`role.${data.role ?? 'ACCOUNTANT'}` as MessageKey) })
    : t('invite.intro_sp', { inviter: data.inviter_name, firm: data.firm_name, sp: data.sp_name ?? '' });
  return (
    <Card>
      <div>
        <h1 className="text-[18px] font-semibold">{t(data.kind === 'MEMBER' ? 'invite.title_member' : 'invite.title_sp')}</h1>
        <p className="mt-1 text-[13px] text-fg-muted">{intro}</p>
        <p className="mt-1 text-[12px] text-fg-faint">{t('invite.expires')} <DateText value={data.expires_at} /></p>
      </div>
      {data.account_exists ? <ExistingAccount token={token} preview={data} /> : <NewAccountForm token={token} preview={data} />}
    </Card>
  );
}
