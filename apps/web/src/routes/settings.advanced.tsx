import { createFileRoute } from '@tanstack/react-router';
import { FirmAdvancedSection } from '@/features/settings/firm-settings-page';

export const Route = createFileRoute('/settings/advanced')({ component: FirmAdvancedSection });
