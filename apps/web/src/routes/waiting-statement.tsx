import { createFileRoute } from '@tanstack/react-router';
import { validateFirmSearch } from '@/shared/firm-search';
import { WaitingStatementPage, type WaitingStatementSearch } from '@/features/waiting-statement/waiting-statement-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/waiting-statement')({
  validateSearch: (raw: Record<string, unknown>): WaitingStatementSearch => ({
    ...validateListSearch(raw), ...validateFirmSearch(raw),
  }),
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <WaitingStatementPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
