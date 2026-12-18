import { firmLogo, type HeaderLogo } from '@sp/email';
import { sql, type Tx } from '@sp/db';
import type { EmailAttachment } from './email';

export type FirmMailLogo = { logo: HeaderLogo; attachment: EmailAttachment };

/**
 * The firm's logo for mail it sends to its SPs (obligations, SP invitation, notifications to SP users), or
 * `undefined` when the firm has none: the email then carries Tabula's logo. Runs in the firm's scope.
 */
export async function firmMailLogo(tx: Tx, firmId: string): Promise<FirmMailLogo | undefined> {
  const row = (await tx.execute(sql`SELECT f.name, s.logo FROM firm f LEFT JOIN firm_settings s ON s.firm_id = f.id WHERE f.id = ${firmId}`)).rows[0] as
    { name: string; logo: string | null } | undefined;
  return row ? firmLogo(row.logo, row.name) : undefined;
}
