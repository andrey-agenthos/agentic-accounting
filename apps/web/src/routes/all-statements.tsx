import { createFileRoute } from '@tanstack/react-router';
import { validateFirmSearch } from '@/shared/firm-search';
import { FirmTransactionsPage, type FirmTransactionsSearch } from '@/features/firm-transactions/firm-transactions-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/all-statements')({
  validateSearch: (raw: Record<string, unknown>): FirmTransactionsSearch => ({
    ...validateListSearch(raw), ...validateFirmSearch(raw),
  }),
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <FirmTransactionsPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
