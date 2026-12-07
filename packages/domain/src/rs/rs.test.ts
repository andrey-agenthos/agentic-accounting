import { describe, expect, it } from 'vitest';
import { ConfigMissingError, ConfigStore } from './config';
import { dueDate } from './calendar';
import { calcContributions, readContributionRules } from './contributions';
import { cumulativeTax, monthlyIncomeTax, type Bracket } from './income-tax';
import { applyCredits, obligationState } from './obligations';
import { buildSegments, type LifecycleEvent } from './segments';

const rules = () => ({
  rates: { PIO: '0.185', ZO: '0.102', ZZ: '0.006', DZ: '0.017' },
  baseShare: { PRIMARY: '0.70', SUPPLEMENTARY: '0.30', ADDITIONAL: '0.30', ADDITIONAL_EMPLOYED: '0.00' },
  lines: { PRIMARY: ['PIO', 'ZO', 'ZZ', 'DZ'], SUPPLEMENTARY: ['PIO'], ADDITIONAL: ['PIO'], ADDITIONAL_EMPLOYED: [] },
  salary: '2349.00', salaryYear: 2025,
} as const) as unknown as Parameters<typeof calcContributions>[3];
const act = (on: string, activityType: 'PRIMARY' | 'SUPPLEMENTARY' | 'ADDITIONAL' = 'PRIMARY'): LifecycleEvent => ({ kind: 'ACTIVITY', on, activityType });
const calc = (y: number, m: number, reg: string, events: LifecycleEvent[]) => calcContributions(y, m, buildSegments({ year: y, month: m, registrationDate: reg, events }), rules());

describe('contributions', () => {
  it('worked example: PRIMARY full month 2026 (AC-15.1)', () => {
    const r = calc(2026, 10, '2020-01-01', [act('2020-01-01')]);
    expect(r.segments[0]).toMatchObject({ base: '1644.30' });
    expect(r.segments[0]!.lines.map((l) => l.amount)).toEqual(['304.20', '167.72', '9.87', '27.95']);
    expect(r.total).toBe('509.74');
  });
  it('SUPPLEMENTARY full month', () => {
    const r = calc(2026, 7, '2020-01-01', [act('2020-01-01', 'SUPPLEMENTARY')]);
    expect(r.segments[0]!.base).toBe('704.70');
    expect(r.total).toBe('130.37');
  });
  it('registration on 2026-03-15 prorates March by days (AC-2.3.1)', () => {
    expect(calc(2026, 3, '2026-03-15', [act('2026-03-15')]).segments[0]!.base).toBe('901.71');
    expect(buildSegments({ year: 2026, month: 2, registrationDate: '2026-03-15', events: [act('2026-03-15')] })).toEqual([]);
  });
  it('activity change inside June splits it into two segments (AC-2.3.3)', () => {
    const r = calc(2026, 6, '2020-01-01', [act('2020-01-01'), act('2026-06-11', 'SUPPLEMENTARY')]);
    expect(r.segments.map((s) => [s.activity, s.days, s.base])).toEqual([['PRIMARY', 10, '548.10'], ['SUPPLEMENTARY', 20, '469.80']]);
    expect(r.segments[0]!.lines.map((l) => l.amount)).toEqual(['101.40', '55.91', '3.29', '9.32']);
    expect(r.segments[1]!.lines[0]!.amount).toBe('86.91');
    expect(r.total).toBe('256.83');
    expect(calc(2026, 7, '2020-01-01', [act('2020-01-01'), act('2026-06-11', 'SUPPLEMENTARY')]).total).toBe('130.37');
  });
  it('a pause without an end prorates August to 20 days and removes September (AC-2.3.4)', () => {
    const ev: LifecycleEvent[] = [act('2020-01-01'), { kind: 'PAUSE_START', on: '2026-08-21' }];
    expect(buildSegments({ year: 2026, month: 8, registrationDate: '2020-01-01', events: ev })[0]!.days).toBe(20);
    expect(buildSegments({ year: 2026, month: 9, registrationDate: '2020-01-01', events: ev })).toEqual([]);
  });
  it('closing day is the last active day (R-2.3.4)', () => {
    const s = buildSegments({ year: 2026, month: 5, registrationDate: '2020-01-01', events: [act('2020-01-01'), { kind: 'CLOSE', on: '2026-05-12' }] });
    expect(s).toMatchObject([{ from: '2026-05-01', to: '2026-05-12', days: 12 }]);
  });
  it('an employed owner with an ADDITIONAL activity pays nothing (Q-RS-04)', () => {
    const r = calc(2026, 5, '2020-01-01', [{ kind: 'ACTIVITY', on: '2020-01-01', activityType: 'ADDITIONAL', employedElsewhere: true }]);
    expect(r.total).toBe('0.00');
  });
  it('the later entered event wins on the same day (R-2.3a.2)', () => {
    const s = buildSegments({ year: 2026, month: 6, registrationDate: '2020-01-01', events: [act('2020-01-01'), act('2026-06-11', 'SUPPLEMENTARY'), act('2026-06-11', 'ADDITIONAL')] });
    expect(s.at(-1)!.activityType).toBe('ADDITIONAL');
  });
});

describe('income tax', () => {
  const b: Bracket[] = [{ from: 0, to: 30000, fixed: 600 }, { from: 30000, to: 50000, rate: 0.02 }, { from: 50000, to: 60000, fixed: 1200 }, { from: 60000, to: 100000, rate: 0.02 }];
  it('worked example 300/1200/5000/400', () => {
    const ytd = [300, 1500, 6500, 6900];
    expect(ytd.map((y) => cumulativeTax(String(y), b))).toEqual(['6.00', '30.00', '130.00', '138.00']);
    const monthly = ytd.map((y, i) => (monthlyIncomeTax(String(y), String(ytd[i - 1] ?? 0), b) as { tax: string }).tax);
    expect(monthly).toEqual(['6.00', '24.00', '100.00', '8.00']);
  });
  it('AC-15.3 and AC-15.4', () => {
    expect(monthlyIncomeTax('33000', '30000', b)).toMatchObject({ tax: '60.00', cum_ytd: '660.00', cum_prev: '600.00' });
    expect(monthlyIncomeTax('52000', '48000', b)).toMatchObject({ tax: '240.00' });
  });
  it('has no gap at 30000.50 and flags over the limit', () => {
    expect(cumulativeTax('30000.50', b)).toBe('600.01');
    expect(monthlyIncomeTax('100000.01', '99000', b)).toEqual({ overLimit: true });
  });
});

describe('due dates and states', () => {
  const holidays = new Set(['2026-11-20']);
  it('moves a due date off weekends and holidays', () => {
    expect(dueDate(2026, 3, 20, 'next_business_day', new Set())).toBe('2026-04-20');
    expect(dueDate(2026, 10, 20, 'none', new Set())).toBe('2026-11-20');
    expect(dueDate(2026, 10, 20, 'next_business_day', holidays)).toBe('2026-11-23');
    expect(dueDate(2026, 12, 10, 'next_business_day', new Set())).toBe('2027-01-11');
  });
  it('evaluates the state', () => {
    const base = { amount: '100.00', paid: '0.00', due: '2026-11-20', monthEnd: '2026-10-31', dueSoonDays: 15 };
    expect(obligationState({ ...base, today: '2026-10-20' })).toBe('UPCOMING');
    expect(obligationState({ ...base, today: '2026-11-01' })).toBe('OPEN');
    expect(obligationState({ ...base, today: '2026-11-10' })).toBe('DUE_SOON');
    expect(obligationState({ ...base, today: '2026-11-21' })).toBe('LATE');
    expect(obligationState({ ...base, today: '2026-11-21', paid: '40.00' })).toBe('PAID_PARTLY');
    expect(obligationState({ ...base, today: '2026-11-21', paid: '100.00' })).toBe('PAID');
  });
  it('rolls an overpayment into the next obligations', () => {
    const r = applyCredits([
      { calculated: '100.00', paid: '150.00', frozen: true, amount: '100.00' },
      { calculated: '30.00', paid: '0.00', frozen: false, amount: '0.00' },
      { calculated: '100.00', paid: '0.00', frozen: false, amount: '0.00' },
    ]);
    expect(r.map((x) => [x.amount, x.credit])).toEqual([['100.00', '0.00'], ['0.00', '30.00'], ['80.00', '20.00']]);
  });
});

describe('config', () => {
  const store = new ConfigStore([{ key: 'k', value: 1, valid_from: '2025-01-01', valid_to: '2025-12-31' }, { key: 'k', value: 2, valid_from: '2026-01-01' }, { key: 'rs.salary.reference_year_offset', value: -1, valid_from: '2000-01-01' }]);
  it('resolves by date and never falls back (AC-2.1.1)', () => {
    expect(store.asOf('2025-06-01').get('k')).toBe(1);
    expect(store.asOf('2026-06-01').get('k')).toBe(2);
    expect(() => store.asOf('2024-06-01').get('k')).toThrow(ConfigMissingError);
    expect(() => readContributionRules(store.asOf('2027-01-01'), 2027)).toThrow(ConfigMissingError);
  });
  it('rejects overlapping rows and records the snapshot', () => {
    expect(() => new ConfigStore([{ key: 'a', value: 1, valid_from: '2025-01-01' }, { key: 'a', value: 2, valid_from: '2026-01-01' }])).toThrow();
    const r = store.asOf('2026-01-02');
    r.get('k');
    expect(r.snapshot()).toEqual({ k: { value: 2, valid_from: '2026-01-01' } });
  });
});
