import Decimal from 'decimal.js';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

/** Decimal string with exactly two fraction digits, e.g. "1234.50" (business spec 04, tech spec 02 §2.7). */
export type MoneyString = string;

export function money(value: string | number | Decimal): MoneyString {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function addMoney(...values: readonly MoneyString[]): MoneyString {
  return money(values.reduce((sum, v) => sum.plus(v), new Decimal(0)));
}

export function subMoney(a: MoneyString, b: MoneyString): MoneyString {
  return money(new Decimal(a).minus(b));
}

export function mulMoney(a: MoneyString, factor: string | number): MoneyString {
  return money(new Decimal(a).times(factor));
}

export function compareMoney(a: MoneyString, b: MoneyString): number {
  return new Decimal(a).comparedTo(b);
}

/** Accepts "1234,56", "1.234,56" and "1234.56" (tech spec 06 §6.6). Returns undefined when not a number. */
export function parseMoneyInput(text: string): MoneyString | undefined {
  const trimmed = text.trim().replace(/\s|KM|BAM/gi, '');
  if (trimmed === '') return undefined;
  let normalized = trimmed;
  const lastComma = trimmed.lastIndexOf(',');
  const lastDot = trimmed.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    normalized =
      lastComma > lastDot
        ? trimmed.replaceAll('.', '').replace(',', '.')
        : trimmed.replaceAll(',', '');
  } else if (lastComma > -1) {
    normalized = trimmed.replace(',', '.');
  }
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return undefined;
  return money(normalized);
}
