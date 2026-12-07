import { createFileRoute } from '@tanstack/react-router';
import { DashboardPage, type DashboardSearch } from '@/features/dashboard/dashboard-page';
import { isMonth } from '@/shared/dates';

export const Route = createFileRoute('/sp/$spId/dashboard')({
  validateSearch: (raw: Record<string, unknown>): DashboardSearch => ({ month: isMonth(raw['month']) ? raw['month'] : undefined }),
  component: function Page() {
    const { spId } = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <DashboardPage spId={spId} search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
