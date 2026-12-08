import { createFileRoute } from '@tanstack/react-router';
import { FirmSubscriptionSection } from '@/features/settings/firm-settings-page';

export const Route = createFileRoute('/settings/subscription')({ component: FirmSubscriptionSection });
