import { createFileRoute } from '@tanstack/react-router';
import { TaxesPage } from '@/features/taxes/taxes-page';
import { validateTaxesSearch } from '@/features/taxes/search';

export const Route = createFileRoute('/sp/$spId/income-tax')({
  validateSearch: validateTaxesSearch,
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <TaxesPage spId={spId} kind="INCOME_TAX" search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
