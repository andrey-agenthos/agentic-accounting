import { createFileRoute } from '@tanstack/react-router';
import { AttentionPage } from '@/features/attention/attention-page';
import type { FirmTransactionsSearch } from '@/features/firm-transactions/firm-transactions-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/attention')({
  validateSearch: (raw: Record<string, unknown>): FirmTransactionsSearch => ({
    ...validateListSearch(raw), sp: typeof raw['sp'] === 'string' && raw['sp'] ? raw['sp'] : undefined,
  }),
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <AttentionPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
