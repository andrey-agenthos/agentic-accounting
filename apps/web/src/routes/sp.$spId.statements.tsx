import { createFileRoute } from '@tanstack/react-router';
import { StatementsPage } from '@/features/statements/statements-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/sp/$spId/statements')({
  validateSearch: validateListSearch,
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <StatementsPage spId={spId} search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
