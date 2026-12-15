import { createFileRoute } from '@tanstack/react-router';
import { VerifyPage } from '@/features/auth/verify-page';

export const Route = createFileRoute('/verify')({
  /** `access=1`: the user came through a personal sign-up link, so the address cannot be changed here (business R-27.22). */
  validateSearch: (raw: Record<string, unknown>): { email?: string | undefined; access?: 1 | undefined } => ({
    email: typeof raw['email'] === 'string' ? raw['email'] : undefined,
    access: raw['access'] === 1 || raw['access'] === '1' ? 1 : undefined,
  }),
  component: function Page() {
    const { email, access } = Route.useSearch();
    return <VerifyPage email={email} fromLink={access === 1} />;
  },
});
