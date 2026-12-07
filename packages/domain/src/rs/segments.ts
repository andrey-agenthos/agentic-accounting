import { addDays, daysInMonth, ymd } from './calendar';

export type ActivityType = 'PRIMARY' | 'SUPPLEMENTARY' | 'ADDITIONAL';
/** Dated events of an SP in the order they were entered (the later entry wins on the same day, R-2.3a.2). */
export type LifecycleEvent =
  | { kind: 'ACTIVITY'; on: string; activityType: ActivityType; employedElsewhere?: boolean }
  | { kind: 'PAUSE_START'; on: string }
  | { kind: 'PAUSE_END'; on: string }
  | { kind: 'CLOSE'; on: string };

export type Segment = { from: string; to: string; days: number; activityType: ActivityType; employedElsewhere: boolean };

/**
 * Cuts one month into segments at every event inside it (business 02 §2.3a). Days before registration, after closing
 * or inside a pause belong to no segment.
 */
export function buildSegments(input: { year: number; month: number; registrationDate: string; events: readonly LifecycleEvent[] }): Segment[] {
  const { year, month, registrationDate, events } = input;
  const indexed = events.map((e, i) => ({ e, i })).sort((a, b) => a.e.on.localeCompare(b.e.on) || a.i - b.i);
  const close = events.filter((e) => e.kind === 'CLOSE').map((e) => e.on).sort()[0];
  const pauseEvents = indexed.filter((x) => x.e.kind === 'PAUSE_START' || x.e.kind === 'PAUSE_END');
  const out: Segment[] = [];
  const dim = daysInMonth(year, month);
  for (let day = 1; day <= dim; day++) {
    const date = ymd(year, month, day);
    if (date < registrationDate || (close && date > close)) continue;
    const lastPause = [...pauseEvents].reverse().find((x) => x.e.on <= date);
    if (lastPause?.e.kind === 'PAUSE_START') continue;
    const activity = [...indexed].reverse().find((x) => x.e.kind === 'ACTIVITY' && x.e.on <= date)?.e;
    if (!activity || activity.kind !== 'ACTIVITY') continue;
    const employed = activity.employedElsewhere === true;
    const prev = out[out.length - 1];
    if (prev && prev.to === addDays(date, -1) && prev.activityType === activity.activityType && prev.employedElsewhere === employed) {
      prev.to = date;
      prev.days++;
    } else {
      out.push({ from: date, to: date, days: 1, activityType: activity.activityType, employedElsewhere: employed });
    }
  }
  return out;
}
