import { describe, expect, it } from 'vitest';
import type { RsRules } from './calculators';
import {
  compareCalculator, depreciationCalculator, profitTaxCalculator, vatAmountCalculator, vatMonthCalculator, vatThresholdCalculator,
} from './calculators-bigger';

/** Test fixture only: the seeds of business 02 and 26 (the app reads these from config). */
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
  salary: { avg_gross_monthly: { '2025': '2349' }, reference_year_offset: -1 },
  bigger: { standard_rate: '0.10', pdv_rate: '0.17', pdv_threshold: '100000.00', small_value_limit: '1000.00' },
};

describe('compareCalculator (20.4 Paušal ili knjige)', () => {
  it('AC-20.4: low expenses keep the lump sum cheaper and give the break-even', () => {
    const r = compareCalculator({ income: '48320', expenses: '20000' }, rules);
    expect(r).toMatchObject({ small_tax: '966.40', standard_tax: '2832.00', difference: '-1865.60', better: 'SMALL', break_even_expenses: '38656.00', break_even_share: '0.8' });
  });
  it('is equal exactly at the break-even', () => {
    const r = compareCalculator({ income: '55000', expenses: '43000' }, rules);
    expect(r).toMatchObject({ small_tax: '1200.00', standard_tax: '1200.00', better: 'EQUAL' });
  });
  it('offers only the books above the limit', () => {
    const r = compareCalculator({ income: '120000', expenses: '50000' }, rules);
    expect(r).toMatchObject({ small_available: false, small_tax: null, difference: null, better: 'STANDARD', standard_tax: '7000.00', break_even_expenses: null });
  });
  it('never taxes a loss', () => {
    expect(compareCalculator({ income: '10000', expenses: '15000' }, rules)).toMatchObject({ profit: '0.00', standard_tax: '0.00', better: 'STANDARD' });
  });
});

describe('profitTaxCalculator (20.4 Porez na dobit)', () => {
  it('AC-20.5: projects six months to the year and spreads what is left', () => {
    const r = profitTaxCalculator({ income: '60000', expenses: '24000', through_month: 6, advances_paid: '1500' }, rules);
    expect(r).toMatchObject({
      profit: '36000.00', tax_to_date: '3600.00', projected_profit: '72000.00', projected_tax: '7200.00',
      balance: '5700.00', suggested_advance: '950.00', next_year_advance: '600.00',
    });
  });
  it('shows an overpayment as a negative balance and has no advance in December', () => {
    const r = profitTaxCalculator({ income: '30000', expenses: '20000', through_month: 12, advances_paid: '1500' }, rules);
    expect(r).toMatchObject({ projected_tax: '1000.00', balance: '-500.00', suggested_advance: null });
  });
});

describe('vatAmountCalculator', () => {
  it('adds 17 % to a net amount', () => {
    expect(vatAmountCalculator({ amount: '1000', from: 'NET' }, rules)).toMatchObject({ net: '1000.00', vat: '170.00', gross: '1170.00' });
  });
  it('takes PDV out of a gross amount so the parts add up', () => {
    expect(vatAmountCalculator({ amount: '1170', from: 'GROSS' }, rules)).toMatchObject({ net: '1000.00', vat: '170.00', gross: '1170.00' });
    expect(vatAmountCalculator({ amount: '100', from: 'GROSS' }, rules)).toMatchObject({ net: '85.47', vat: '14.53', gross: '100.00' });
  });
});

describe('vatMonthCalculator (26.5.5 worked example)', () => {
  it('AC-20.6: owes, carries a credit, then uses it', () => {
    expect(vatMonthCalculator({ output: '1700', input: '340' })).toMatchObject({ due: '1360.00', credit_out: '0.00' });
    expect(vatMonthCalculator({ output: '170', input: '510' })).toMatchObject({ due: '0.00', credit_out: '340.00' });
    expect(vatMonthCalculator({ output: '1020', input: '0', credit_in: '340' })).toMatchObject({ due: '680.00' });
  });
  it('applies a signed adjustment', () => {
    expect(vatMonthCalculator({ output: '100', input: '0', adjustment: '-30' })).toMatchObject({ due: '70.00', adjustment: '-30.00' });
  });
});

describe('vatThresholdCalculator', () => {
  it('warns above 90 % and shows when planned income crosses the threshold', () => {
    const r = vatThresholdCalculator({ collected: '95000', planned: '10000' }, rules);
    expect(r).toMatchObject({ used_share: '0.95', warn: true, over: false, remaining: '5000.00' });
    expect(r.after).toMatchObject({ total: '105000.00', over: true, remaining: '0.00' });
  });
});

describe('depreciationCalculator', () => {
  it('AC-20.7: 6,000 bought in March 2026 over 5 years (AC-26.6)', () => {
    const r = depreciationCalculator({ value: '6000', acquired_year: 2026, acquired_month: 3, life_years: 5 }, rules);
    expect(r.rate_percent).toBe('20');
    expect(r.rows[0]).toEqual({ year: 2026, months: 9, amount: '900.00', accumulated: '900.00', remaining: '5100.00' });
    expect(r.rows.map((x) => x.amount)).toEqual(['900.00', '1200.00', '1200.00', '1200.00', '1200.00', '300.00']);
    expect(r.rows.at(-1)?.remaining).toBe('0.00');
    expect(r.small_value).toBe(false);
  });
  it('takes an explicit rate and flags small items', () => {
    const r = depreciationCalculator({ value: '800', acquired_year: 2026, acquired_month: 12, life_years: 5, rate_percent: '50' }, rules);
    expect(r).toMatchObject({ rate_percent: '50', small_value: true });
    expect(r.rows.map((x) => x.amount)).toEqual(['0.00', '400.00', '400.00']);
  });
});
