import { createFileRoute } from '@tanstack/react-router';
import { ExpensesPage, type ExpensesSearch } from '@/features/expenses/expenses-page';
import { validateListSearch } from '@/shared/list-search';

const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : undefined);

export const Route = createFileRoute('/sp/$spId/expenses')({
  validateSearch: (raw: Record<string, unknown>): ExpensesSearch => ({
    ...validateListSearch(raw),
    month: typeof raw['month'] === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw['month']) ? raw['month'] : undefined,
    manage: raw['manage'] === true || raw['manage'] === 'true' ? true : undefined,
    cat: str(raw['cat']),
    merge: str(raw['merge']),
  }),
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <ExpensesPage spId={spId} search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
