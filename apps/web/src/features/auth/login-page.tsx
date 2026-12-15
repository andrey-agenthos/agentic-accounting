import { ApiError } from '@sp/api-client';
import { zodResolver } from '@hookform/resolvers/zod';
import { SignInSchema } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Field, Input, PasswordInput } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { publicConfigQuery } from '@/api/access';
import { signIn } from '@/api/auth';
import { AuthLayout } from './auth-layout';

type Form = z.infer<typeof SignInSchema>;

export function LoginPage() {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const config = useQuery(publicConfigQuery);
  const { register, handleSubmit, formState: { errors } } = useForm<Form>({ resolver: zodResolver(SignInSchema), defaultValues: { email: '', password: '' } });
  const login = useMutation({
    mutationFn: (f: Form) => signIn(f.email, f.password),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
    // Right password, address not verified yet: a new code was sent, so go and enter it.
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'EMAIL_NOT_VERIFIED' && typeof e.params?.['email'] === 'string') {
        void navigate({ to: '/verify', search: { email: e.params['email'] } });
      }
    },
  });
  const error = login.error instanceof ApiError ? (login.error.messageKey as MessageKey) : login.isError ? 'errors.INTERNAL' : undefined;
  return (
    <AuthLayout>
      <form noValidate onSubmit={handleSubmit((f) => login.mutate(f))} className="flex w-full max-w-sm flex-col gap-5">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight">{t('login.title')}</h1>
          <p className="mt-1.5 text-[14px] text-fg-muted">{t('login.hint')}</p>
        </div>
        <Field label={t('login.email')} error={errors.email ? t('common.required') : undefined}><Input type="text" autoComplete="username" autoFocus {...register('email')} /></Field>
        <Field label={t('login.password')} error={error ? t(error) : errors.password ? t('common.required') : undefined}>
          <PasswordInput autoComplete="current-password" {...register('password')} />
        </Field>
        <Button type="submit" variant="primary" disabled={login.isPending}>{t('login.submit')}</Button>
        {/* While registration is by request the way in is the request form (business 27.4); open mode keeps sign-up. */}
        {config.data ? (
          <p className="text-center text-[13px] text-fg-muted">
            {t('login.no_account')}{' '}
            {config.data.registration_mode === 'request'
              ? <Link to="/request-access" className="font-medium text-accent hover:underline">{t('login.request_access')}</Link>
              : <Link to="/signup" className="font-medium text-accent hover:underline">{t('login.create_account')}</Link>}
          </p>
        ) : null}
      </form>
    </AuthLayout>
  );
}
