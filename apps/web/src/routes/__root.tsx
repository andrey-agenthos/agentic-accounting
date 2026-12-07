import { Outlet, createRootRoute, useRouterState } from '@tanstack/react-router';
import { AuthGate } from '@/app/auth-gate';
import { Providers } from '@/app/providers';
import { Shell } from '@/app/shell';

/** `/invite` is the one screen that works without a session: the link in the email is the credential. */
const PUBLIC_PATHS = new Set(['/invite']);

export const Route = createRootRoute({
  component: function Root() {
    const path = useRouterState({ select: (s) => s.location.pathname });
    return (
      <Providers>
        {PUBLIC_PATHS.has(path) ? <Outlet /> : (
          <AuthGate>
            <Shell />
          </AuthGate>
        )}
      </Providers>
    );
  },
});
