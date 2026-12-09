import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { firm, sp } from './tenancy';

/**
 * The firm's private email address for document import (business 25.2, tech 12). One row per firm, created on first read.
 * `sync_state` is the state of the copy VorxOS keeps (tech 12.2): a failure never blocks the user.
 */
export const emailIntake = pgTable(
  'email_intake',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    /** The local part of the firm's address: `{alias}@{inbound domain}`. Unique across all firms, chosen by the OWNER (business 25.2). */
    alias: text('alias').notNull(),
    autoScan: boolean('auto_scan').notNull().default(true),
    paused: boolean('paused').notNull().default(false),
    syncState: text('sync_state').notNull().default('PENDING'),
    syncError: text('sync_error'),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    lastReceivedAt: timestamp('last_received_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('email_intake_firm_uq').on(t.firmId),
    uniqueIndex('email_intake_alias_uq').on(t.alias),
    check('email_intake_alias_chk', sql`alias ~ '^[a-z0-9]([a-z0-9-]{1,30})[a-z0-9]$'`),
    check('email_intake_sync_chk', sql`sync_state IN ('PENDING','SYNCED','FAILED')`),
  ],
);

/** Verified senders and the block list of a firm (business 25.3). `value` is stored lower-case. */
export const emailSender = pgTable(
  'email_sender',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    kind: text('kind').notNull(),
    value: text('value').notNull(),
    /** The sender belongs to this SP: the first routing hint (business 25.5). */
    spId: uuid('sp_id'),
  },
  (t) => [
    uniqueIndex('email_sender_value_uq').on(t.firmId, t.kind, t.value),
    index('email_sender_firm_idx').on(t.firmId),
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    check('email_sender_kind_chk', sql`kind IN ('EMAIL','DOMAIN','BLOCK')`),
  ],
);
