import { describe, expect, it } from 'vitest';
import { buildModel, DEFAULT_ACCENT, type PdfData } from './model';

const base: PdfData = {
  kind: 'INVOICE', number: '1/2026', language: 'en', numberFormat: 'EN', issueDate: '2026-12-01', dueDate: '2026-12-15', placeOfIssue: null,
  currency: 'EUR', total: '100.00', totalBam: null, showBamEquivalent: false, lines: [{ description: 'Work', quantity: '1', unit: null, unitPrice: '100.00', amount: '100.00' }],
  notes: null, fiscalReceiptNumber: null,
  issuer: { name: 'SP', address: null, city: null, postalCode: null, jib: null, activityCode: null, email: null, phone: null },
  customer: { name: 'Acme GmbH', address: null, city: null, postalCode: null, country: 'DE', taxId: null, pdvNumber: null },
  account: null, showPaymentReference: false, nonVatNote: null, validWithoutStamp: false, footer: null, logo: null, template: 'classic', accent: DEFAULT_ACCENT,
  creditOf: null, refundDue: null,
};
const none = { bankAddress: null, iban: null, swift: null, intermediaryBankName: null, intermediarySwift: null };

describe('payment block by account kind (business 11.7, 17.2)', () => {
  it('a domestic account prints the account number and bank', () => {
    const m = buildModel({ ...base, currency: 'BAM', account: { ...none, kind: 'DOMESTIC', bankName: 'Nova banka', accountNumber: '5550000012345678', currency: 'BAM' } });
    expect(m.payment).toEqual([{ label: 'Account', value: '5550000012345678' }, { label: 'Bank', value: 'Nova banka' }]);
  });

  it('a foreign account prints IBAN, SWIFT, the bank and the intermediary bank, never the local number', () => {
    const m = buildModel({
      ...base,
      account: {
        kind: 'FOREIGN', bankName: 'UniCredit', bankAddress: 'Banja Luka', accountNumber: '5510000000000000', iban: 'BA391290079401028494', swift: 'UNCRBA22',
        intermediaryBankName: 'Commerzbank', intermediarySwift: 'COBADEFF', currency: 'EUR',
      },
    });
    expect(m.payment.map((p) => p.value)).toEqual(['BA391290079401028494', 'UNCRBA22', 'UniCredit', 'Banja Luka', 'Commerzbank', 'COBADEFF']);
  });
});
