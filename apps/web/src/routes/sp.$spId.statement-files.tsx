import { createFileRoute } from '@tanstack/react-router';
import { StatementFilesPage } from '@/features/statements/files-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/sp/$spId/statement-files')({
  validateSearch: validateListSearch,
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <StatementFilesPage spId={spId} search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
