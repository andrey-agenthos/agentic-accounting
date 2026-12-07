import { describe, expect, it } from 'vitest';
import { isOverLimit, projectYearIncome, reachedThresholds } from './over-limit';

describe('over limit', () => {
  it('exactly the limit is small, one cent more is over (AC-2.2.2)', () => {
    expect(isOverLimit('100000.00', '100000.00')).toBe(false);
    expect(isOverLimit('100000.01', '100000.00')).toBe(true);
  });
  it('lists the thresholds reached, none once over the limit', () => {
    expect(reachedThresholds('79999.99', '100000.00')).toEqual([]);
    expect(reachedThresholds('80000.00', '100000.00')).toEqual([80]);
    expect(reachedThresholds('90000.00', '100000.00')).toEqual([80, 90]);
    expect(reachedThresholds('100000.00', '100000.00')).toEqual([80, 90]);
    expect(reachedThresholds('100000.01', '100000.00')).toEqual([]);
  });
  it('projects straight-line to year end, and not before day 60', () => {
    expect(projectYearIncome('50000.00', '2026-01-31')).toBeNull();
    // Day 182 of 365: 50,000 / 182 * 365 = 100,274.73.
    expect(projectYearIncome('50000.00', '2026-07-01')).toBe('100274.73');
    expect(projectYearIncome('0.00', '2026-07-01')).toBe('0.00');
  });
});
