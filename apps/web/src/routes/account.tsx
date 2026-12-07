import { createFileRoute } from '@tanstack/react-router';
import { AccountPage } from '@/features/settings/account-page';
import { validateTabSearch } from '@/shared/tab-search';

export const Route = createFileRoute('/account')({
  validateSearch: validateTabSearch,
  component: function Page() {
    const { tab } = Route.useSearch();
    const navigate = Route.useNavigate();
    return <AccountPage tab={tab} onTab={(next) => void navigate({ search: { tab: next }, replace: true })} />;
  },
});
