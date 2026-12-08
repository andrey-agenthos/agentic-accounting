import { createFileRoute } from '@tanstack/react-router';
import { FirmSettingsLayout } from '@/features/settings/firm-settings-layout';

export const Route = createFileRoute('/settings')({ component: FirmSettingsLayout });
