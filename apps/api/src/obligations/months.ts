/** Month arithmetic on `YYYY-MM` strings and ISO dates; no time zone surprises (Europe/Sarajevo for "today"). */
const TZ = 'Europe/Sarajevo';

export const todayIso = (now: Date = new Date()): string => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now);
export const monthOf = (iso: string): string => iso.slice(0, 7);
export const currentMonth = (now?: Date): string => monthOf(todayIso(now));

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}
export const previousMonth = (now?: Date): string => addMonths(currentMonth(now), -1);

export const monthStart = (month: string): string => `${month}-01`;
export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}
/** Due date in the month after `period` (the charge is paid the following month, business 8.1). */
export const dueDate = (period: string, day: number): string => `${addMonths(period, 1)}-${String(Math.min(day, 28)).padStart(2, '0')}`;

export const addDays = (iso: string, n: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
