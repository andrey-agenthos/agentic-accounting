/** Dates are ISO `YYYY-MM-DD` strings; everything is computed in UTC so the time zone never moves a day. */
const toUtc = (iso: string): Date => new Date(`${iso}T00:00:00Z`);
const toIso = (d: Date): string => d.toISOString().slice(0, 10);

export const addDays = (iso: string, n: number): string => toIso(new Date(toUtc(iso).getTime() + n * 86_400_000));
export const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();
export const ymd = (year: number, month: number, day: number): string => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
export const monthStart = (year: number, month: number): string => ymd(year, month, 1);
export const monthEnd = (year: number, month: number): string => ymd(year, month, daysInMonth(year, month));
/** 0 = Sunday. */
export const weekday = (iso: string): number => toUtc(iso).getUTCDay();
export const isWeekend = (iso: string): boolean => weekday(iso) === 0 || weekday(iso) === 6;
export const daysBetween = (from: string, to: string): number => Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000);

/** Monday to Friday between two dates, both ends inclusive (hours on form 1002 = weekdays x 8). */
export function weekdaysBetween(from: string, to: string): number {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (!isWeekend(d)) n++;
  return n;
}

export type DueShift = 'none' | 'next_business_day';

/** Due date of a period: day `dueDay` of the following month, shifted past weekends and holidays (business 02 §2.5). */
export function dueDate(year: number, month: number, dueDay: number, shift: DueShift, holidays: ReadonlySet<string>): string {
  const ny = month === 12 ? year + 1 : year;
  const nm = month === 12 ? 1 : month + 1;
  let d = ymd(ny, nm, Math.min(dueDay, daysInMonth(ny, nm)));
  if (shift === 'next_business_day') while (isWeekend(d) || holidays.has(d)) d = addDays(d, 1);
  return d;
}
