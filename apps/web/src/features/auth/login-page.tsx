import { ApiError } from '@sp/api-client';
import { zodResolver } from '@hookform/resolvers/zod';
import { SignInSchema } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Field, Input } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { signIn } from '@/api/auth';

type Form = z.infer<typeof SignInSchema>;

export function LoginPage() {
  const t = useT();
  const qc = useQueryClient();
  const { register, handleSubmit } = useForm<Form>({ resolver: zodResolver(SignInSchema), defaultValues: { email: '', password: '' } });
  const login = useMutation({
    mutationFn: (f: Form) => signIn(f.email, f.password),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });
  const error = login.error instanceof ApiError ? (login.error.messageKey as MessageKey) : login.isError ? 'errors.INTERNAL' : undefined;
  return (
    <main className="grid min-h-dvh place-items-center bg-bg p-4">
      <form onSubmit={handleSubmit((f) => login.mutate(f))} className="flex w-full max-w-sm flex-col gap-4 rounded-lg border border-line bg-surface p-6 shadow-pop">
        <div>
          <h1 className="text-[18px] font-semibold">{t('login.title')}</h1>
          <p className="mt-1 text-[13px] text-fg-muted">{t('login.hint')}</p>
        </div>
        <Field label={t('login.email')}><Input type="email" autoComplete="username" autoFocus {...register('email')} /></Field>
        <Field label={t('login.password')} error={error ? t(error) : undefined}>
          <Input type="password" autoComplete="current-password" {...register('password')} />
        </Field>
        <Button type="submit" variant="primary" disabled={login.isPending}>{t('login.submit')}</Button>
      </form>
    </main>
  );
}
