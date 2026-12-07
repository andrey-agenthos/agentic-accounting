import { createRootRoute } from '@tanstack/react-router';
import { AuthGate } from '@/app/auth-gate';
import { Providers } from '@/app/providers';
import { Shell } from '@/app/shell';

export const Route = createRootRoute({
  component: () => (
    <Providers>
      <AuthGate>
        <Shell />
      </AuthGate>
    </Providers>
  ),
});
