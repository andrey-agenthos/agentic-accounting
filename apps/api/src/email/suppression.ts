import { Logger } from '@nestjs/common';
import { schema, sql, type Database } from '@sp/db';

const log = new Logger('EmailSuppression');

/** `true` when the address bounced for good or complained. Without the system connection nothing is suppressed. */
export async function isAddressSuppressed(db: Database, address: string): Promise<boolean> {
  try {
    const rows = await db.runCrossFirm('email suppression check', (tx) =>
      tx.select({ a: schema.emailSuppression.address }).from(schema.emailSuppression).where(sql`${schema.emailSuppression.address} = ${address.trim().toLowerCase()}`).limit(1));
    return rows.length > 0;
  } catch (err) {
    log.warn(`suppression check skipped: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}
