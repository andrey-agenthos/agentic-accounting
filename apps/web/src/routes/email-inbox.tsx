import { createFileRoute } from '@tanstack/react-router';
import { EmailInboxPage } from '@/features/email-inbox/email-inbox-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/email-inbox')({
  validateSearch: validateListSearch,
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <EmailInboxPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
