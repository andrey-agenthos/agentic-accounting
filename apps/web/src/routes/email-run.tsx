import { createFileRoute } from '@tanstack/react-router';
import { validateFirmSearch } from '@/shared/firm-search';
import { EmailRunPage, type EmailRunSearch } from '@/features/email-run/email-run-page';
import { isMonth } from '@/shared/dates';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/email-run')({
  validateSearch: (raw: Record<string, unknown>): EmailRunSearch => ({ ...validateListSearch(raw), ...validateFirmSearch(raw), month: isMonth(raw['month']) ? raw['month'] : undefined }),
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <EmailRunPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
