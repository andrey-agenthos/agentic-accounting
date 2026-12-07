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
import appPreview from '@/assets/app-preview.png';

type Form = z.infer<typeof SignInSchema>;

export function LoginPage() {
  const t = useT();
  const qc = useQueryClient();
  const { register, handleSubmit, formState: { errors } } = useForm<Form>({ resolver: zodResolver(SignInSchema), defaultValues: { email: '', password: '' } });
  const login = useMutation({
    mutationFn: (f: Form) => signIn(f.email, f.password),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });
  const error = login.error instanceof ApiError ? (login.error.messageKey as MessageKey) : login.isError ? 'errors.INTERNAL' : undefined;
  return (
    <main className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(420px,38%)_1fr]">
      <section className="flex items-center justify-center p-6 sm:p-10">
        <form noValidate onSubmit={handleSubmit((f) => login.mutate(f))} className="flex w-full max-w-sm flex-col gap-5">
          <div>
            <h1 className="text-[26px] font-semibold tracking-tight">{t('login.title')}</h1>
            <p className="mt-1.5 text-[14px] text-fg-muted">{t('login.hint')}</p>
          </div>
          <Field label={t('login.email')} error={errors.email ? t('common.required') : undefined}><Input type="email" autoComplete="username" autoFocus {...register('email')} /></Field>
          <Field label={t('login.password')} error={error ? t(error) : errors.password ? t('common.required') : undefined}>
            <Input type="password" autoComplete="current-password" {...register('password')} />
          </Field>
          <Button type="submit" variant="primary" disabled={login.isPending}>{t('login.submit')}</Button>
        </form>
      </section>

      {/* Marketing panel: desktop only. The screenshot is tilted in 3D and bleeds off the bottom-right edge. */}
      <aside aria-hidden="true" className="relative hidden overflow-hidden bg-chrome text-chrome-fg lg:block">
        <div className="absolute -left-1/4 -top-1/3 h-[140%] w-3/4 -rotate-[24deg] bg-white/[0.04]" />
        <div className="absolute -right-1/4 top-0 h-full w-1/2 rotate-[24deg] bg-accent/20" />
        <div className="absolute left-1/3 top-1/3 size-[480px] rounded-full bg-accent/30 blur-[140px]" />
        <div className="relative z-10 max-w-xl px-14 pt-24">
          <h2 className="text-[44px] font-semibold leading-[1.1] tracking-tight">{t('login.hero_title')}</h2>
          <p className="mt-5 max-w-md text-[16px] leading-relaxed text-chrome-fg/70">{t('login.hero_text')}</p>
        </div>
        <div className="absolute left-14 top-[58%] w-[115%] xl:top-[42%] [perspective:2200px]">
          <img
            src={appPreview}
            alt=""
            draggable={false}
            className="w-full rounded-xl border border-white/10 shadow-[0_50px_100px_-20px_rgb(0_0_0/0.7),0_0_0_1px_rgb(255_255_255/0.04)] [transform-origin:0%_0%] [transform:rotateX(52deg)_rotateY(0deg)_rotateZ(-26deg)_scale(0.9)]"
          />
        </div>
      </aside>
    </main>
  );
}
