import { createFileRoute } from '@tanstack/react-router';
import { SpSettingsPage } from '@/features/settings/sp-settings-page';
import { validateTabSearch } from '@/shared/tab-search';

export const Route = createFileRoute('/sp/$spId/settings')({
  validateSearch: validateTabSearch,
  component: function Page() {
    const { spId } = Route.useParams();
    const { tab } = Route.useSearch();
    const navigate = Route.useNavigate();
    return <SpSettingsPage spId={spId} tab={tab} onTab={(next) => void navigate({ search: { tab: next }, replace: true })} />;
  },
});
