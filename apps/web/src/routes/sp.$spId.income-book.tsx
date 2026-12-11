import { createFileRoute } from '@tanstack/react-router';
import { IncomeBookPage, type IncomeSearch } from '@/features/income-book/income-book-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/sp/$spId/income-book')({
  validateSearch: (raw: Record<string, unknown>): IncomeSearch => {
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
    return <IncomeBookPage spId={spId} search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
