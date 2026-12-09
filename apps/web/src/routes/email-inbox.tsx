import { createFileRoute } from '@tanstack/react-router';
import { validateFirmSearch } from '@/shared/firm-search';
import { EmailInboxPage } from '@/features/email-inbox/email-inbox-page';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/email-inbox')({
  // Status tabs are upper case; older notification links said `tab=held`.
  validateSearch: (raw: Record<string, unknown>) => {
    const list = validateListSearch(raw);
    return { ...list, tab: list.tab?.toUpperCase(), ...validateFirmSearch(raw) };
  },
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <EmailInboxPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
