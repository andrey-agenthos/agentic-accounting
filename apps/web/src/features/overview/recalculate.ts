import type { TFunction } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { toast } from '@sp/ui';
import { useQueryClient } from '@tanstack/react-query';
import { recalculateObligations } from '@/api';
import { errorText } from '@/shared/error-text';

/** What a recalculation changed, in words. */
const recalculatedText = (t: TFunction, r: { created: number; updated: number }): string =>
  r.created === 0 && r.updated === 0 ? t('obligation.recalculate_nothing') : t('obligation.recalculate_done', { created: r.created, changed: r.updated });

/**
 * "Preračunaj obaveze" (business 8.6): recalculates the month on screen for the given entrepreneurs, refreshes the overview,
 * the entrepreneurs' obligations and "Čeka vas" (all under `['firm']` and `['sp', id]`) and returns what changed. Shows no
 * toast: the bulk run reports it with the other actions.
 */
export function useRecalculateMonth(month: string): (spIds: readonly string[]) => Promise<string> {
  const t = useT();
  const qc = useQueryClient();
  return async (spIds) => {
    try {
      return recalculatedText(t, await recalculateObligations(month, [...spIds]));
    } finally {
      await Promise.all([qc.invalidateQueries({ queryKey: ['firm'] }), ...spIds.map((id) => qc.invalidateQueries({ queryKey: ['sp', id] }))]);
    }
  };
}

/** The same for a button of its own: says the result, or the error, in a toast. */
export function useRecalculate(month: string): (spIds: readonly string[]) => Promise<void> {
  const t = useT();
  const recalculate = useRecalculateMonth(month);
  return async (spIds) => {
    try {
      toast.success(await recalculate(spIds));
    } catch (e) {
      toast.error(errorText(t, e));
      throw e;
    }
  };
}
