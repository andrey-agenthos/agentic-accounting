import { useT } from '@sp/messages/react';
import { StatusBadge } from '@sp/ui';

/** "Preko limita" in the accountant overview (business 22.2); nothing for a small SP. */
export function OverLimitBadge({ over }: { over: boolean }) {
  const t = useT();
  return over ? <StatusBadge tone="danger">{t('over_limit.badge')}</StatusBadge> : null;
}
