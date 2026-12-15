import { can, isValidJmbg, type Role } from '@sp/contracts';

/**
 * Output masking for MCP (tech spec 04 §4.6). What an MCP client receives ends up in a model's context and in its
 * transcripts, so personal identifiers leave the API only masked, whatever the HTTP API shows the same user:
 *
 * - `jmbg` is always masked.
 * - A `*tax_id` value that is a JMBG (a natural person's id: 13 digits, valid control digit, starts with a day 0–3)
 *   is masked; a company JIB (starts with 4) stays readable.
 * - `counterparty_account` (a third party's bank account) is always masked.
 * - The SP's own `account_number` and `iban` stay readable only for a role with `bank_accounts:read`.
 *
 * Masking keeps the last four characters, so a model can still tell accounts apart.
 */
export type MaskPolicy = { revealOwnAccounts: boolean };

export const maskPolicyFor = (role: Role): MaskPolicy => ({ revealOwnAccounts: can(role, 'bank_accounts:read') });

export const maskTail = (value: string): string => {
  const compact = value.replace(/\s/g, '');
  return compact.length <= 4 ? '••••' : `${'•'.repeat(compact.length - 4)}${compact.slice(-4)}`;
};

const looksLikeJmbg = (v: string): boolean => /^[0-3]\d{12}$/.test(v) && isValidJmbg(v);

function maskField(key: string, value: string, policy: MaskPolicy): string {
  if (key === 'jmbg') return maskTail(value);
  if (key.endsWith('tax_id') && looksLikeJmbg(value.replace(/\s/g, ''))) return maskTail(value);
  if (key === 'counterparty_account') return maskTail(value);
  if ((key === 'account_number' || key === 'iban') && !policy.revealOwnAccounts) return maskTail(value);
  return value;
}

/** Returns a masked copy of a tool's output; the input is not changed. */
export function maskOutput(value: unknown, policy: MaskPolicy): unknown {
  if (Array.isArray(value)) return value.map((v) => maskOutput(v, policy));
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = typeof v === 'string' ? maskField(k, v, policy) : maskOutput(v, policy);
  return out;
}
