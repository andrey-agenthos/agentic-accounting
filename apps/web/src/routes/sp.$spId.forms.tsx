import { createFileRoute } from '@tanstack/react-router';
import { FormsPage, type FormsSearch } from '@/features/forms/forms-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/sp/$spId/forms')({
  validateSearch: (raw: Record<string, unknown>): FormsSearch => {
    const year = Number(raw['year']);
    return { ...validateListSearch(raw), year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : undefined };
  },
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <FormsPage spId={spId} search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
