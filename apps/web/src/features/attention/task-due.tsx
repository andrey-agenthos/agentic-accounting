import { daysBetween, type ActionSeverity, type AtRisk } from '@sp/contracts';
import { formatShortDate } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { StatusBadge } from '@sp/ui';
import { todayIso } from '@/shared/dates';

/** A row sorted by deadline puts the ones without it last: this is their stand-in date, shown as a dash. */
export const NO_DUE = '9999-12-31';

/** The "Rok" text without its tone: "Porez 10.12. · kasni 8 dana" (business 28.13.3, R-28.22). Also the notice line's deadline. */
export function useDueText() {
  const t = useT();
  return (due: string, severity: ActionSeverity, atRisk?: AtRisk | null): string => {
    const left = daysBetween(todayIso(), due);
    const date = formatShortDate(due);
    const rel = left < 0 ? t('task.due.rel_late', { days: -left })
      : severity === 'danger' ? t('task.due.rel_late_today')
      : left === 0 ? t('task.due.rel_today')
      : severity === 'warning' ? t('task.due.rel_soon', { days: left })
      : null;
    if (!atRisk) {
      if (!rel) return date;
      return severity === 'danger' ? t(left < 0 ? 'task.due.late' : 'task.due.late_today', { days: -left }) : left === 0 ? t('task.due.today') : t('task.due.soon', { days: left });
    }
    const what = t(`task.at_risk.${atRisk.kind}` as MessageKey);
    return rel ? t('task.due.cell_rel', { what, date, rel }) : t('task.due.cell', { what, date });
  };
}

/**
 * "Rok" (business 28.5.1, 28.13.3): the urgency of a task is the legal date it puts at risk, named ("Porez 10.12."). A red pill
 * when it is late or failed, an amber pill when the tone says so, plain text otherwise, a dash when there is none. One
 * component for the list and the panel.
 */
export function TaskDue({ due, severity, atRisk }: { due: string | null; severity: ActionSeverity; atRisk?: AtRisk | null }) {
  const text = useDueText();
  if (!due || due === NO_DUE) return <span className="text-fg-faint">–</span>;
  const label = text(due, severity, atRisk);
  if (severity === 'danger') return <StatusBadge tone="danger">{label}</StatusBadge>;
  if (severity === 'warning') return <StatusBadge tone="warning">{label}</StatusBadge>;
  return <span className="text-[13px]">{label}</span>;
}
