import { useT } from '@sp/messages/react';
import { StatusBadge } from '@sp/ui';

/** The red "Kasni N dana" overlay beside the stored status (business 17.1.2, AC-17.1.4). */
export function OverdueBadge({ days }: { days: number | null }) {
  const t = useT();
  return days === null ? null : <StatusBadge tone="danger">{t('invoices.overdue_badge', { days })}</StatusBadge>;
}
