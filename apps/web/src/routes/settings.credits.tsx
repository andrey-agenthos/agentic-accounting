import { createFileRoute } from '@tanstack/react-router';
import { CreditsPage } from '@/features/credits/credits-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/settings/credits')({
  validateSearch: validateListSearch,
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <CreditsPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
