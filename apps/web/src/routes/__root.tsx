import { Outlet, createRootRoute, useRouterState } from '@tanstack/react-router';
import { AuthGate } from '@/app/auth-gate';
import { Providers } from '@/app/providers';
import { Shell } from '@/app/shell';

/** Screens that work without the shell: the invitation link is its own credential, sign-up and the code screen create the session, and the OAuth consent screen signs in on its own page. */
const PUBLIC_PATHS = new Set(['/invite', '/signup', '/verify', '/request-access', '/access-review', '/oauth/authorize']);

export const Route = createRootRoute({
  component: function Root() {
    const path = useRouterState({ select: (s) => s.location.pathname });
    return (
      <Providers>
        {PUBLIC_PATHS.has(path) ? <Outlet /> : path === '/onboarding' ? <AuthGate bare><Outlet /></AuthGate> : (
          <AuthGate>
            <Shell />
          </AuthGate>
        )}
      </Providers>
    );
  },
});
