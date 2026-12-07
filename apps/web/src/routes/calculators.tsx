import { createFileRoute } from '@tanstack/react-router';
import { CalculatorsPage } from '@/features/calculators/calculators-page';
import { validateTabSearch } from '@/shared/tab-search';

export const Route = createFileRoute('/calculators')({
  validateSearch: validateTabSearch,
  component: function Page() {
    const { tab } = Route.useSearch();
    const navigate = Route.useNavigate();
    return <CalculatorsPage tab={tab} onTab={(next) => void navigate({ search: { tab: next }, replace: true })} />;
  },
});
