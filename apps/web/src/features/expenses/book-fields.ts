import { KR_COLUMNS, KR_COLUMN_FIELDS, type KrColumn } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';

/** Label key of an expense-book column (business 26.6): the same header the Knjiga rashoda screen shows. */
export const krColumnLabel = (c: KrColumn): MessageKey => `kr.col.${KR_COLUMN_FIELDS[c]}` as MessageKey;

/** The columns an expense may be put in by hand (amortisation rows come from the fixed-asset book). */
export const PICKABLE_COLUMNS = KR_COLUMNS.filter((c) => c !== 'DEPRECIATION');

/** "0.5000" → "50"; null stays empty. */
export const shareToPercent = (share: string | null | undefined): string => {
  if (share === null || share === undefined) return '';
  const pct = Math.round(Number(share) * 10000) / 100;
  return String(pct).replace('.', ',');
};

/** "50" or "50,5" → "0.5050"; empty → null; anything outside 0..100 → undefined (invalid). */
export const percentToShare = (text: string): string | null | undefined => {
  const v = text.trim().replace(',', '.');
  if (v === '') return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(v)) return undefined;
  const n = Number(v);
  if (n < 0 || n > 100) return undefined;
  return (n / 100).toFixed(4);
};
