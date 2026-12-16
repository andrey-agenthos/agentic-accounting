import { parseSearchWith, stringifySearchWith } from '@tanstack/react-router';

/**
 * The router's search parser (JSON per value) with one change: a number whose JSON form is not exactly what was in the
 * URL stays a string. `?q=1.50` stays "1.50" and a 19-digit account number keeps every digit instead of becoming a
 * rounded float; `?step=2` still parses to the number 2.
 */
export function parseSearchValue(value: string): unknown {
  const parsed: unknown = JSON.parse(value);
  return typeof parsed === 'number' && String(parsed) !== value ? value : parsed;
}

export const parseSearch = parseSearchWith(parseSearchValue);
export const stringifySearch = stringifySearchWith(JSON.stringify, parseSearchValue);
