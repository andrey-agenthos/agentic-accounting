import { createFileRoute } from '@tanstack/react-router';
import { OverLimitPage } from '@/features/over-limit/over-limit-page';

export const Route = createFileRoute('/sp/$spId/over-limit')({
  component: OverLimitPage,
});
