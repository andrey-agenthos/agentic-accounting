import { useT } from '@sp/messages/react';
import { toast } from '@sp/ui';
import { useQueryClient } from '@tanstack/react-query';
import { recalculateObligations } from '@/api';
import { errorText } from '@/shared/error-text';

/**
 * "Preračunaj obaveze" (business 8.6): recalculates the month on screen for the given entrepreneurs, says what changed
 * and refreshes the overview, the entrepreneurs' obligations and "Čeka vas" (all under `['firm']` and `['sp', id]`).
 */
export function useRecalculate(month: string): (spIds: readonly string[]) => Promise<void> {
  const t = useT();
  const qc = useQueryClient();
  return async (spIds) => {
    try {
      const r = await recalculateObligations(month, [...spIds]);
      if (r.created === 0 && r.updated === 0) toast(t('obligation.recalculate_nothing'));
      else toast.success(t('obligation.recalculate_done', { created: r.created, changed: r.updated }));
    } catch (e) {
      toast.error(errorText(t, e));
      throw e;
    } finally {
      await Promise.all([qc.invalidateQueries({ queryKey: ['firm'] }), ...spIds.map((id) => qc.invalidateQueries({ queryKey: ['sp', id] }))]);
    }
  };
}
