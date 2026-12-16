import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth';
import { newId } from './common';

/**
 * OAuth 2.1 for the read-only MCP endpoint (tech spec 04 §4.6). Global like the Better Auth tables: a token is resolved
 * before any firm is known, so there is no RLS here and the app reaches these tables through `authDb()`. A grant is
 * bound to one context the user chose on the consent screen; its columns are `context_*`, not `firm_id`/`sp_id`, because
 * this is not tenant data (the context is checked again against the live memberships on every call). Codes and tokens
 * are stored as SHA-256 hashes only.
 */
export const oauthClient = pgTable('oauth_client', {
  /** The `client_id` handed out by dynamic client registration (RFC 7591). */
  id: uuid('id').primaryKey().$defaultFn(newId),
  name: text('name').notNull(),
  /** Exact-match list; https, or http on a loopback host only. */
  redirectUris: text('redirect_uris').array().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const oauthCode = pgTable(
  'oauth_code',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    codeHash: text('code_hash').notNull(),
    clientId: uuid('client_id').notNull().references(() => oauthClient.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    contextFirmId: uuid('context_firm_id').notNull(),
    contextSpId: uuid('context_sp_id'),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    scope: text('scope').notNull(),
    resource: text('resource'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('oauth_code_hash_uq').on(t.codeHash)],
);

/** One connection of an app to a user's context; what the user sees and revokes under "Connected apps". */
export const oauthGrant = pgTable(
  'oauth_grant',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    clientId: uuid('client_id').notNull().references(() => oauthClient.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    contextFirmId: uuid('context_firm_id').notNull(),
    contextSpId: uuid('context_sp_id'),
    scope: text('scope').notNull(),
    resource: text('resource'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('oauth_grant_user_idx').on(t.userId)],
);

export const oauthToken = pgTable(
  'oauth_token',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    grantId: uuid('grant_id').notNull().references(() => oauthGrant.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** A refresh token is single use: set when it was exchanged. Presenting it again revokes the whole grant. */
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('oauth_token_hash_uq').on(t.tokenHash),
    index('oauth_token_grant_idx').on(t.grantId),
    check('oauth_token_kind_chk', sql`${t.kind} IN ('ACCESS','REFRESH')`),
  ],
);
