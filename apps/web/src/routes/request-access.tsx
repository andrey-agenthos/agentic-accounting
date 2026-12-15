import { createFileRoute } from '@tanstack/react-router';
import { RequestAccessPage } from '@/features/access/request-access-page';

export const Route = createFileRoute('/request-access')({
  validateSearch: (raw: Record<string, unknown>): { sent?: 1 | undefined } => ({
    sent: raw['sent'] === 1 || raw['sent'] === '1' ? 1 : undefined,
  }),
  component: function Page() {
    const { sent } = Route.useSearch();
    return <RequestAccessPage sent={sent === 1} />;
  },
});
