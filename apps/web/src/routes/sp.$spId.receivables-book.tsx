import { createFileRoute } from '@tanstack/react-router';
import { KpoPage } from '@/features/books/kpo-page';
import { validateListSearch, type ListSearch } from '@/shared/list-search';
import type { BookSearch } from '@/features/books/shared';

export const Route = createFileRoute('/sp/$spId/receivables-book')({
  validateSearch: (raw: Record<string, unknown>): ListSearch & BookSearch => {
    const year = Number(raw['year']);
    const month = Number(raw['month']);
    return {
      ...validateListSearch(raw),
      year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : undefined,
      month: Number.isInteger(month) && month >= 1 && month <= 12 ? month : undefined,
    };
  },
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <KpoPage spId={spId} search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
