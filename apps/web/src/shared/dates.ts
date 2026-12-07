/** Today in the SP's calendar (Europe/Sarajevo), as `YYYY-MM-DD`. The server uses the same zone for "overdue". */
export const todayIso = (): string => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Sarajevo' });

/** Calendar-day arithmetic on `YYYY-MM-DD`, free of time zones and DST. */
export function addDaysIso(iso: string, days: number): string {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
