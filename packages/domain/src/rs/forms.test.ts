import { describe, expect, it } from 'vitest';
import { buildSlip, dateParts, form1002PageOneTotals, form1007Section2, SlipAccountMissingError, sumDl6, vpCode10, type SlipInput } from './forms';

const row = (hours: number, base: string, pio: string, zo: string, dz: string, zn: string, total: string) => ({ hours, base, pio, zo, dz, zn, total });

describe('DL6 sums and page 1 rows 9-10', () => {
  it('sums rows with decimals, not floats', () => {
    const t = sumDl6([row(64, '0.10', '0.10', '0.00', '0.00', '0.00', '0.10'), row(112, '0.20', '0.20', '0.00', '0.00', '0.00', '0.20')]);
    expect(t).toMatchObject({ hours: 176, base: '0.30', pio: '0.30', total: '0.30' });
  });
  it('matches the previous app on the worked example (PRIMARY 2026-10)', () => {
    const t = form1002PageOneTotals(sumDl6([row(176, '1644.30', '304.20', '167.72', '27.95', '9.87', '509.74')]));
    // previous app `tableTotalsFromDl6`: gross 1644.3, contributions 509.74, tax base 1134.56, tax 0, net = tax base
    expect(t).toMatchObject({ gross: '1644.30', contributions: '509.74', taxBase: '1134.56', incomeTax: '0.00', net: '1134.56' });
  });
  it('the tax base never goes below zero', () => {
    expect(form1002PageOneTotals(sumDl6([row(10, '10.00', '5.00', '5.00', '0.00', '0.00', '12.00')])).taxBase).toBe('0.00');
  });
});

describe('small helpers', () => {
  it('prints the revenue code with ten digits', () => {
    expect(vpCode10('712199')).toBe('0000712199');
    expect(vpCode10('0000712129')).toBe('0000712129');
  });
  it('cuts dates into box groups', () => {
    expect(dateParts('2026-10-31')).toEqual({ dd: '31', mm: '10', yy: '26', yyyy: '2026' });
  });
  it('form 1007 section 2: row 4 = row 2 - row 3', () => {
    expect(form1007Section2('3000.00', '60.00')).toEqual({ row1: '3000.00', row2: '60.00', row3: '0.00', row4: '60.00' });
    expect(form1007Section2('3000.00', '60.00', '10.50').row4).toBe('49.50');
  });
});

describe('slips (business 02.6.2)', () => {
  const input: SlipInput = {
    kind: 'CONTRIBUTIONS', payerName: 'Test SP Marko Marković', payerStreet: 'Ulica Cara Dušana 1', payerPhone: '051123456', recipientAccount: '567-000-00000000-00',
    amount: '509.74', payerId: '4400000000001', revenueCode: '712199', municipality: '014', periodFrom: '2026-10-01', periodTo: '2026-10-31', periodYear: 2026, periodMonth: 10, paymentDate: null,
    config: { recipientName: 'Budžet Republike Srpske', budgetOrg: '9999999', reference: '0000000000', purposeContributions: 'Uplata doprinosa za {month} {year}', purposeIncomeTax: 'Porez za {month} {year}' },
  };
  it('fills the purpose template and the payer line', () => {
    const s = buildSlip(input);
    expect(s).toMatchObject({ title: 'Uplata doprinosa', purpose: 'Uplata doprinosa za oktobar 2026', payer: 'Test SP Marko Marković, Ulica Cara Dušana 1, 051123456', recipientAccount: '5670000000000000', amount: '509.74' });
    expect(buildSlip({ ...input, kind: 'INCOME_TAX' })).toMatchObject({ title: 'Uplata poreza', purpose: 'Porez za oktobar 2026' });
  });
  it('is never built without a sixteen-digit account (AC-10.4)', () => {
    expect(() => buildSlip({ ...input, recipientAccount: '' })).toThrow(SlipAccountMissingError);
    expect(() => buildSlip({ ...input, recipientAccount: '12345' })).toThrow(SlipAccountMissingError);
  });
});
