import { createFileRoute } from '@tanstack/react-router';
import { InvitePage } from '@/features/invite/invite-page';

export const Route = createFileRoute('/invite')({
  validateSearch: (raw: Record<string, unknown>): { token?: string | undefined } => ({ token: typeof raw['token'] === 'string' ? raw['token'] : undefined }),
  component: function Page() {
    const { token } = Route.useSearch();
    return <InvitePage token={token} />;
  },
});
