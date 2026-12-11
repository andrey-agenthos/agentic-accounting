import { boolean, check, date, foreignKey, index, numeric, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { standardColumns } from './common';
import { user } from './auth';
import { municipality } from './locations';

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
    /** DRAFT until the onboarding wizard is finished (business 5.3, 5.5). */
    status: text('status').notNull().default('ACTIVE'),
    // Step 1: Osnovno.
    activityCode: text('activity_code'),
    activityType: text('activity_type'),
    registrationDate: date('registration_date', { mode: 'string' }),
    /** Free text as printed on forms ("014 Banja Luka"); set from `municipalityId` when one is picked. */
    municipality: text('municipality'),
    municipalityId: uuid('municipality_id').references(() => municipality.id),
    address: text('address'),
    city: text('city'),
    postalCode: text('postal_code'),
    smallEntrepreneur: boolean('small_entrepreneur').notNull().default(false),
    // Step 2: Vlasnik. The JMBG is stored whole and only ever returned masked.
    jmbg: text('jmbg'),
    contactEmail: text('contact_email'),
    secondEmail: text('second_email'),
    phone: text('phone'),
    homeAddress: text('home_address'),
    // Step 4: Usluga biroa.
    monthlyFee: numeric('monthly_fee', { precision: 14, scale: 2 }),
    /**
     * The two flags of business 26.1, mirrored from the open `sp_regime_period` row: the category (small or bigger)
     * and the PDV status. Every branch reads them through `isSmallSp` / `isInPdv` (R-26.1.0).
     */
    taxRegime: text('tax_regime').notNull().default('SMALL_LUMP_SUM'),
    pdvStatus: text('pdv_status').notNull().default('NOT_IN_PDV'),
    pdvNumber: text('pdv_number'),
    /** The day YTD collected income first passed the limit this year; null while SMALL (business 2.2, `OVER_LIMIT`). */
    overLimitSince: date('over_limit_since', { mode: 'string' }),
  },
  // A constraint, not an index: the composite FKs below are created in the same migration step as the tables.
  (t) => [
    unique('sp_id_firm_uq').on(t.id, t.firmId),
    index('sp_firm_idx').on(t.firmId),
    // R-5.3: one JIB per firm.
    uniqueIndex('sp_firm_jib_uq').on(t.firmId, t.jib).where(sql`jib IS NOT NULL`),
    check('sp_status_chk', sql`status IN ('DRAFT','ACTIVE','PAUSED','CLOSED','ENDED')`),
    check('sp_tax_regime_chk', sql`tax_regime IN ('SMALL_LUMP_SUM','STANDARD')`),
    check('sp_pdv_status_chk', sql`pdv_status IN ('NOT_IN_PDV','IN_PDV')`),
    // R-26.1.1: a small entrepreneur is never in PDV.
    check('sp_category_chk', sql`NOT (tax_regime = 'SMALL_LUMP_SUM' AND pdv_status = 'IN_PDV')`),
    check('sp_activity_type_chk', sql`activity_type IS NULL OR activity_type IN ('PRIMARY','SUPPLEMENTARY','ADDITIONAL')`),
  ],
);

/** The tax regime an SP was in, with dates (business 22.2 item 5). The open row (`valid_to` null) is the current regime. */
export const spRegimePeriod = pgTable(
  'sp_regime_period',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    taxRegime: text('tax_regime').notNull(),
    pdvStatus: text('pdv_status').notNull().default('NOT_IN_PDV'),
    pdvNumber: text('pdv_number'),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('sp_regime_period_from_uq').on(t.spId, t.validFrom),
    check('sp_regime_period_regime_chk', sql`tax_regime IN ('SMALL_LUMP_SUM','STANDARD')`),
    check('sp_regime_period_pdv_chk', sql`pdv_status IN ('NOT_IN_PDV','IN_PDV') AND NOT (tax_regime = 'SMALL_LUMP_SUM' AND pdv_status = 'IN_PDV')`),
  ],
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
    // One SP user per SP in the MVP (business 5.2a).
    uniqueIndex('sp_user_sp_uq').on(t.spId),
    index('sp_user_sp_idx').on(t.spId),
  ],
);

/**
 * A pending invitation of a team member (kind MEMBER) or of an SP's owner (kind SP_USER). The account and the
 * membership are created on acceptance; until then the invitation is the only record (business 5.2, 5.2a).
 * The token is shown once, in the email; only its SHA-256 is stored.
 */
export const invitation = pgTable(
  'invitation',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    /** Set for SP_USER invitations. */
    spId: uuid('sp_id'),
    kind: text('kind').notNull(),
    email: text('email').notNull(),
    /** Role of the invited member (kind MEMBER). */
    role: text('role'),
    tokenHash: text('token_hash').notNull(),
    status: text('status').notNull().default('PENDING'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    invitedBy: uuid('invited_by').notNull().references(() => user.id),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedBy: uuid('accepted_by').references(() => user.id),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('invitation_token_uq').on(t.tokenHash),
    index('invitation_firm_idx').on(t.firmId, t.status),
    // One open invitation per email and firm (members), one per SP (SP users): the service checks, these make it race-safe.
    uniqueIndex('invitation_open_member_uq').on(t.firmId, t.email).where(sql`kind = 'MEMBER' AND status = 'PENDING'`),
    uniqueIndex('invitation_open_sp_uq').on(t.spId).where(sql`kind = 'SP_USER' AND status = 'PENDING'`),
    check('invitation_kind_chk', sql`(kind = 'MEMBER' AND sp_id IS NULL AND role IN ('OWNER','ACCOUNTANT')) OR (kind = 'SP_USER' AND sp_id IS NOT NULL AND role IS NULL)`),
    check('invitation_status_chk', sql`status IN ('PENDING','ACCEPTED','REVOKED')`),
  ],
);
