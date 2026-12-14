import { ApiError } from '@sp/api-client';
import { zodResolver } from '@hookform/resolvers/zod';
import { SignUpSchema, UsernameSchema } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Checkbox, Field, Input, PasswordInput, StrengthMeter, passwordStrength } from '@sp/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { signUp, usernameAvailable } from '@/api/auth';
import { errorText } from '@/shared/error-text';
import { AuthLayout } from './auth-layout';

type Form = z.input<typeof SignUpSchema>;
const STRENGTH_KEYS = ['signup.strength.weak', 'signup.strength.fair', 'signup.strength.good', 'signup.strength.strong'] as const;

/** The value after it has stopped changing for `ms`: one availability request per pause, not per keystroke. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Sign-up: the account only; the firm comes after the email is verified (business 05 §5.1.1). */
export function SignUpPage() {
  const t = useT();
  const navigate = useNavigate();
  const { register, control, handleSubmit, watch, setError, formState: { errors } } = useForm<Form>({
    resolver: zodResolver(SignUpSchema),
    defaultValues: { first_name: '', last_name: '', email: '', username: '', password: '' },
  });
  const username = watch('username') ?? '';
  const password = watch('password') ?? '';
  const candidate = useDebounced(username.trim().toLowerCase(), 350);
  const valid = UsernameSchema.safeParse(candidate).success;
  const availability = useQuery({ queryKey: ['username-available', candidate], queryFn: () => usernameAvailable(candidate), enabled: valid, staleTime: 30_000 });
  const checking = valid && (candidate !== username.trim().toLowerCase() || availability.isPending);

  const submit = useMutation({
    mutationFn: (f: Form) => signUp(SignUpSchema.parse(f)),
    onSuccess: (sent) => navigate({ to: '/verify', search: { email: sent.email } }),
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [field, key] of Object.entries(e.fieldErrors)) setError(field as keyof Form, { message: key });
      }
    },
  });
  const failure = submit.error && !(submit.error instanceof ApiError && submit.error.fieldErrors) ? errorText(t, submit.error) : undefined;
  const msg = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);

  let usernameHint: string | undefined = t('signup.username_hint');
  if (valid && checking) usernameHint = t('signup.username_checking');
  else if (valid && availability.data) usernameHint = availability.data.available ? t('signup.username_available') : undefined;
  const usernameError = msg(errors.username?.message) ?? (valid && !checking && availability.data?.available === false ? t('signup.username_taken') : undefined);

  return (
    <AuthLayout>
      <form noValidate onSubmit={(e) => void handleSubmit((f) => submit.mutate(f))(e)} className="flex w-full max-w-sm flex-col gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight">{t('signup.title')}</h1>
          <p className="mt-1.5 text-[14px] text-fg-muted">{t('signup.hint')}</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('signup.first_name')} error={msg(errors.first_name?.message)}><Input autoComplete="given-name" autoFocus {...register('first_name')} /></Field>
          <Field label={t('signup.last_name')} error={msg(errors.last_name?.message)}><Input autoComplete="family-name" {...register('last_name')} /></Field>
        </div>
        <Field label={t('signup.email')} error={msg(errors.email?.message)}><Input type="email" autoComplete="email" {...register('email')} /></Field>
        <Field label={t('signup.username')} error={usernameError} hint={usernameHint}><Input autoComplete="username" autoCapitalize="none" spellCheck={false} {...register('username')} /></Field>
        <Field label={t('signup.password')} error={msg(errors.password?.message)} hint={t('signup.password_hint')}>
          <PasswordInput autoComplete="new-password" {...register('password')} />
        </Field>
        <StrengthMeter strength={passwordStrength(password)} label={t(STRENGTH_KEYS[passwordStrength(password)])} empty={password.length === 0} />
        <div className="flex flex-col gap-1.5">
          <label className="flex items-start gap-2.5 text-[13px] text-fg-muted">
            <Controller control={control} name="accept_terms" render={({ field }) => (
              <Checkbox className="mt-0.5" checked={field.value === true} onCheckedChange={(c) => field.onChange(c === true ? true : undefined)} aria-invalid={errors.accept_terms ? true : undefined} />
            )} />
            <span>{t('signup.terms')}</span>
          </label>
          {errors.accept_terms ? <p role="alert" className="text-[12px] text-danger">{t('signup.err_terms')}</p> : null}
        </div>
        {failure ? <p role="alert" className="text-[12px] text-danger">{failure}</p> : null}
        <Button type="submit" variant="primary" disabled={submit.isPending}>{t('signup.submit')}</Button>
        <p className="text-center text-[13px] text-fg-muted">
          {t('signup.have_account')}{' '}
          <Link to="/" className="font-medium text-accent hover:underline">{t('signup.sign_in')}</Link>
        </p>
      </form>
    </AuthLayout>
  );
}
