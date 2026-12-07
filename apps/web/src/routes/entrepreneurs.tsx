import { createFileRoute } from '@tanstack/react-router';
import { SpsPage } from '@/features/sps/sps-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/entrepreneurs')({
  validateSearch: validateListSearch,
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <SpsPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
