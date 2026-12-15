import { createFileRoute } from '@tanstack/react-router';
import { SignUpPage } from '@/features/auth/signup-page';

export const Route = createFileRoute('/signup')({
  validateSearch: (raw: Record<string, unknown>): { access?: string | undefined } => ({
    access: typeof raw['access'] === 'string' ? raw['access'] : undefined,
  }),
  component: function Page() {
    const { access } = Route.useSearch();
    return <SignUpPage access={access} />;
  },
});
