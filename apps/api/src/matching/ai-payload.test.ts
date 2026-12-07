import { describe, expect, it } from 'vitest';
import { buildAiPayload, redact } from './ai-payload';

const line = (o: Record<string, unknown> = {}) => ({
  id: 'l1', postedAt: '2026-10-05', direction: 'IN', amount: '90.00', currency: 'BAM ', counterpartyName: 'AMAZON EU S.A R.L.',
  counterpartyAccount: 'LU280019400644750000', description: 'payout', reference: null, ...o,
}) as never;

describe('AI payload (AC-12.4.5)', () => {
  it('never carries an account number, an IBAN or a JMBG, not even inside free text', () => {
    const payload = JSON.stringify(buildAiPayload(
      [line({ description: 'JMBG 0101990123456, racun 555-000-0012345-67, DE89 3704 0044 0532 0130 00', reference: '5620071234' })], [], [], ['EXPENSE'],
    ));
    for (const secret of ['LU280019400644750000', '0101990123456', '555-000-0012345-67', 'DE89', '5620071234']) expect(payload).not.toContain(secret);
    expect(payload).not.toContain('counterparty_account');
  });
  it('keeps short numbers such as invoice numbers', () => {
    expect(redact('Uplata po fakturi 2026-014 od 03.11.')).toBe('Uplata po fakturi 2026-014 od 03.11.');
  });
});
