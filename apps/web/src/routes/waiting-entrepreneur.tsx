import { createFileRoute } from '@tanstack/react-router';
import { validateFirmSearch } from '@/shared/firm-search';
import { WaitingEntrepreneurPage } from '@/features/waiting-entrepreneur/waiting-entrepreneur-page';
import type { FirmTransactionsSearch } from '@/features/firm-transactions/firm-transactions-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/waiting-entrepreneur')({
  validateSearch: (raw: Record<string, unknown>): FirmTransactionsSearch => ({
    ...validateListSearch(raw), ...validateFirmSearch(raw),
  }),
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <WaitingEntrepreneurPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
