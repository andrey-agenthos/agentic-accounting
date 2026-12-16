import { describe, expect, it } from 'vitest';
import { parseSearch, parseSearchValue, stringifySearch } from './search-params';

describe('router search params', () => {
  it('keeps numbers exactly as typed', () => {
    expect(parseSearchValue('1.50')).toBe('1.50');
    expect(parseSearchValue('5551234567890123456')).toBe('5551234567890123456');
    expect(parseSearchValue('2')).toBe(2);
    expect(parseSearchValue('true')).toBe(true);
  });

  it('round-trips a numeric-looking query', () => {
    for (const q of ['19468.71', '1.50', '5551234567890123456', 'acme']) {
      expect(parseSearch(stringifySearch({ q }))).toEqual({ q });
    }
  });
});
