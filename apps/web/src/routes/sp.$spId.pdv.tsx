import { createFileRoute } from '@tanstack/react-router';
import { PdvPage, type PdvSearch } from '@/features/pdv/pdv-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/sp/$spId/pdv')({
  validateSearch: (raw: Record<string, unknown>): PdvSearch => {
    const year = Number(raw['year']);
    return { ...validateListSearch(raw), year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : undefined };
  },
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <PdvPage spId={spId} search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
