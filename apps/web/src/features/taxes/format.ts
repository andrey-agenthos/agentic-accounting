import Decimal from 'decimal.js';

/** "0.017" -> "1,7": decimal arithmetic on the string, never float multiplication ("1,7000000000000002"). */
export const pct = (rate: string): string => new Decimal(rate).times(100).toString().replace('.', ',');
