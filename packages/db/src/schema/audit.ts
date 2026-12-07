import { bigint, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { newId } from './common';

/** Append-only (tech spec 02 §2.8, 03 §3.6): `app_user` may INSERT and SELECT only; a trigger rejects the rest. */
export const auditEvent = pgTable(
  'audit_event',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id'),
    actorType: text('actor_type').notNull(),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: uuid('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    source: text('source').notNull(),
    requestId: text('request_id'),
    /**
     * Hash chain per firm (tech spec 90.3): `seq` counts from 1, `prev_hash` is the previous row's `hash` (null for the
     * first), `hash` is sha256 over the canonical row. Computed by `recordAudit`; null only on rows that predate the chain.
     */
    seq: bigint('seq', { mode: 'number' }),
    prevHash: text('prev_hash'),
    hash: text('hash'),
  },
  (t) => [
    index('audit_event_firm_at_idx').on(t.firmId, t.at),
    index('audit_event_entity_idx').on(t.entity, t.entityId),
    uniqueIndex('audit_event_firm_seq_uq').on(t.firmId, t.seq),
  ],
);

/**
 * Head of each firm's audit chain (latest `seq` and `hash`). `recordAudit` reads it instead of the audit rows, because an
 * SP user's session cannot see other SPs' events. Only firm isolation applies to it; the verifier compares it with the
 * last event row, which also exposes rows removed from the tail.
 */
export const auditChainHead = pgTable('audit_chain_head', {
  firmId: uuid('firm_id').primaryKey(),
  seq: bigint('seq', { mode: 'number' }).notNull(),
  hash: text('hash').notNull(),
});
