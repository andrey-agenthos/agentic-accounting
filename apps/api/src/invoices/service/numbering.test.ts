import { describe, expect, it } from 'vitest';
import { formatNumber, parseNumber, seriesYear } from './numbering';

const seed = { pattern: '{N}/{YYYY}', width: 3, resetYearly: true };

describe('numbering patterns', () => {
  it('formats the seed pattern, a short year and a free prefix and suffix', () => {
    expect(formatNumber(seed, 42, '2026-12-07')).toBe('042/2026');
    expect(formatNumber({ pattern: 'P-{N}/{YYYY}', width: 3, resetYearly: true }, 1, '2027-01-05')).toBe('P-001/2027');
    expect(formatNumber({ pattern: 'FA{YY}-{N}-BL', width: 5, resetYearly: true }, 7, '2026-03-01')).toBe('FA26-00007-BL');
    expect(formatNumber({ pattern: '{N}', width: 1, resetYearly: false }, 1234, '2026-03-01')).toBe('1234');
  });

  it('parses what it formats and rejects legacy free text', () => {
    expect(parseNumber('{N}/{YYYY}', '042/2026')).toEqual({ seq: 42, year: 2026 });
    expect(parseNumber('P-{N}/{YYYY}', 'P-001/2027')).toEqual({ seq: 1, year: 2027 });
    expect(parseNumber('FA{YY}-{N}-BL', 'FA26-00007-BL')).toEqual({ seq: 7, year: 2026 });
    expect(parseNumber('{N}', '15')).toEqual({ seq: 15 });
    expect(parseNumber('{N}/{YYYY}', 'P-001/2027')).toBeUndefined();
    expect(parseNumber('{N}/{YYYY}', 'legacy-7')).toBeUndefined();
  });

  it('keeps one series per year, or one for ever', () => {
    expect(seriesYear('2026-12-07', true)).toBe(2026);
    expect(seriesYear('2026-12-07', false)).toBe(0);
  });
});
