import { ApiError } from '@sp/api-client';
import type { AuthorizeRequest, Context } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, RadioGroup, RadioItem, Skeleton } from '@sp/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { decideAuthorization, previewAuthorization } from '@/api';
import { fetchMe } from '@/api/auth';
import { TabulaLogo } from '@/app/logo';
import { LoginPage } from '@/features/auth/login-page';

const keyOf = (c: Pick<Context, 'firm_id' | 'sp_id'>) => `${c.firm_id}:${c.sp_id ?? ''}`;

function Frame({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-bg p-4">
      <TabulaLogo className="h-8 w-auto text-fg" label={t('app.name')} />
      <div className="flex w-full max-w-md flex-col gap-4 rounded-lg border border-line bg-surface p-6 shadow-pop">{children}</div>
    </main>
  );
}

const errorKey = (e: unknown): MessageKey => (e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL');

/**
 * The OAuth consent screen (tech spec 04 §4.6). Signs the user in if needed, shows which app asks, where the answer goes
 * and what it may do (read only, masked), and binds the connection to one context the user picks. The decision comes
 * back as the client's redirect URL with a code (or `access_denied`); a bad request never leaves this page.
 */
export function ConsentPage({ request }: { request: AuthorizeRequest }) {
  const t = useT();
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe, staleTime: Infinity });
  const preview = useQuery({ queryKey: ['oauth-preview', request], queryFn: () => previewAuthorization(request), enabled: !!me.data, retry: false, staleTime: Infinity });
  const [picked, setPicked] = useState<string | null>(null);
  const decide = useMutation({
    mutationFn: (approve: boolean) => {
      const contexts = preview.data?.contexts ?? [];
      const chosen = contexts.find((c) => keyOf(c) === picked) ?? contexts.find((c) => me.data?.active && keyOf(c) === keyOf(me.data.active)) ?? contexts[0];
      return decideAuthorization(request, approve && chosen ? { approve, firm_id: chosen.firm_id, sp_id: chosen.sp_id } : { approve });
    },
    onSuccess: ({ redirect_to }) => window.location.assign(redirect_to),
  });

  if (me.isPending) return <Frame><Skeleton className="h-40 w-full" /></Frame>;
  if (!me.data) return <LoginPage />;
  if (preview.isPending) return <Frame><Skeleton className="h-40 w-full" /></Frame>;
  if (preview.isError) {
    return (
      <Frame>
        <h1 className="text-[18px] font-semibold">{t('oauth.invalid_title')}</h1>
        <p className="text-[13px] text-fg-muted">{t(errorKey(preview.error))}</p>
      </Frame>
    );
  }
  if (decide.isSuccess) return <Frame><p className="text-[13px] text-fg-muted">{t('oauth.redirecting')}</p></Frame>;

  const { client_name: client, redirect_origin: origin, contexts } = preview.data;
  const fallback = contexts.find((c) => me.data?.active && keyOf(c) === keyOf(me.data.active)) ?? contexts[0]!;
  const current = picked ?? keyOf(fallback);
  const label = (c: Context) => t('oauth.context_option', { firm: c.firm_name, role: t(`role.${c.role}` as MessageKey) });
  return (
    <Frame>
      <div>
        <h1 className="text-[18px] font-semibold">{t('oauth.title')}</h1>
        <p className="mt-1 text-[14px]">{t('oauth.intro', { client })}</p>
        <p className="mt-1 text-[12.5px] text-fg-faint">{t('oauth.signed_as', { email: me.data.user.email })}</p>
      </div>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[13px] text-fg-muted">
        <li>{t('oauth.read_only')}</li>
        <li>{t('oauth.masked')}</li>
        <li>{t('oauth.redirect', { origin })}</li>
      </ul>
      <div className="flex flex-col gap-2">
        <p className="text-[13px] font-medium">{t('oauth.context')}</p>
        {contexts.length > 1 ? (
          <RadioGroup value={current} onValueChange={setPicked} className="flex flex-col gap-2">
            {contexts.map((c) => (
              <label key={keyOf(c)} className="flex items-center gap-2 text-[14px]"><RadioItem value={keyOf(c)} />{label(c)}</label>
            ))}
          </RadioGroup>
        ) : <p className="text-[14px]">{label(fallback)}</p>}
        <p className="text-[12.5px] text-fg-muted">{t('oauth.context_hint')}</p>
      </div>
      {decide.isError ? <p className="text-[12px] text-danger">{t(errorKey(decide.error))}</p> : null}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate(false)}>{t('oauth.deny')}</Button>
        <Button variant="primary" disabled={decide.isPending} onClick={() => decide.mutate(true)}>{t('oauth.approve')}</Button>
      </div>
      <p className="text-[12px] text-fg-faint">{t('oauth.revoke_later')}</p>
    </Frame>
  );
}
