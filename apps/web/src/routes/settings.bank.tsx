import { createFileRoute } from '@tanstack/react-router';
import { FirmBankSection } from '@/features/settings/firm-settings-page';

export const Route = createFileRoute('/settings/bank')({ component: FirmBankSection });
