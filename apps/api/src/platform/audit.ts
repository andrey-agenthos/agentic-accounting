import { schema, type Tx } from '@sp/db';
import type { ScopedContext } from './operations';

export type AuditEntry = {
  action: string;
  entity: string;
  entityId: string;
  spId?: string | null;
  before?: unknown;
  after?: unknown;
};

/**
 * Appends one audit event in the caller's transaction, so the change and its trail commit or roll back together
 * (tech spec 02 §2.8).
 */
export async function recordAudit(tx: Tx, ctx: Pick<ScopedContext, 'firmId' | 'actor' | 'requestId'>, entry: AuditEntry): Promise<void> {
  await tx.insert(schema.auditEvent).values({
    firmId: ctx.firmId,
    spId: entry.spId ?? null,
    actorType: ctx.actor.type,
    actorId: ctx.actor.id,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    before: entry.before ?? null,
    after: entry.after ?? null,
    source: 'api',
    requestId: ctx.requestId,
  });
}
