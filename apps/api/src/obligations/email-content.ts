import { obligationsEmail, type ObligationsEmail, type ObligationsEmailInput } from '@sp/email';

export type { EmailLine } from '@sp/email';
export type EmailInput = ObligationsEmailInput;
export type EmailContent = ObligationsEmail;

/** The email of business 8.3. The template lives in `@sp/email`; the wording is in the `email.obligations.*` catalog keys. */
export const buildObligationsEmail = (i: EmailInput): EmailContent => obligationsEmail(i, 'ba');
