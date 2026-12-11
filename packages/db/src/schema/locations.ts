import { type AnyPgColumn, boolean, check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { standardColumns } from './common';

/** One bank account of the public-revenue (RS) list: the entrepreneur pays the slip to one of these. */
export type PublicRevenueAccount = { order: number; bankName: string; accountNumber: string };

/**
 * Platform reference data (no firm, no RLS): the tree of places a tax is paid in. An ENTITY is a root (`parent_id` null:
 * Republika Srpska, Federacija BiH); a CANTON hangs under its entity. Only the default location (Republika Srpska) is
 * live; the rest are soft-deleted (`deleted_at`) and never leave the API until someone un-hides them.
 */
export const location = pgTable(
  'location',
  {
    ...standardColumns(),
    parentId: uuid('parent_id').references((): AnyPgColumn => location.id),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    /** Tax and health-insurance accounts of a canton (FBiH). */
    taxAccount: text('tax_account'),
    healthInsuranceAccount: text('health_insurance_account'),
    /** The RS list of accounts public revenue is paid to. */
    publicRevenueAccounts: jsonb('public_revenue_accounts').$type<PublicRevenueAccount[]>(),
    isDefault: boolean('is_default').notNull().default(false),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('location_parent_idx').on(t.parentId),
    // One default at most.
    uniqueIndex('location_default_uq').on(t.isDefault).where(sql`is_default`),
    check('location_kind_chk', sql`kind IN ('ENTITY','CANTON')`),
    check('location_default_live_chk', sql`NOT is_default OR deleted_at IS NULL`),
  ],
);

/** A municipality and the 3-digit code every payment slip and tax form carries. Hidden together with its location. */
export const municipality = pgTable(
  'municipality',
  {
    ...standardColumns(),
    locationId: uuid('location_id').notNull().references(() => location.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('municipality_location_idx').on(t.locationId),
    // Codes repeat across cantons (033, 136), never inside one.
    uniqueIndex('municipality_location_code_uq').on(t.locationId, t.code),
    check('municipality_code_chk', sql`code ~ '^[0-9]{3}$'`),
  ],
);
