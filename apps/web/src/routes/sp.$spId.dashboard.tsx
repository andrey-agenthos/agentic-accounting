import { createFileRoute } from '@tanstack/react-router';
import { DashboardPage } from '@/features/dashboard/dashboard-page';

export const Route = createFileRoute('/sp/$spId/dashboard')({
  component: function Page() {
    const { spId } = Route.useParams();
    return <DashboardPage spId={spId} />;
  },
});
