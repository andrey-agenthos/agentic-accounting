import { ApiError } from '@sp/api-client';
import { OTP_TTL_MINUTES } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, Field, Input, PasswordInput, OtpInput, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { changeSignUpEmail, fetchMe, resendCode, verifyEmail } from '@/api/auth';
import { errorText } from '@/shared/error-text';
import { AuthLayout } from './auth-layout';

const COOLDOWN = 60;

/** Counts down from `start` once a second; `reset` starts it again. */
function useCountdown(start: number) {
  const [left, setLeft] = useState(start);
  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);
  return [left, (s: number) => setLeft(s)] as const;
}

/** The code screen (business 05 §5.1.2): six digits, resend after 60 s, and a way out when the address was mistyped. */
export function VerifyPage({ email, fromLink }: { email: string | undefined; fromLink: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [changing, setChanging] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [password, setPassword] = useState('');
  const [left, restart] = useCountdown(COOLDOWN);

  const verify = useMutation({
    mutationFn: (c: string) => verifyEmail(email!, c),
    onSuccess: async () => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      qc.setQueryData(['me'], await fetchMe());
      // The gate sends a user without a firm to the wizard.
      await navigate({ to: '/', replace: true });
    },
    onError: () => setCode(''),
  });
  const resend = useMutation({
    mutationFn: () => resendCode(email!),
    onSuccess: (r) => { restart(r.resend_in_seconds); setCode(''); toast.success(t('verify.resent')); },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'RATE_LIMITED') restart(COOLDOWN);
      toast.error(errorText(t, e));
    },
  });
  const change = useMutation({
    mutationFn: () => changeSignUpEmail(email!, password, newEmail.trim().toLowerCase()),
    onSuccess: (r) => {
      setChanging(false); setPassword(''); setNewEmail(''); setCode(''); restart(r.resend_in_seconds);
      void navigate({ to: '/verify', search: { email: r.email }, replace: true });
    },
  });

  if (!email) {
    return (
      <AuthLayout>
        <div className="flex w-full max-w-sm flex-col gap-4">
          <h1 className="text-[26px] font-semibold tracking-tight">{t('verify.title')}</h1>
          <Link to="/signup" className="text-[14px] font-medium text-accent hover:underline">{t('login.create_account')}</Link>
        </div>
      </AuthLayout>
    );
  }

  if (changing) {
    const failure = change.error;
    const fieldKey = failure instanceof ApiError ? failure.fieldErrors?.['new_email'] : undefined;
    return (
      <AuthLayout>
        <form noValidate className="flex w-full max-w-sm flex-col gap-4" onSubmit={(e) => { e.preventDefault(); change.mutate(); }}>
          <h1 className="text-[26px] font-semibold tracking-tight">{t('verify.change_title')}</h1>
          <Field label={t('verify.new_email')} error={fieldKey ? t(fieldKey as never) : undefined}>
            <Input type="email" autoComplete="email" autoFocus value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
          </Field>
          <Field label={t('verify.password')} error={failure && !fieldKey ? errorText(t, failure) : undefined}>
            <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" disabled={change.isPending || !newEmail || !password}>{t('verify.change_submit')}</Button>
          <Button type="button" variant="ghost" onClick={() => setChanging(false)}>{t('verify.back')}</Button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <div className="flex w-full max-w-sm flex-col gap-5">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight">{t('verify.title')}</h1>
          <p className="mt-1.5 text-[14px] text-fg-muted">{t('verify.hint', { email })}</p>
        </div>
        <Field label={t('verify.code_label')} error={verify.error ? errorText(t, verify.error) : undefined} hint={t('verify.expires', { minutes: OTP_TTL_MINUTES })}>
          <OtpInput label={t('verify.code_label')} value={code} onChange={setCode} onComplete={(c) => verify.mutate(c)} invalid={verify.isError} disabled={verify.isPending} autoFocus />
        </Field>
        <Button variant="primary" disabled={code.length !== 6 || verify.isPending} onClick={() => verify.mutate(code)}>{t('verify.submit')}</Button>
        <div className="flex items-center justify-between text-[13px]">
          {left > 0
            ? <span className="text-fg-muted">{t('verify.resend_in', { seconds: left })}</span>
            : <button type="button" className="font-medium text-accent hover:underline disabled:opacity-50" disabled={resend.isPending} onClick={() => resend.mutate()}>{t('verify.resend')}</button>}
          {fromLink ? null : <button type="button" className="font-medium text-accent hover:underline" onClick={() => setChanging(true)}>{t('verify.change_email')}</button>}
        </div>
      </div>
    </AuthLayout>
  );
}
