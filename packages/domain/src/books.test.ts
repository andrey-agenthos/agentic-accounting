import { describe, expect, it } from 'vitest';
import { calcVatMonths, capitalGain, depreciationMonths, krSplit, vatShareOfPayment, yearlyDepreciation } from './books';

describe('PDV (business 26.5.5)', () => {
  it('runs the worked example: October owed, November credit, December owed less the credit', () => {
    const r = calcVatMonths([
      { output: '1700.00', input: '340.00', adjustment: '0.00' },
      { output: '170.00', input: '510.00', adjustment: '0.00' },
      { output: '1020.00', input: '0.00', adjustment: '0.00' },
    ]);
    expect(r.map((m) => m.due)).toEqual(['1360.00', '0.00', '680.00']);
    expect(r[1]!.creditOut).toBe('340.00');
    expect(r[2]!.creditOut).toBe('0.00');
  });

  it('applies a signed adjustment', () => {
    expect(calcVatMonths([{ output: '100.00', input: '0.00', adjustment: '-30.00' }])[0]!.due).toBe('70.00');
  });
});

describe('PDV share of payments (AC-26.5)', () => {
  it('splits 1,170.00 paid in two halves into 85.00 + 85.00', () => {
    const first = vatShareOfPayment({ invoiceTotal: '1170.00', invoiceVat: '170.00', paid: '585.00', vatAlreadyBooked: '0.00', settles: false });
    const last = vatShareOfPayment({ invoiceTotal: '1170.00', invoiceVat: '170.00', paid: '585.00', vatAlreadyBooked: first, settles: true });
    expect([first, last]).toEqual(['85.00', '85.00']);
  });

  it('lets the settling payment absorb the rounding', () => {
    const a = vatShareOfPayment({ invoiceTotal: '100.00', invoiceVat: '14.53', paid: '33.33', vatAlreadyBooked: '0.00', settles: false });
    const b = vatShareOfPayment({ invoiceTotal: '100.00', invoiceVat: '14.53', paid: '33.33', vatAlreadyBooked: a, settles: false });
    const c = vatShareOfPayment({ invoiceTotal: '100.00', invoiceVat: '14.53', paid: '33.34', vatAlreadyBooked: (Number(a) + Number(b)).toFixed(2), settles: true });
    expect((Number(a) + Number(b) + Number(c)).toFixed(2)).toBe('14.53');
  });

  it('is zero without PDV', () => {
    expect(vatShareOfPayment({ invoiceTotal: '100.00', invoiceVat: '0.00', paid: '100.00', vatAlreadyBooked: '0.00', settles: true })).toBe('0.00');
  });
});

describe('Knjiga rashoda split (26.6)', () => {
  it('puts PDV in 13 and splits the base by the deductible share', () => {
    expect(krSplit({ amount: '117.00', vat: '17.00', deductibleShare: '0.5' })).toEqual({ base: '100.00', vat: '17.00', recognized: '50.00', notRecognized: '50.00' });
    expect(krSplit({ amount: '40.00', vat: '0.00', deductibleShare: null })).toEqual({ base: '40.00', vat: '0.00', recognized: '40.00', notRecognized: '0.00' });
  });
});

describe('depreciation (AC-26.6)', () => {
  const asset = { acquisitionValue: '6000.00', accumulated: '0.00', ratePercent: '20', acquiredOn: '2026-03-15', disposedOn: null };
  it('starts the month after acquisition', () => {
    expect(depreciationMonths({ ...asset, year: 2026 })).toBe(9);
    expect(yearlyDepreciation({ ...asset, year: 2026 })).toBe('900.00');
    expect(yearlyDepreciation({ ...asset, accumulated: '900.00', year: 2027 })).toBe('1200.00');
  });
  it('never goes below zero and stops at disposal', () => {
    expect(yearlyDepreciation({ ...asset, accumulated: '5700.00', year: 2031 })).toBe('300.00');
    expect(depreciationMonths({ ...asset, disposedOn: '2027-06-30', year: 2027 })).toBe(6);
    expect(depreciationMonths({ ...asset, year: 2025 })).toBe(0);
  });
  it('computes the capital gain', () => {
    expect(capitalGain('2000.00', '2400.00')).toBe('-400.00');
  });
});
