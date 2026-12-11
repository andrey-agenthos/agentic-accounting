import { createFileRoute } from '@tanstack/react-router';
import { validateFirmSearch } from '@/shared/firm-search';
import { MonthlyObligationsPage, type MonthlyObligationsSearch } from '@/features/monthly-obligations/monthly-obligations-page';
import { isMonth } from '@/shared/dates';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/monthly-obligations')({
  validateSearch: (raw: Record<string, unknown>): MonthlyObligationsSearch => ({ ...validateListSearch(raw), ...validateFirmSearch(raw), month: isMonth(raw['month']) ? raw['month'] : undefined }),
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <MonthlyObligationsPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
