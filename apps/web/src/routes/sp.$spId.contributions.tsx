import { createFileRoute } from '@tanstack/react-router';
import { TaxesPage } from '@/features/taxes/taxes-page';
import { validateTaxesSearch } from '@/features/taxes/search';

export const Route = createFileRoute('/sp/$spId/contributions')({
  validateSearch: validateTaxesSearch,
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <TaxesPage spId={spId} kind="CONTRIBUTIONS" search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
