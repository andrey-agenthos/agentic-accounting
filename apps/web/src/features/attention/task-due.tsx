import { daysBetween, type ActionSeverity } from '@sp/contracts';
import { formatShortDate } from '@sp/domain';
import { useT } from '@sp/messages/react';
import { StatusBadge } from '@sp/ui';
import { todayIso } from '@/shared/dates';

/** A row sorted by deadline puts the ones without it last: this is their stand-in date, shown as a dash. */
export const NO_DUE = '9999-12-31';

/**
 * "Rok" (business 28.5.1): the urgency of a task is its deadline. A red pill when it is late or failed, an amber pill within the
 * soon window, the plain short date otherwise, a dash when there is none. One component for the list and the panel.
 */
export function TaskDue({ due, severity }: { due: string | null; severity: ActionSeverity }) {
  const t = useT();
  if (!due || due === NO_DUE) return <span className="text-fg-faint">–</span>;
  const left = daysBetween(todayIso(), due);
  if (severity === 'danger') return <StatusBadge tone="danger">{left < 0 ? t('task.due.late', { days: -left }) : t('task.due.late_today')}</StatusBadge>;
  if (severity === 'warning') return <StatusBadge tone="warning">{left > 0 ? t('task.due.soon', { days: left }) : t('task.due.today')}</StatusBadge>;
  return <span className="text-[13px]">{formatShortDate(due)}</span>;
}
