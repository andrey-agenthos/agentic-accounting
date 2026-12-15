import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { newId } from './common';

/**
 * One ask for access by an accountant's firm (business 27, tech spec 15 §15.3). Platform-level: no firm exists yet,
 * so there is no `firm_id` and no RLS policy; only the system role (`runCrossFirm`) reaches it. The review and
 * sign-up tokens are stored as SHA-256 hashes only.
 */
export const accessRequest = pgTable(
  'access_request',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    /** Lower-case. */
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    firmName: text('firm_name').notNull(),
    city: text('city'),
    spCountBand: text('sp_count_band').notNull(),
    currentTool: text('current_tool'),
    contactChannel: text('contact_channel').notNull(),
    message: text('message'),
    /** The UI language at submit; mail to the requester uses it. */
    locale: text('locale').notNull(),
    consentAt: timestamp('consent_at', { withTimezone: true }).notNull(),
    consentVersion: text('consent_version').notNull(),
    status: text('status').notNull().default('PENDING'),
    reviewTokenHash: text('review_token_hash').notNull(),
    reviewExpiresAt: timestamp('review_expires_at', { withTimezone: true }).notNull(),
    /** Set on approve, cleared on decline and on registration. */
    signupTokenHash: text('signup_token_hash'),
    signupExpiresAt: timestamp('signup_expires_at', { withTimezone: true }),
    operatorNote: text('operator_note'),
    /** The last approve or decline. */
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    registeredAt: timestamp('registered_at', { withTimezone: true }),
    /** A new request whose address was declined before (business 27.4.1). */
    previousDeclinedAt: timestamp('previous_declined_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('access_request_review_token_uq').on(t.reviewTokenHash),
    uniqueIndex('access_request_signup_token_uq')
      .on(t.signupTokenHash)
      .where(sql`signup_token_hash IS NOT NULL`),
    // One open request per address: the service checks under an advisory lock, this makes it race-safe.
    uniqueIndex('access_request_open_email_uq')
      .on(t.email)
      .where(sql`status IN ('PENDING','APPROVED')`),
    index('access_request_status_updated_idx').on(t.status, t.updatedAt),
    check(
      'access_request_band_chk',
      sql`${t.spCountBand} IN ('1-10','11-30','31-60','61-100','100+')`,
    ),
    check(
      'access_request_channel_chk',
      sql`${t.contactChannel} IN ('PHONE','VIBER','WHATSAPP','EMAIL')`,
    ),
    check(
      'access_request_status_chk',
      sql`${t.status} IN ('PENDING','APPROVED','DECLINED','REGISTERED')`,
    ),
  ],
);
