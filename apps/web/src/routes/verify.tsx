import { createFileRoute } from '@tanstack/react-router';
import { VerifyPage } from '@/features/auth/verify-page';

export const Route = createFileRoute('/verify')({
  validateSearch: (raw: Record<string, unknown>): { email?: string | undefined } => ({ email: typeof raw['email'] === 'string' ? raw['email'] : undefined }),
  component: function Page() {
    const { email } = Route.useSearch();
    return <VerifyPage email={email} />;
  },
});
