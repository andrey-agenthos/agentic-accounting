import { describe, expect, it } from 'vitest';
import { maskOutput, maskPolicyFor, maskTail } from './mcp.mask';

const JMBG = '0101990100005';
const JIB = '4400000000003';
const reveal = { revealOwnAccounts: true };
const hide = { revealOwnAccounts: false };

describe('MCP output masking (no database)', () => {
  it('keeps only the last four characters', () => {
    expect(maskTail(JMBG)).toBe('•••••••••0005');
    expect(maskTail('BA39 1290 0794 0102 8494')).toBe('••••••••••••••••8494');
    expect(maskTail('12')).toBe('••••');
  });

  it('always masks jmbg and third-party accounts, deep in lists', () => {
    const out = maskOutput({ items: [{ jmbg: JMBG, counterparty_account: '5550000012345678', note: JMBG }] }, reveal) as any;
    expect(out.items[0]).toEqual({ jmbg: '•••••••••0005', counterparty_account: '••••••••••••5678', note: JMBG });
  });

  it('masks a tax id that is a person’s JMBG and keeps a company JIB', () => {
    expect(maskOutput({ tax_id: JMBG, counterparty_tax_id: JMBG, supplier_tax_id: JIB }, reveal)).toEqual({
      tax_id: '•••••••••0005', counterparty_tax_id: '•••••••••0005', supplier_tax_id: JIB,
    });
  });

  it('shows the SP’s own accounts only to a role that may read bank accounts', () => {
    const row = { account_number: '5620000000000013', iban: 'BA391290079401028494', id: 'x', amount: '1.00', n: 3, ok: true, none: null };
    expect(maskOutput(row, reveal)).toEqual(row);
    expect(maskOutput(row, hide)).toMatchObject({ account_number: '••••••••••••0013', iban: '••••••••••••••••8494', n: 3, ok: true, none: null });
  });

  it('derives the policy from the role', () => {
    for (const role of ['OWNER', 'ACCOUNTANT', 'SP_USER'] as const) expect(maskPolicyFor(role).revealOwnAccounts).toBe(true);
  });

  it('does not change its input', () => {
    const input = { jmbg: JMBG };
    maskOutput(input, hide);
    expect(input.jmbg).toBe(JMBG);
  });
});
