import { createFileRoute } from '@tanstack/react-router';
import { OverviewPage } from '@/features/overview/overview-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/overview')({
  validateSearch: validateListSearch,
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <OverviewPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
