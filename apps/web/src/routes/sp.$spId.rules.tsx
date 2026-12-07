import { createFileRoute } from '@tanstack/react-router';
import { RulesPage } from '@/features/matching/rules-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/sp/$spId/rules')({
  validateSearch: validateListSearch,
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <RulesPage spId={spId} search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
