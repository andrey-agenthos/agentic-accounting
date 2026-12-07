import Decimal from 'decimal.js';
import type { MoneyString } from './money';

/** Warning thresholds as a share of the annual limit (business 18.2 `limit_threshold`). */
export const LIMIT_THRESHOLDS = [80, 90] as const;
export type LimitThreshold = (typeof LIMIT_THRESHOLDS)[number];

/** Earliest day of the year (1-based) the projection is trusted; before it a single invoice would distort it. */
const PROJECTION_FROM_DAY = 60;

/** AC-2.2.2: exactly the limit is still small, one cent more is over. */
export function isOverLimit(ytd: MoneyString, limit: MoneyString): boolean {
  return new Decimal(ytd).gt(limit);
}

/** The thresholds YTD has reached (>=), lowest first; empty once over the limit (that is its own event). */
export function reachedThresholds(ytd: MoneyString, limit: MoneyString): LimitThreshold[] {
  const share = new Decimal(ytd).div(limit);
  if (share.gt(1)) return [];
  return LIMIT_THRESHOLDS.filter((p) => share.gte(new Decimal(p).div(100)));
}

/** Straight-line year-end income from the YTD at `asOf` (`YYYY-MM-DD`); null when too early in the year to say. */
export function projectYearIncome(ytd: MoneyString, asOf: string): MoneyString | null {
  const year = Number(asOf.slice(0, 4));
  const day = Math.round((Date.UTC(year, Number(asOf.slice(5, 7)) - 1, Number(asOf.slice(8, 10))) - Date.UTC(year, 0, 0)) / 86_400_000);
  if (day < PROJECTION_FROM_DAY) return null;
  const days = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
  return new Decimal(ytd).div(day).times(days).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}
