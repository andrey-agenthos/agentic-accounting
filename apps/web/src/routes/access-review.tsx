import { createFileRoute } from '@tanstack/react-router';
import { AccessReviewPage } from '@/features/access/access-review-page';

export const Route = createFileRoute('/access-review')({
  validateSearch: (raw: Record<string, unknown>): { token?: string | undefined } => ({
    token: typeof raw['token'] === 'string' ? raw['token'] : undefined,
  }),
  component: function Page() {
    const { token } = Route.useSearch();
    return <AccessReviewPage token={token} />;
  },
});
