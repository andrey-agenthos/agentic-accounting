import { createFileRoute } from '@tanstack/react-router';
import { TaxesPage, type TaxesSearch } from '@/features/taxes/taxes-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/sp/$spId/taxes')({
  validateSearch: (raw: Record<string, unknown>): TaxesSearch => {
    const year = Number(raw['year']);
    return { ...validateListSearch(raw), year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : undefined };
  },
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <TaxesPage spId={spId} search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
