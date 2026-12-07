import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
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
  },
  (t) => [index('audit_event_firm_at_idx').on(t.firmId, t.at), index('audit_event_entity_idx').on(t.entity, t.entityId)],
);
