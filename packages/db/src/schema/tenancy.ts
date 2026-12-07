import { boolean, check, foreignKey, index, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { standardColumns } from './common';
import { user } from './auth';

/** The tenant root. RLS: `id = app.firm_id`. */
export const firm = pgTable('firm', {
  ...standardColumns(),
  name: text('name').notNull(),
  require2fa: boolean('require_2fa').notNull().default(false),
});

/** Firm-level table (tech spec 04 §4.1): role per membership. */
export const firmMember = pgTable(
  'firm_member',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    userId: uuid('user_id').notNull().references(() => user.id),
    role: text('role').notNull(),
    status: text('status').notNull().default('ACTIVE'),
  },
  (t) => [
    uniqueIndex('firm_member_firm_user_uq').on(t.firmId, t.userId),
    index('firm_member_user_idx').on(t.userId),
    check('firm_member_role_chk', sql`role IN ('OWNER','ACCOUNTANT')`),
    check('firm_member_status_chk', sql`status IN ('INVITED','ACTIVE','DISABLED')`),
  ],
);

/** A sole proprietor. `(id, firm_id)` is unique so children can carry a composite FK (invariant I-7). */
export const sp = pgTable(
  'sp',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    name: text('name').notNull(),
    ownerName: text('owner_name').notNull(),
    jib: text('jib'),
    status: text('status').notNull().default('ACTIVE'),
  },
  // A constraint, not an index: the composite FKs below are created in the same migration step as the tables.
  (t) => [unique('sp_id_firm_uq').on(t.id, t.firmId), index('sp_firm_idx').on(t.firmId)],
);

/** Which SPs an ACCOUNTANT may work in. A permission-layer rule, not RLS (tech spec 03 §3.4). */
export const spAssignment = pgTable(
  'sp_assignment',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    userId: uuid('user_id').notNull().references(() => user.id),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('sp_assignment_sp_user_uq').on(t.spId, t.userId),
    index('sp_assignment_user_idx').on(t.userId),
  ],
);

/** The SP owner's login: a full workspace for their own SP (tech spec 04 §4.2). */
export const spUser = pgTable(
  'sp_user',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    userId: uuid('user_id').notNull().references(() => user.id),
    status: text('status').notNull().default('ACTIVE'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('sp_user_user_uq').on(t.userId),
    index('sp_user_sp_idx').on(t.spId),
  ],
);
