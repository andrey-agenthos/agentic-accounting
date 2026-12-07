import { describe, expect, it } from 'vitest';
import { nameKey, scoreLine, type MatchContext, type MatchLine } from './matching';

const line = (o: Partial<MatchLine> = {}): MatchLine => ({
  direction: 'IN', amount: '1200.00', currency: 'BAM', description: '', counterpartyName: '', counterpartyAccount: null, reference: null, fee: null, ...o,
});
const inv = (id: string, number: string, openAmount: string, customerId = 'c1', customerName = 'ACME d.o.o.') => ({ id, number, customerId, customerName, openAmount, currency: 'BAM' });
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
