import { createFileRoute } from '@tanstack/react-router';
import { validateFirmSearch } from '@/shared/firm-search';
import { OverviewPage, type OverviewSearch } from '@/features/overview/overview-page';
import { isMonth } from '@/shared/dates';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/overview')({
  validateSearch: (raw: Record<string, unknown>): OverviewSearch => ({ ...validateListSearch(raw), ...validateFirmSearch(raw), month: isMonth(raw['month']) ? raw['month'] : undefined }),
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <OverviewPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
