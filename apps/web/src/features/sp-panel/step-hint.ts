import { daysBetween, type MonthStep, type MonthStepInfo, type OverviewRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { todayIso } from '@/shared/dates';
import { waitsForStatement } from '../overview/issues';

/**
 * The state line under a step of the tracker (business R-28.15): chosen by the step's state and deadline, counted from today the
 * same way as the task's "Rok" pill (`TaskDue`). "Nema obaveze" is read from the row's readiness (nothing to pay this month);
 * the row does not say it for the filing step, which is always "after the month ends" while it is not yet.
 */
export function useStepHint() {
  const t = useT();
  return (step: MonthStep, info: MonthStepInfo, row: Pick<OverviewRow, 'readiness' | 'steps' | 'statement_expected_until'>): string => {
    const key = (k: string) => `month_step_hint.${k}` as MessageKey;
    const left = info.due ? daysBetween(todayIso(), info.due) : null;
    switch (info.state) {
      case 'done': return t(key('done'));
      case 'late': return left !== null && left < 0 ? t(key('late'), { days: -left }) : t(key('late_today'));
      case 'yours':
        if (left === null) return t(key('yours'));
        return left > 0 ? t(key('due'), { days: left }) : t(key('due_today'));
      case 'waiting':
        if (step === 'prepare' && waitsForStatement(row)) return t(key('waiting_statement'));
        return t(key(`waiting.${step}`));
      case 'not_yet':
        if ((step === 'send' || step === 'pay') && row.readiness === 'NOTHING_TO_PAY') return t(key('nothing_owed'));
        // The month is over but the return waits with the statement (business R-30.17): "Nakon pripreme".
        if (step === 'file' && row.statement_expected_until !== null) return t(key('not_yet.send'));
        return t(key(`not_yet.${step}`));
    }
  };
}
