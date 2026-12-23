import { formatMonth, type FormatLocale } from '@sp/domain';

/** Today in the SP's calendar (Europe/Sarajevo), as `YYYY-MM-DD`. The server uses the same zone for "overdue". */
export const todayIso = (): string => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Sarajevo' });

/** The day of a timestamp in the same zone, as `YYYY-MM-DD`. */
export const dayOf = (timestamp: string): string => new Date(timestamp).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sarajevo' });

/** Calendar-day arithmetic on `YYYY-MM-DD`, free of time zones and DST. */
export function addDaysIso(iso: string, days: number): string {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Calendar months as `YYYY-MM`. */
export const currentMonth = (): string => todayIso().slice(0, 7);
export function shiftMonth(month: string, delta: number): string {
  const [y = 0, m = 1] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}
/** The month the accountant works on in the first days of the next one. */
export const previousMonth = (): string => shiftMonth(currentMonth(), -1);
/** Month picker options, newest first. */
export const recentMonths = (count = 18): string[] => Array.from({ length: count }, (_, i) => shiftMonth(currentMonth(), -i));
export const isMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/** Message params from the API carry months as `YYYY-MM`; show them as a month name in the UI language. */
export function localizeParams<T extends Record<string, unknown> | undefined>(params: T, locale: FormatLocale): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (typeof v === 'number') out[k] = v;
    else if (typeof v === 'string') {
      const m = /^(\d{4})-(\d{2})$/.exec(v);
      out[k] = m ? formatMonth(Number(m[1]), Number(m[2]), locale) : v;
    }
  }
  return out;
}
