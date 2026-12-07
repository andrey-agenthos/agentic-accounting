import { sql } from 'drizzle-orm';
import { check, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Provider email events (Resend webhook), one row per delivery of the webhook: the primary key is the provider's event
 * id, so a retried delivery is a no-op. Platform-level (no firm): the event names a provider message id, which the
 * handler resolves to a firm's rows with the system role. Not reachable by app_user.
 */
export const emailEvent = pgTable('email_event', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  providerMessageId: text('provider_message_id'),
  recipients: jsonb('recipients').notNull().default([]),
  payload: jsonb('payload').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Addresses mail is no longer sent to: a permanent bounce or a spam complaint. Checked before every send; the row is
 * the platform's memory so one bad address does not keep hurting the sender reputation. Platform-level, system role only.
 */
export const emailSuppression = pgTable(
  'email_suppression',
  {
    address: text('address').primaryKey(),
    reason: text('reason').notNull(),
    eventId: text('event_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('email_suppression_reason_chk', sql`${t.reason} IN ('BOUNCE','COMPLAINT')`)],
);
