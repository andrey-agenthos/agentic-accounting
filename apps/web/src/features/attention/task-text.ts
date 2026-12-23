import { MONTH_TASKS, OTHER_TASKS, taskActionKey, taskTitleKey, type TaskCode, type TaskParams } from '@sp/contracts';
import { formatMoney, formatShortDate } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { useMonthLabel } from '@/shared/month-select';

/** What a task shows: the same sentence and the same button label in the list and the panel (business 28.5.1). */
export type TaskLike = { code: string; count: number; params?: TaskParams };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const isTaskCode = (code: string): code is TaskCode => code in MONTH_TASKS || code in OTHER_TASKS;

export function useTaskText() {
  const t = useT();
  const monthLabel = useMonthLabel();
  return {
    /** The sentence. `period` is the month the task is about (`2026-11` is shown as "Novembar 2026", business 21.2). */
    title(task: TaskLike, period?: string): string {
      if (!isTaskCode(task.code)) return task.code;
      const p = { ...(task.params ?? {}) } as Record<string, string | number | string[]>;
      const month = typeof p['period'] === 'string' ? p['period'] : period;
      const out: Record<string, string | number> = { count: task.count };
      for (const [k, v] of Object.entries(p)) if (typeof v === 'string' || typeof v === 'number') out[k] = v;
      if (month) out['period'] = cap(monthLabel(month));
      if (typeof p['amount'] === 'string') out['amount'] = formatMoney(p['amount']);
      // A statement that was expected by email says until when (business R-30.10); `none` for everyone else.
      out['expected'] = typeof p['expected'] === 'string' ? formatShortDate(p['expected']) : 'none';
      const missing = p['missing'];
      if (missing !== undefined) {
        const list = Array.isArray(missing) ? missing : String(missing).split(',').filter(Boolean);
        out['missing'] = list.map((f) => t(`task.missing.${f}` as MessageKey)).join(', ');
        // Why the app stopped (business 28.13.6, R-28.29): JMBG and municipality → slips and forms; PDV number → the PDV return; contact → sending.
        out['why'] = list.includes('jmbg') || list.includes('municipality') ? 'slips' : list.includes('pdv_number') ? 'vat' : 'send';
      }
      return t(taskTitleKey(task.code) as MessageKey, out);
    },
    /** The one button, a verb. */
    action: (code: string): string => (isTaskCode(code) ? t(taskActionKey(code) as MessageKey) : code),
  };
}
