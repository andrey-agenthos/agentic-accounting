import { createFileRoute } from '@tanstack/react-router';
import { NotificationsPage } from '@/features/notifications/notifications-page';
import { validateFirmSearch } from '@/shared/firm-search';
import { validateListSearch } from '@/shared/list-search';

export const Route = createFileRoute('/notifications')({
  // A firm page like the others: an SP notification opens the entrepreneur panel here (`?sp=`, `?task=`).
  validateSearch: (raw: Record<string, unknown>) => ({ ...validateListSearch(raw), ...validateFirmSearch(raw) }),
  component: function Page() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return <NotificationsPage search={search} onSearch={(p) => void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true })} />;
  },
});
