import { describe, expect, it } from 'vitest';
import { scoreLine, type MatchContext, type MatchLine } from './matching';
import { groupContributions, periodMonths, publicKindOf, readLineFacts, readPaymentFacts, reserveExpected, type ExpectedPayment } from './public-revenue';

const TREASURY = '5620990000000123';
const exp = (id: string, kind: ExpectedPayment['kind'], period: string, open: string, o: Partial<ExpectedPayment> = {}): ExpectedPayment =>
  ({ id, kind, period, amount: open, open, claimable: '0.00', ...o });
const out = (o: Partial<MatchLine> = {}): MatchLine => ({
  direction: 'OUT', amount: '-509.74', currency: 'BAM', description: '', counterpartyName: 'JRT RS', counterpartyAccount: null, reference: null, fee: null,
  postedAt: '2026-11-18', ...o,
});
const ctx = (expected: ExpectedPayment[], o: Partial<MatchContext> = {}): MatchContext =>
  ({ invoices: [], customers: [], rules: [], ownAccounts: new Set(), expected, treasuryAccounts: new Set([TREASURY]), ...o });

describe('readPaymentFacts', () => {
  it('reads the revenue code and a stated period', () => {
    expect(readPaymentFacts('Vrsta prihoda: 712199 Period od 01.10.2026 do 31.10.2026')).toEqual({ revenueCode: '712199', periodFrom: '2026-10-01', periodTo: '2026-10-31' });
    expect(readPaymentFacts('Uplata doprinosa', 'PRIHOD 0000712199 01.10.2026-31.10.2026')).toMatchObject({ revenueCode: '712199', periodFrom: '2026-10-01' });
  });
  it('reads a month by name or number', () => {
    expect(readPaymentFacts('Porez za oktobar 2026, 713111')).toEqual({ revenueCode: '713111', periodFrom: '2026-10-01', periodTo: '2026-10-31' });
    expect(readPaymentFacts('713111 porez 02/2026')).toMatchObject({ periodFrom: '2026-02-01', periodTo: '2026-02-28' });
  });
  it('does not take a payment date for a period or a code inside an account number', () => {
    expect(readPaymentFacts('Uplata 713111 dana 18.11.2026')).toEqual({ revenueCode: '713111', periodFrom: null, periodTo: null });
    expect(readPaymentFacts('Racun 5620990000712199 uplata').revenueCode).toBeNull();
  });
  it('reads the slip fields with two-digit years, only as whole months', () => {
    expect(readPaymentFacts('Uplata doprinosa za avgust 4514393250001 712199 01/08/26 31/08/26 9999999 002 0000000000'))
      .toEqual({ revenueCode: '712199', periodFrom: '2026-08-01', periodTo: '2026-08-31' });
    expect(readPaymentFacts('712199 18/11/26 19/11/26').periodFrom).toBeNull();
  });
  it('a month without a year is the latest one up to the payment, within the lookback', () => {
    const facts = (description: string, postedAt: string) => readLineFacts({ description, reference: '5622633548047687', postedAt }).periodFrom;
    expect(facts('Uplata doprinosa za novembar', '2026-12-01')).toBe('2026-11-01');
    expect(facts('Doprinosi za jun', '2026-07-03')).toBe('2026-06-01');
    expect(facts('Porez za decembar', '2027-01-08')).toBe('2026-12-01');
    expect(facts('Porez za decembar', '2026-11-20')).toBeNull();
    expect(facts('Doprinosi za oktobar i novembar', '2026-12-01')).toBeNull();
  });
  it('what is stored wins, a missing period is read from the text', () => {
    const line = { description: 'Porez za oktobar 713111 01/10/26 31/10/26', reference: null, postedAt: '2026-11-04' };
    expect(readLineFacts(line, { revenueCode: '713111', periodFrom: null, periodTo: null }).periodFrom).toBe('2026-10-01');
    expect(readLineFacts(line, { revenueCode: '713111', periodFrom: '2026-09-01', periodTo: '2026-09-30' }).periodFrom).toBe('2026-09-01');
  });
  it('maps codes to kinds and periods to months', () => {
    expect([publicKindOf('712171'), publicKindOf('0000713111'), publicKindOf('714112'), publicKindOf('811111')]).toEqual(['CONTRIBUTIONS', 'INCOME_TAX', 'OTHER_PUBLIC_REVENUE', null]);
    expect(periodMonths('2026-01-01', '2026-03-31')).toEqual(['2026-01', '2026-02', '2026-03']);
  });
});

describe('scoreLine public revenue (business 12.3.2)', () => {
  const october = exp('c10', 'CONTRIBUTIONS', '2026-10', '509.74');
  it('AC-12.3.1: code + period + exact amount applies automatically (OUT-C1)', () => {
    const p = scoreLine(out({ description: 'Vrsta prihoda: 712199 Period od 01.10.2026 do 31.10.2026' }), ctx([october]));
    expect(p).toMatchObject({ resolution: 'AUTO', class: 'CONTRIBUTION_PAYMENT', band: 'CERTAIN' });
    expect(p.obligations).toEqual([{ obligationId: 'c10', kind: 'CONTRIBUTIONS', period: '2026-10', amount: '509.74', claim: false }]);
  });
  it('AC-12.3.3: a manual payment of the month is claimed, not paid twice', () => {
    const paid = exp('c10', 'CONTRIBUTIONS', '2026-10', '0.00', { amount: '509.74', claimable: '509.74' });
    const p = scoreLine(out({ description: '712199 Period od 01.10.2026 do 31.10.2026' }), ctx([paid]));
    expect(p.resolution).toBe('AUTO');
    expect(p.obligations[0]).toMatchObject({ obligationId: 'c10', claim: true, amount: '509.74' });
  });
  it('a different amount is a question: partial payment of the stated month first', () => {
    const p = scoreLine(out({ amount: '-300.00', description: '712199 Period od 01.10.2026 do 31.10.2026' }), ctx([october]));
    expect(p).toMatchObject({ resolution: 'REVIEW', reviewType: 'OUT_OBLIGATION_DIFF', class: 'CONTRIBUTION_PAYMENT' });
    expect(p.suggestions[0]!.obligations[0]).toMatchObject({ obligationId: 'c10', amount: '300.00' });
  });
  it('a stated month with no obligation asks, offering the month the amount fits', () => {
    const sept = exp('c09', 'CONTRIBUTIONS', '2026-09', '509.74');
    const p = scoreLine(out({ description: '712199 Period od 01.08.2026 do 31.08.2026' }), ctx([sept]));
    expect(p).toMatchObject({ resolution: 'REVIEW', reviewType: 'OUT_OBLIGATION' });
    expect(p.suggestions[0]!.obligations[0]!.obligationId).toBe('c09');
    expect(p.evidence.map((e) => e.code)).toContain('NO_OBLIGATION_FOR_PERIOD');
  });
  it('a revenue code is never a silent expense, even with nothing to match', () => {
    const p = scoreLine(out({ description: '713111 porez 01.10.2026-31.10.2026' }), ctx([]));
    expect(p).toMatchObject({ resolution: 'REVIEW_NO_SUGGESTION', reviewType: 'OUT_OBLIGATION' });
  });
  it('AC-12.3.4: no period, treasury account, one exact month in the last 3 → AUTO (OUT-C4); two → HIGH review of both', () => {
    const tax = exp('t10', 'INCOME_TAX', '2026-10', '24.00');
    const line = out({ amount: '-24.00', description: 'Porez 713111', counterpartyAccount: TREASURY });
    expect(scoreLine(line, ctx([tax]))).toMatchObject({ resolution: 'AUTO', class: 'INCOME_TAX_PAYMENT' });
    const two = scoreLine(line, ctx([tax, exp('t09', 'INCOME_TAX', '2026-09', '24.00')]));
    expect(two.resolution).toBe('REVIEW');
    expect(two.suggestions.map((s) => s.obligations[0]!.obligationId).sort()).toEqual(['t09', 't10']);
    expect(scoreLine({ ...line, counterpartyAccount: null }, ctx([tax]))).toMatchObject({ resolution: 'REVIEW', band: 'HIGH' });
  });
  it('a treasury account without a code: HIGH at most', () => {
    const p = scoreLine(out({ amount: '-24.00', counterpartyAccount: TREASURY }), ctx([exp('t10', 'INCOME_TAX', '2026-10', '24.00')]));
    expect(p).toMatchObject({ resolution: 'REVIEW', band: 'HIGH', class: 'INCOME_TAX_PAYMENT' });
  });
  it('OUT-C1a: no code, the public revenue payee, the kind and month in words and the exact amount apply', () => {
    const NAME = 'RACUN JAVNIH PRIHODA RS ,B.LUKA TRG REPUBLIKE SRPSKE 1 BANJALUKA';
    const owed = [exp('c11', 'CONTRIBUTIONS', '2026-11', '509.74'), october, exp('t11', 'INCOME_TAX', '2026-11', '138.80')];
    const line = (description: string, amount: string) => out({ description, amount, counterpartyName: NAME, counterpartyAccount: '562-099-00000556-87', postedAt: '2026-12-01' });
    const c = scoreLine(line('Uplata doprinosa za novembar', '-509.74'), ctx(owed));
    expect(c).toMatchObject({ resolution: 'AUTO', class: 'CONTRIBUTION_PAYMENT' });
    expect(c.obligations.map((o) => o.obligationId)).toEqual(['c11']);
    expect(scoreLine(line('Porez za novembar', '-138.80'), ctx(owed))).toMatchObject({ resolution: 'AUTO', class: 'INCOME_TAX_PAYMENT' });
    // Another amount, no month, or another payee: never by itself.
    expect(scoreLine(line('Porez za novembar', '-100.00'), ctx(owed)).resolution).toBe('REVIEW');
    expect(scoreLine(line('Uplata doprinosa', '-509.74'), ctx(owed)).resolution).toBe('REVIEW');
    expect(scoreLine({ ...line('Uplata doprinosa za novembar', '-509.74'), counterpartyName: 'Neka firma' }, ctx(owed)).resolution).toBe('REVIEW_NO_SUGGESTION');
    expect(scoreLine(line('Porez na imovinu za novembar', '-7.00'), ctx(owed)).class).toBeNull();
  });
  it('OUT-C3: several months split across their open obligations', () => {
    const q = [exp('t01', 'INCOME_TAX', '2026-01', '10.00'), exp('t02', 'INCOME_TAX', '2026-02', '12.00'), exp('t03', 'INCOME_TAX', '2026-03', '8.00')];
    const p = scoreLine(out({ amount: '-30.00', postedAt: '2026-04-10', description: '713111 Period od 01.01.2026 do 31.03.2026' }), ctx(q));
    expect(p.resolution).toBe('AUTO');
    expect(p.obligations.map((a) => [a.obligationId, a.amount])).toEqual([['t01', '10.00'], ['t02', '12.00'], ['t03', '8.00']]);
  });
  it('an ordinary outflow is untouched', () => {
    expect(scoreLine(out({ description: 'Racun za struju' }), ctx([october])).resolution).toBe('REVIEW_NO_SUGGESTION');
  });
  it('a learned rule cannot claim an obligation payment', () => {
    const rules = [{ id: 'r', direction: 'OUT' as const, keyType: 'NAME_KEY' as const, key: 'jrt', outcomeClass: 'CONTRIBUTION_PAYMENT' as const, customerId: null, status: 'TRUSTED' as const }];
    expect(scoreLine(out(), ctx([october], { rules })).resolution).toBe('REVIEW_NO_SUGGESTION');
  });
});

describe('groupContributions (OUT-C2)', () => {
  it('AC-12.3.2: lines of one statement and month summing to the obligation each pay their part', () => {
    const lines = [
      { id: 'a', amount: '-300.00', period: '2026-10', groupKey: 's1' }, { id: 'b', amount: '-150.00', period: '2026-10', groupKey: 's1' },
      { id: 'c', amount: '-59.72', period: '2026-10', groupKey: 's1' },
    ];
    const g = groupContributions(lines, [exp('c10', 'CONTRIBUTIONS', '2026-10', '509.74')]);
    expect([...g.values()].map((a) => a.amount)).toEqual(['300.00', '150.00', '59.74']);
    expect(groupContributions(lines.slice(0, 2), [exp('c10', 'CONTRIBUTIONS', '2026-10', '509.74')]).size).toBe(0);
  });
  it('reserves what earlier lines took', () => {
    const [e] = reserveExpected([exp('c10', 'CONTRIBUTIONS', '2026-10', '509.74')], [{ obligationId: 'c10', kind: 'CONTRIBUTIONS', period: '2026-10', amount: '509.74', claim: false }]);
    expect(e!.open).toBe('0.00');
  });
});
