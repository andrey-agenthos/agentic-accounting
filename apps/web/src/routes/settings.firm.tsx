import { createFileRoute } from '@tanstack/react-router';
import { FirmProfileSection } from '@/features/settings/firm-settings-page';

export const Route = createFileRoute('/settings/firm')({ component: FirmProfileSection });
