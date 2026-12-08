import { createFileRoute } from '@tanstack/react-router';
import { TeamPage } from '@/features/team/team-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/settings/team')({
  validateSearch: validateListSearch,
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <TeamPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
