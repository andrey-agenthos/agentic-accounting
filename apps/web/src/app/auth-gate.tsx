import { useT } from '@sp/messages/react';
import { LocalStorageAdapter, Skeleton, TableSettingsProvider } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { fetchMe } from '@/api/auth';
import { LoginPage } from '@/features/auth/login-page';

const tableStorage = new LocalStorageAdapter();

/**
 * Everything behind this needs a session; table preferences are keyed by the real user and firm. A verified user with no
 * firm, or an owner who has not finished the wizard, is sent to `/onboarding`; `bare` is that page itself (no shell, no firm needed).
 */
export function AuthGate({ children, bare }: { children: ReactNode; bare?: boolean }) {
  const t = useT();
  const { data: me, isPending, isError } = useQuery({ queryKey: ['me'], queryFn: fetchMe, staleTime: Infinity });
  if (isPending) return <div className="p-8"><Skeleton className="h-8 w-64" /></div>;
  if (isError) return <p className="p-8 text-[14px] text-fg-muted">{t('errors.INTERNAL')}</p>;
  if (!me) return <LoginPage />;
  const needsWizard = me.contexts.length === 0 || me.onboarding_pending;
  if (bare) return needsWizard ? <>{children}</> : <Navigate to="/" replace />;
  if (needsWizard) return <Navigate to="/onboarding" search={{ step: 1 }} replace />;
  if (!me.active) return <p className="p-8 text-[14px] text-fg-muted">{t('errors.CONTEXT_REQUIRED')}</p>;
  return (
    <TableSettingsProvider storage={tableStorage} userId={me.user.id} firmId={me.active.firm_id}>
      {children}
    </TableSettingsProvider>
  );
}
