import { describe, expect, it } from 'vitest';
import {
  bracketsCalculator, CalcConfigMissingError, contributionsCalculator, calcCumulativeTax, limitCalculator, netCalculator, type RsRules,
} from './calculators';

/** Test fixture only: the seed of business 02 (the app reads these from config). */
const rules: RsRules = {
  small_sp: { annual_limit: '100000.00' },
  income_tax: {
    brackets: [
      { from: '0', to: '30000', fixed: '600' },
      { from: '30000', to: '50000', rate: '0.02' },
      { from: '50000', to: '60000', fixed: '1200' },
      { from: '60000', to: '100000', rate: '0.02' },
    ],
  },
  contributions: {
    rates: { PIO: '0.185', ZO: '0.102', ZZ: '0.006', DZ: '0.017' },
    base_share: { PRIMARY: '0.70', SUPPLEMENTARY: '0.30', ADDITIONAL: '0.30', ADDITIONAL_EMPLOYED: '0.00' },
    lines: { PRIMARY: ['PIO', 'ZO', 'ZZ', 'DZ'], SUPPLEMENTARY: ['PIO'], ADDITIONAL: ['PIO'], ADDITIONAL_EMPLOYED: [] },
  },
  salary: { avg_gross_monthly: { '2024': '2146', '2025': '2349' }, reference_year_offset: -1 },
  bigger: { standard_rate: '0.10', pdv_rate: '0.17', pdv_threshold: '100000.00', small_value_limit: '1000.00' },
};

describe('calcCumulativeTax', () => {
  it('ramps linearly in the first bracket (2 % up to 600)', () => {
    expect(calcCumulativeTax('300.00', rules).tax).toBe('6.00');
    expect(calcCumulativeTax('1500.00', rules).tax).toBe('30.00');
    expect(calcCumulativeTax('30000.00', rules).tax).toBe('600.00');
  });
  it('has no gap above 30,000 (bracket bounds are lower-exclusive)', () => {
    expect(calcCumulativeTax('30000.50', rules).tax).toBe('600.01');
  });
  it('is flat in the fixed bracket and 2 % again above 60,000', () => {
    expect(calcCumulativeTax('50000.00', rules).tax).toBe('1000.00');
    expect(calcCumulativeTax('50000.01', rules).tax).toBe('1200.00');
    expect(calcCumulativeTax('60000.01', rules).tax).toBe('1200.00');
    expect(calcCumulativeTax('100000.00', rules).tax).toBe('2000.00');
  });
  it('refuses to compute above the limit', () => {
    expect(calcCumulativeTax('100000.01', rules)).toMatchObject({ tax: null, over_limit: true });
  });
  it('is zero for zero or negative income', () => {
    expect(calcCumulativeTax('0.00', rules).tax).toBe('0.00');
  });
});

describe('limitCalculator', () => {
  it('AC-20.1: 48,320 gives tax 966.40 and 48 % used', () => {
    const r = limitCalculator({ collected: '48320.00' }, rules);
    expect(r.tax_now).toBe('966.40');
    expect(Number(r.used_share) * 100).toBeCloseTo(48.32, 2);
    expect(r.remaining).toBe('51680.00');
    expect(r.warn).toBe(false);
  });
  it('AC-20.2: 55,000 gives tax 1,200.00', () => {
    expect(limitCalculator({ collected: '55000.00' }, rules).tax_now).toBe('1200.00');
  });
  it('shows the effect of planned income', () => {
    const r = limitCalculator({ collected: '48320.00', planned: '5000.00' }, rules);
    expect(r.after).toMatchObject({ total: '53320.00', tax: '1200.00', extra_tax: '233.60', remaining: '46680.00', over_limit: false });
  });
  it('flags the red bar above 90 % and the limit above 100 %', () => {
    expect(limitCalculator({ collected: '90000.01' }, rules).warn).toBe(true);
    expect(limitCalculator({ collected: '90000.00' }, rules).warn).toBe(false);
    const over = limitCalculator({ collected: '100000.01', planned: '1.00' }, rules);
    expect(over).toMatchObject({ over_limit: true, tax_now: null, remaining: '0.00' });
    expect(over.after).toMatchObject({ over_limit: true, tax: null, extra_tax: null });
  });
});

describe('contributionsCalculator', () => {
  it('AC-20.3: PRIMARY, 12 months, 2026 gives 509.74 a month and 6,116.88', () => {
    const r = contributionsCalculator({ activity: 'PRIMARY', months: 12, year: 2026 }, rules);
    expect(r.salary).toBe('2349.00');
    expect(r.base).toBe('1644.30');
    expect(r.lines).toEqual([
      { code: 'PIO', rate: '0.185', amount: '304.20' },
      { code: 'ZO', rate: '0.102', amount: '167.72' },
      { code: 'ZZ', rate: '0.006', amount: '9.87' },
      { code: 'DZ', rate: '0.017', amount: '27.95' },
    ]);
    expect(r.monthly_total).toBe('509.74');
    expect(r.total).toBe('6116.88');
  });
  it('SUPPLEMENTARY has only PIO on 30 %', () => {
    const r = contributionsCalculator({ activity: 'SUPPLEMENTARY', months: 1, year: 2026 }, rules);
    expect(r.base).toBe('704.70');
    expect(r.monthly_total).toBe('130.37');
  });
  it('ADDITIONAL_EMPLOYED owes nothing', () => {
    const r = contributionsCalculator({ activity: 'ADDITIONAL_EMPLOYED', months: 12, year: 2026 }, rules);
    expect(r.lines).toEqual([]);
    expect(r.total).toBe('0.00');
  });
  it('fails visibly when the reference-year salary is missing (no fallback to an older year)', () => {
    expect(() => contributionsCalculator({ activity: 'PRIMARY', months: 12, year: 2027 }, rules)).toThrow(CalcConfigMissingError);
  });
});

describe('netCalculator', () => {
  it('is income minus tax, contributions for the months and expenses', () => {
    const r = netCalculator({ income: '48320.00', start_month: 1, end_month: 12, expenses: '1000.00', activity: 'PRIMARY', year: 2026 }, rules);
    expect(r.tax).toBe('966.40');
    expect(r.contributions).toBe('6116.88');
    expect(r.net).toBe(String((48320 - 966.4 - 6116.88 - 1000).toFixed(2)));
  });
  it('counts only the months from the start month', () => {
    const r = netCalculator({ income: '10000.00', start_month: 10, end_month: 12, activity: 'SUPPLEMENTARY', year: 2026 }, rules);
    expect(r.contribution_months).toBe(3);
    expect(r.contributions).toBe('391.11');
  });
  it('has no net above the limit', () => {
    expect(netCalculator({ income: '120000.00', start_month: 1, end_month: 12, activity: 'PRIMARY', year: 2026 }, rules)).toMatchObject({ net: null, over_limit: true });
  });
});

describe('bracketsCalculator', () => {
  it('marks the applicable bracket and lists the cumulative tax at each top', () => {
    const r = bracketsCalculator({ income: '48320.00' }, rules);
    expect(r.rows.map((b) => b.applicable)).toEqual([false, true, false, false]);
    expect(r.rows.map((b) => b.tax_at_top)).toEqual(['600.00', '1000.00', '1200.00', '2000.00']);
    expect(r.tax).toBe('966.40');
    expect(r.max).toBe('100000.00');
  });
  it('marks nothing at zero income', () => {
    expect(bracketsCalculator({ income: '0.00' }, rules).rows.some((b) => b.applicable)).toBe(false);
  });
});
