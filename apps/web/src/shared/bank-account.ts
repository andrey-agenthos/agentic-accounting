import type { SpBankAccount } from '@sp/contracts';

type Numbers = Pick<SpBankAccount, 'kind' | 'iban' | 'account_number'>;
/** The number an account is known by: the IBAN of a foreign one, else its account number. */
export const accountNumberOf = (a: Numbers): string => (a.kind === 'FOREIGN' ? (a.iban ?? a.account_number) : a.account_number) ?? '';
/** An account in a picker or a filter: bank, number, currency. */
export const accountLabel = (a: Numbers & Pick<SpBankAccount, 'bank_name' | 'currency'>): string => [a.bank_name, accountNumberOf(a), a.currency].filter(Boolean).join(' · ');
