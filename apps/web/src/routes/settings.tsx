import { createFileRoute } from '@tanstack/react-router';
import { FirmSettingsPage } from '@/features/settings/firm-settings-page';
import { validateTabSearch } from '@/shared/tab-search';

export const Route = createFileRoute('/settings')({
  validateSearch: validateTabSearch,
  component: function Page() {
    const { tab } = Route.useSearch();
    const navigate = Route.useNavigate();
    return <FirmSettingsPage tab={tab} onTab={(next) => void navigate({ search: { tab: next }, replace: true })} />;
  },
});
