import { createFileRoute } from '@tanstack/react-router';
import { FeesPage, type FeesSearch } from '@/features/fees/fees-page';
import { isMonth } from '@/shared/dates';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/fees')({
  validateSearch: (raw: Record<string, unknown>): FeesSearch => ({ ...validateListSearch(raw), month: isMonth(raw['month']) ? raw['month'] : undefined }),
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <FeesPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
