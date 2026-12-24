import { describe, expect, it } from 'vitest';
import { amountBand, convertAtPeg, findManualTwin, mergeAi, nameKey, scoreLine, type ManualExpense, type MatchContext, type MatchLine, type MatchRuleInput, payeeOf, ruleKeysOf } from './matching';

const line = (o: Partial<MatchLine> = {}): MatchLine => ({
  direction: 'IN', amount: '1200.00', currency: 'BAM', description: '', counterpartyName: '', counterpartyAccount: null, reference: null, fee: null, ...o,
});
const inv = (id: string, number: string, openAmount: string, customerId = 'c1', customerName = 'ACME d.o.o.', currency = 'BAM') => ({ id, number, customerId, customerName, openAmount, currency });
const rule = (o: Partial<MatchRuleInput> = {}): MatchRuleInput => ({ id: 'r1', direction: 'IN', keyType: 'ACCOUNT', key: 'DE89', outcomeClass: 'CUSTOMER_PAYMENT', customerId: 'c1', status: 'TRUSTED', ...o });
const ctx = (o: Partial<MatchContext> = {}): MatchContext => ({ invoices: [], customers: [{ id: 'c1', name: 'ACME d.o.o.' }], rules: [], ownAccounts: new Set(), ...o });

describe('nameKey', () => {
  it('drops digits, short words and stopwords', () => {
    expect(nameKey('GOOGLE *ADS4567 DUBLIN')).toBe('google ads dublin');
    expect(nameKey('Drina Trade d.o.o. Zvornik')).toBe('drina trade');
  });
});

describe('scoreLine inflows', () => {
  it('applies automatically only for number in text + exact amount + no rival', () => {
    const p = scoreLine(line({ description: 'Uplata po fakturi 2026-014' }), ctx({ invoices: [inv('i1', '2026-014', '1200.00')] }));
    expect(p).toMatchObject({ resolution: 'AUTO', class: 'CUSTOMER_PAYMENT', invoiceId: 'i1', band: 'CERTAIN' });
  });
  it('does not confuse 14 with 2026-014 or 114', () => {
    const invoices = [inv('i1', '14', '1200.00'), inv('i2', '2026-014', '900.00')];
    const p = scoreLine(line({ description: 'Faktura 2026-014' }), ctx({ invoices }));
    expect(p.resolution).toBe('REVIEW');
    expect(p.invoiceId).toBe('i2');
    expect(scoreLine(line({ description: 'Faktura 114' }), ctx({ invoices: [inv('i1', '14', '1200.00')] })).resolution).toBe('REVIEW_NO_SUGGESTION');
  });
  it('asks when the amount differs (a difference is a question, not a booking)', () => {
    const p = scoreLine(line({ amount: '1180.00', description: 'Faktura 2026-014' }), ctx({ invoices: [inv('i1', '2026-014', '1200.00')] }));
    expect(p).toMatchObject({ resolution: 'REVIEW', invoiceId: 'i1' });
  });
  it('asks when two invoices of the same amount are plausible', () => {
    const invoices = [inv('i1', '2026-014', '1200.00'), inv('i2', '2026-015', '1200.00')];
    const p = scoreLine(line({ counterpartyName: 'ACME', description: 'placanje' }), ctx({ invoices }));
    expect(p.resolution).toBe('REVIEW');
    expect(p.suggestions).toHaveLength(2);
  });
  it('suggests the customer when the payer is known but no invoice fits', () => {
    const p = scoreLine(line({ counterpartyName: 'ACME DOO BANJA LUKA' }), ctx());
    expect(p).toMatchObject({ resolution: 'REVIEW', class: 'INCOME_NO_INVOICE', customerId: 'c1' });
  });
  it('a trusted rule applies; a SUGGEST rule only suggests', () => {
    const rule = { id: 'r1', direction: 'IN' as const, keyType: 'NAME_KEY' as const, key: 'upwork', outcomeClass: 'INCOME_NO_INVOICE' as const, customerId: null, status: 'TRUSTED' as const };
    const l = line({ counterpartyName: 'UPWORK GLOBAL INC' });
    expect(scoreLine(l, ctx({ rules: [rule] }))).toMatchObject({ resolution: 'AUTO', appliedRuleId: 'r1' });
    expect(scoreLine(l, ctx({ rules: [{ ...rule, status: 'SUGGEST' }] })).resolution).toBe('REVIEW');
  });
  it('own account is a CERTAIN transfer', () => {
    const p = scoreLine(line({ counterpartyAccount: '562-007-1234', direction: 'IN' }), ctx({ ownAccounts: new Set(['5620071234']) }));
    expect(p).toMatchObject({ resolution: 'AUTO', class: 'OWN_TRANSFER_IN' });
  });
});

describe('scoreLine outflows', () => {
  it('suggests BANK_FEE, never auto-applies it', () => {
    const p = scoreLine(line({ direction: 'OUT', amount: '-5.00', description: 'Naknada za vođenje računa' }), ctx());
    expect(p).toMatchObject({ resolution: 'REVIEW', class: 'BANK_FEE' });
  });
  it('unknown outflow has no suggestion', () => {
    expect(scoreLine(line({ direction: 'OUT', amount: '-45.90', counterpartyName: 'M:TEL' }), ctx()).resolution).toBe('REVIEW_NO_SUGGESTION');
  });
});

describe('inflows: amounts, splits and learned payers', () => {
  it('AC-12.2.2: a EUR invoice paid in BAM at the peg is AUTO (x.xx5 rounds half up)', () => {
    expect(convertAtPeg('500.00', 'EUR', 'BAM')).toBe('977.92');
    const p = scoreLine(line({ amount: '977.92', description: 'Uplata fakture 2026-014' }), ctx({ invoices: [inv('i1', '2026-014', '500.00', 'c1', 'ACME d.o.o.', 'EUR')] }));
    expect(p).toMatchObject({ resolution: 'AUTO', allocations: [{ invoiceId: 'i1', amount: '977.92' }] });
  });
  it('other currencies are not compared without a rate', () => {
    const p = scoreLine(line({ amount: '1742.00', description: 'Faktura 2026-014' }), ctx({ invoices: [inv('i1', '2026-014', '1000.00', 'c1', 'ACME d.o.o.', 'USD')] }));
    expect(p.resolution).toBe('REVIEW_NO_SUGGESTION');
  });
  it('IN-C4: a line paying two invoices named in the text, exact sum, is AUTO with two allocations', () => {
    const p = scoreLine(line({ amount: '600.00', description: 'placanje 2026-020 i 2026-021' }), ctx({ invoices: [inv('i1', '2026-020', '300.00'), inv('i2', '2026-021', '300.00')] }));
    expect(p).toMatchObject({ resolution: 'AUTO', allocations: [{ invoiceId: 'i1', amount: '300.00' }, { invoiceId: 'i2', amount: '300.00' }] });
  });
  it('the same split without numbers in the text is a HIGH suggestion, never AUTO', () => {
    const p = scoreLine(line({ amount: '700.00', counterpartyName: 'ACME', description: 'placanje' }), ctx({ invoices: [inv('i1', '2026-020', '300.00'), inv('i2', '2026-021', '400.00'), inv('i3', '2026-022', '900.00')] }));
    expect(p.resolution).toBe('REVIEW');
    expect(p.suggestions[0]).toMatchObject({ band: 'HIGH', allocations: [{ invoiceId: 'i1' }, { invoiceId: 'i2' }] });
  });
  it('IN-C2: a partial payment is AUTO only when the payer is a learned customer', () => {
    const l = line({ amount: '500.00', description: 'rata po fakturi 2026-014', counterpartyName: 'ACME' });
    const c = ctx({ invoices: [inv('i1', '2026-014', '1200.00')] });
    expect(scoreLine(l, c)).toMatchObject({ resolution: 'REVIEW', reviewType: 'IN_DIFF' });
    expect(scoreLine(l, ctx({ ...c, rules: [rule({ keyType: 'NAME_KEY', key: 'acme' })] }))).toMatchObject({ resolution: 'AUTO', allocations: [{ invoiceId: 'i1', amount: '500.00' }] });
  });
  it('a small shortfall also offers to close the invoice (AC-12.2.3)', () => {
    const p = scoreLine(line({ amount: '1165.00', description: 'faktura 2026-014' }), ctx({ invoices: [inv('i1', '2026-014', '1200.00')] }));
    expect(p.suggestions.some((s) => s.writeOff)).toBe(true);
    expect(scoreLine(line({ amount: '1000.00', description: 'faktura 2026-014' }), ctx({ invoices: [inv('i1', '2026-014', '1200.00')] })).suggestions.some((s) => s.writeOff)).toBe(false);
  });
  it('an overpayment is never automatic', () => {
    const p = scoreLine(line({ amount: '1300.00', description: 'faktura 2026-014' }), ctx({ invoices: [inv('i1', '2026-014', '1200.00')] }));
    expect(p).toMatchObject({ resolution: 'REVIEW', reviewType: 'IN_DIFF' });
  });
  it('IN-C3: a learned account alias with one open invoice and an exact amount is AUTO (AC-12.2.5)', () => {
    const l = line({ counterpartyAccount: 'DE89 0000', description: 'payment' });
    const c = ctx({ invoices: [inv('i1', '2026-014', '1200.00')], rules: [rule({ key: 'DE890000' })] });
    expect(scoreLine(l, c)).toMatchObject({ resolution: 'AUTO', invoiceId: 'i1', appliedRuleId: 'r1' });
    // Two open invoices of the customer: ask.
    expect(scoreLine(l, ctx({ ...c, invoices: [...c.invoices, inv('i2', '2026-015', '800.00')] })).resolution).toBe('REVIEW');
  });
  it('a shared payer alias (Payoneer) is not evidence', () => {
    const l = line({ counterpartyAccount: 'DE89 0000', description: 'payment' });
    const p = scoreLine(l, ctx({ invoices: [inv('i1', '2026-014', '1200.00')], rules: [rule({ key: 'DE890000', shared: true })] }));
    expect(p.resolution).not.toBe('AUTO');
  });
  it('invoices issued after the payment date plus tolerance are excluded', () => {
    const i = { ...inv('i1', '2026-014', '1200.00'), issueDate: '2026-11-20' };
    expect(scoreLine(line({ postedAt: '2026-11-05', description: 'faktura 2026-014' }), ctx({ invoices: [i] })).resolution).toBe('REVIEW_NO_SUGGESTION');
    expect(scoreLine(line({ postedAt: '2026-11-15', description: 'faktura 2026-014' }), ctx({ invoices: [i] })).resolution).toBe('AUTO');
  });
});

describe('rules: contradiction check and amount band (AC-12.4.3)', () => {
  const supplier = rule({ direction: 'OUT', keyType: 'NAME_KEY', key: 'primjer net', outcomeClass: 'EXPENSE', customerId: null });
  const out = (amount: string) => line({ direction: 'OUT', amount, counterpartyName: 'Primjer Net d.o.o.' });
  it('applies inside the band and downgrades to HIGH outside it', () => {
    const band = amountBand('40.00', '60.00', 3)!;
    expect(band).toEqual({ min: '28.00', max: '78.00' });
    expect(scoreLine(out('-45.00'), ctx({ rules: [{ ...supplier, band }] })).resolution).toBe('AUTO');
    const p = scoreLine(out('-4800.00'), ctx({ rules: [{ ...supplier, band }] }));
    expect(p).toMatchObject({ resolution: 'REVIEW', band: 'HIGH' });
    expect(p.evidence[1]).toMatchObject({ code: 'AMOUNT_UNUSUAL' });
  });
  it('no band before three uses', () => {
    expect(amountBand('40.00', '60.00', 2)).toBeUndefined();
  });
  it('a rule whose target is gone only suggests', () => {
    const p = scoreLine(line({ counterpartyName: 'UPWORK' }), ctx({ rules: [rule({ keyType: 'NAME_KEY', key: 'upwork', outcomeClass: 'INCOME_NO_INVOICE', targetMissing: true })] }));
    expect(p.resolution).toBe('REVIEW');
  });
  it('OUT-C7: a fee line from the SP\'s own bank is AUTO', () => {
    const l = line({ direction: 'OUT', amount: '-5.00', counterpartyName: 'Nova banka a.d.', description: 'Naknada za vođenje računa' });
    expect(scoreLine(l, ctx({ ownBankKeys: new Set(['nova']) }))).toMatchObject({ resolution: 'AUTO', class: 'BANK_FEE' });
    expect(scoreLine({ ...l, counterpartyName: 'Neka firma' }, ctx({ ownBankKeys: new Set(['nova']) })).resolution).toBe('REVIEW');
  });
});

describe('mergeAi', () => {
  const base = () => scoreLine(line({ direction: 'OUT', amount: '-45.90', counterpartyName: 'M:TEL' }), ctx());
  it('adds a suggestion capped below HIGH and never AUTO', () => {
    const p = mergeAi(base(), 'OUT', { class: 'EXPENSE', confidence: 1, customerId: null, invoiceIds: [] }, []);
    expect(p).toMatchObject({ resolution: 'REVIEW', class: 'EXPENSE', score: 84, band: 'MEDIUM', reviewType: 'OUT_CATEGORY' });
  });
  it('lifts an agreeing candidate by at most 10 and keeps AUTO untouched', () => {
    const p = scoreLine(line({ amount: '500.00', description: 'rata 2026-014' }), ctx({ invoices: [inv('i1', '2026-014', '1200.00')] }));
    const before = p.suggestions[0]!.score;
    const merged = mergeAi(p, 'IN', { class: 'CUSTOMER_PAYMENT', confidence: 0.9, customerId: 'c1', invoiceIds: ['i1'] }, [inv('i1', '2026-014', '1200.00')]);
    expect(merged.suggestions[0]!.score - before).toBeLessThanOrEqual(10);
    const auto = scoreLine(line({ counterpartyAccount: '5620071234' }), ctx({ ownAccounts: new Set(['5620071234']) }));
    expect(mergeAi(auto, 'IN', { class: 'EXPENSE', confidence: 1, customerId: null, invoiceIds: [] }, [])).toBe(auto);
  });
});

import { toCyrillic } from './text';
describe('toCyrillic (business 26.2, Q-BK-10)', () => {
  it('transliterates words, digraphs and capitals, and leaves codes and foreign words alone', () => {
    expect(toCyrillic('Knjiga prihoda i rashoda')).toBe('Књига прихода и расхода');
    expect(toCyrillic('LJUBINJE Džamija Đurđević')).toBe('ЉУБИЊЕ Џамија Ђурђевић');
    expect(toCyrillic('Faktura F-12/2026 za Wix d.o.o.')).toBe('Фактура Ф-12/2026 за Wix д.о.о.');
    expect(toCyrillic('II. Obaveze prema dobavljačima; IME I PREZIME')).toBe('II. Обавезе према добављачима; ИМЕ И ПРЕЗИМЕ');
  });
});

describe('findManualTwin (business 12.3.4)', () => {
  const line = { postedAt: '2026-10-07', amount: '89.90', currency: 'BAM', text: 'TELEKOM SRPSKE A.D. Mjesecni racun' };
  const e = (over: Partial<ManualExpense>): ManualExpense => ({ id: 'e1', date: '2026-10-01', title: 'Telekom oktobar', supplier: null, amount: '89.90', currency: 'BAM', ...over });

  it('needs the exact amount and currency, 42 days and a shared word', () => {
    expect(findManualTwin(line, [e({})])?.id).toBe('e1');
    expect(findManualTwin(line, [e({ title: 'Oktobar', supplier: 'Telekom Srpske' })])?.id).toBe('e1');
    expect(findManualTwin(line, [e({ amount: '89.91' })])).toBeUndefined();
    expect(findManualTwin(line, [e({ currency: 'EUR' })])).toBeUndefined();
    expect(findManualTwin(line, [e({ title: 'Gorivo' })])).toBeUndefined();
    expect(findManualTwin(line, [e({ date: '2026-08-26' })])?.id).toBe('e1'); // 42 days
    expect(findManualTwin(line, [e({ date: '2026-08-25' })])).toBeUndefined();
  });

  it('takes the nearest in time', () => {
    expect(findManualTwin(line, [e({ id: 'far', date: '2026-09-07' }), e({ id: 'near', date: '2026-10-09' })])?.id).toBe('near');
  });
});

describe('the payee of a card purchase (business 12.4.2)', () => {
  const pos = (tail: string) => ({ counterpartyName: 'PERO PERIC', counterpartyAccount: null, description: `Kupovina putem POS terminala; 160783420 ; ******6650; APROVAL:366764; ${tail}` });
  it('is the shop in the text, not the card holder', () => {
    expect(payeeOf(pos('TERM:JB393037; DON SERGIO BANJA LUKA,BULEVAR 8,BANJA LUKA,BA; 12/12/2026'))).toBe('DON SERGIO BANJA LUKA');
    expect(payeeOf(pos('TERM:TwiTerm; CVMaker.com 100659214,Herengracht,Amsterdam,NL'))).toBe('CVMaker.com');
    expect(ruleKeysOf(pos('TERM:JB393037; DON SERGIO BANJA LUKA,BULEVAR 8'))).toEqual([{ keyType: 'NAME_KEY', key: 'don sergio' }]);
  });
  it('teaches nothing when the text names no shop', () => {
    expect(ruleKeysOf(pos('12/12/2026'))).toEqual([]);
  });
  it('is the counterparty of any other payment', () => {
    expect(payeeOf({ counterpartyName: 'TELEKOM SRPSKE', description: 'Racun 10/2026' })).toBe('TELEKOM SRPSKE');
  });
});
