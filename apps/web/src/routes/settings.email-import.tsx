import { createFileRoute } from '@tanstack/react-router';
import { EmailIntakeSection } from '@/features/settings/email-intake-section';

export const Route = createFileRoute('/settings/email-import')({ component: EmailIntakeSection });
