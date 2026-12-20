import { dueDate, monthStart, type DueShift } from '@sp/domain';
import { rsConfigStore } from '../taxes/config/rs-config';

/** The legal due dates of a period's payments (business 2.5): day N of the next month, shifted past weekends and holidays. */
export type LegalDues = { income_tax: string; contributions: string; vat: string };

const KEYS = { income_tax: 'rs.income_tax.due_day', contributions: 'rs.contributions.due_day', vat: 'bih.pdv.due_day' } as const;
const FALLBACK_DAY = { income_tax: 10, contributions: 20, vat: 10 } as const;

const cache = new Map<string, LegalDues>();

/**
 * The dates come from the rules, not from obligation rows, so they are known even when the obligations cannot yet be
 * computed (no statement, no JMBG; business 28.13.3, R-28.19). A rule missing for the period falls back to the unshifted
 * seed day rather than hiding the task.
 */
export function legalDues(period: string): LegalDues {
  const hit = cache.get(period);
  if (hit) return hit;
  const [y, m] = period.split('-').map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y;
  const one = (kind: keyof LegalDues): string => {
    try {
      const cfg = rsConfigStore.asOf(monthStart(y, m));
      const holidays = new Set(rsConfigStore.asOf(monthStart(ny, 1)).get<string[]>('rs.holidays'));
      return dueDate(y, m, cfg.get<number>(KEYS[kind]), cfg.get<DueShift>('rs.contributions.due_shift'), holidays);
    } catch {
      return dueDate(y, m, FALLBACK_DAY[kind], 'none', new Set());
    }
  };
  const out = { income_tax: one('income_tax'), contributions: one('contributions'), vat: one('vat') };
  cache.set(period, out);
  return out;
}
