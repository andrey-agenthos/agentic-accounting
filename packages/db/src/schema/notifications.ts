import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { user } from './auth';
import { sp } from './tenancy';

/**
 * Notification engine (business 18). One row per recipient and channel. `sp_id` is nullable (firm-level events) and
 * carries the restrictive SP policy: an SP user never sees firm-level rows, only those of their own SP.
 */
export const notification = pgTable(
  'notification',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id'),
    recipientUserId: uuid('recipient_user_id').references(() => user.id),
    /** SPs without a login are reached by email only (business 18.1). */
    recipientEmail: text('recipient_email'),
    type: text('type').notNull(),
    severity: text('severity').notNull(),
    /** Rendered in the default locale at creation: the email subject and body, and the fallback for the app. */
    title: text('title').notNull(),
    body: text('body').notNull(),
    /** Message params: the app re-renders title and body in the viewer's locale from `type` + `params`. */
    params: jsonb('params').notNull().default(sql`'{}'::jsonb`),
    actionUrl: text('action_url'),
    dueDate: date('due_date', { mode: 'string' }),
    /** One notification per event per recipient and channel, e.g. `contrib_due:{sp}:2026-11`. */
    dedupeKey: text('dedupe_key').notNull(),
    status: text('status').notNull().default('UNREAD'),
    channel: text('channel').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** The email provider's message id and, when a bounce or complaint arrived, when (Resend webhook). */
    providerMessageId: text('provider_message_id'),
    bouncedAt: timestamp('bounced_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('notification_inbox_idx').on(t.firmId, t.recipientUserId, t.channel, t.createdAt),
    index('notification_provider_message_idx').on(t.providerMessageId),
    index('notification_dedupe_idx').on(t.firmId, t.dedupeKey),
    uniqueIndex('notification_user_dedupe_uq').on(t.recipientUserId, t.channel, t.dedupeKey).where(sql`recipient_user_id IS NOT NULL`),
    uniqueIndex('notification_email_dedupe_uq').on(t.recipientEmail, t.channel, t.dedupeKey).where(sql`recipient_user_id IS NULL`),
    check('notification_recipient_chk', sql`recipient_user_id IS NOT NULL OR recipient_email IS NOT NULL`),
    check('notification_severity_chk', sql`severity IN ('INFO','WARNING','CRITICAL')`),
    check('notification_status_chk', sql`status IN ('UNREAD','READ','DONE','DISMISSED')`),
    check('notification_channel_chk', sql`channel IN ('IN_APP','EMAIL')`),
  ],
);

/** Per user and firm: the type × channel matrix (business 18.3). A missing row means the catalogue default. */
export const notificationPreference = pgTable(
  'notification_preference',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    userId: uuid('user_id').notNull().references(() => user.id),
    type: text('type').notNull(),
    inApp: boolean('in_app').notNull().default(true),
    email: boolean('email').notNull().default(true),
  },
  (t) => [uniqueIndex('notification_preference_uq').on(t.firmId, t.userId, t.type)],
);
