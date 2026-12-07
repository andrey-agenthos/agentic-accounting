import { AppError } from '@sp/contracts';
import { eq, schema, type Tx } from '@sp/db';
import { readOnlyReason } from './read-only';

/**
 * Called by the request pipeline before every mutating operation that is not marked `allowWhenReadOnly`: a firm in
 * read-only mode (business 19.4, 19.6) and an ended SP (19.6) accept no new bookings or e-mails. A firm that never
 * looked at billing has no subscription row yet: its trial has not started, so it is writable.
 */
export async function assertWritable(tx: Tx, scope: { firmId: string; spId: string | null }, now: Date = new Date()): Promise<void> {
  const [sub] = await tx.select().from(schema.subscription).where(eq(schema.subscription.firmId, scope.firmId));
  const [settings] = await tx.select({ closedAt: schema.firmSettings.closedAt }).from(schema.firmSettings).where(eq(schema.firmSettings.firmId, scope.firmId));
  const reason = readOnlyReason(
    { status: (sub?.status as never) ?? 'active', trialEndsAt: sub?.trialEndsAt ?? now, graceEndsAt: sub?.graceEndsAt ?? null, closedAt: settings?.closedAt ?? null },
    now,
  );
  if (reason) throw new AppError('READ_ONLY', { reason });
  if (scope.spId) {
    const [row] = await tx.select({ status: schema.sp.status }).from(schema.sp).where(eq(schema.sp.id, scope.spId));
    if (row?.status === 'ENDED') throw new AppError('READ_ONLY', { reason: 'SP_ENDED' });
  }
}
