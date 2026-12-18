import { sql } from 'drizzle-orm';
import { boolean, char, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth';
import { standardColumns } from './common';
import { firm, sp } from './tenancy';

/**
 * Settings, subscription, data export and deletion (business 19). Firm-level tables carry `firm_id` and the firm
 * policy only; SP-level tables also carry `sp_id`, the composite FK and the restrictive SP policy (tech spec 03 §3.1).
 */

/**
 * Per-user preferences and the deletion marker (business 19.1). Global like the auth tables: a user can belong to
 * several firms, so there is no tenant here.
 */
export const userSettings = pgTable(
  'user_settings',
  {
    userId: uuid('user_id').primaryKey().references(() => user.id, { onDelete: 'cascade' }),
    language: text('language').notNull().default('ba'),
    theme: text('theme').notNull().default('system'),
    phone: text('phone'),
    /** Set when the user deleted their account: sign-in is blocked from then on. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** Personal data in the user row is replaced at this time (`retention.member_anonymize_days`). */
    anonymizeAfter: timestamp('anonymize_after', { withTimezone: true }),
    anonymizedAt: timestamp('anonymized_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('user_settings_language_chk', sql`language IN ('ba','sr','en')`),
    check('user_settings_theme_chk', sql`theme IN ('light','dark','system')`),
    index('user_settings_anonymize_idx').on(t.anonymizeAfter).where(sql`anonymized_at IS NULL AND anonymize_after IS NOT NULL`),
  ],
);

/** One row per firm: the profile, the fee defaults (business 19.2) and the closing state (19.6). Created on first read. */
export const firmSettings = pgTable(
  'firm_settings',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    jib: text('jib'),
    address: text('address'),
    city: text('city'),
    municipality: text('municipality'),
    email: text('email'),
    phone: text('phone'),
    licenseNumber: text('license_number'),
    /** A small PNG or JPEG as a data URL (business 19.2): the header of the mail the firm sends to its SPs. */
    logo: text('logo'),
    // Naknade.
    defaultFee: numeric('default_fee', { precision: 14, scale: 2 }),
    feeDueDay: integer('fee_due_day').notNull().default(15),
    feeChargeMode: text('fee_charge_mode').notNull().default('ARREARS'),
    feeSlipPurpose: text('fee_slip_purpose'),
    /** Accountants see Naplata for their assigned SPs (business 29.3, Q-FC-01). */
    feesAccountantsSeeCollection: boolean('fees_accountants_see_collection').notNull().default(false),
    /** Set when the owner finishes (or skips to the end of) the firm wizard; null keeps showing it (business 05 §5.1.3). */
    onboardingCompletedAt: timestamp('onboarding_completed_at', { withTimezone: true }),
    marketingConsent: boolean('marketing_consent').notNull().default(false),
    /** Layout of the income book screen and PDF (business 26.3): `V1` (own layout) or `V2` (the official form). */
    incomeBookVersion: text('income_book_version').notNull().default('V1'),
    // Zatvaranje biroa (19.6): the firm stays the controller; books are kept read-only.
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by'),
    /** Team, settings and notifications are purged at this time (`retention.grace_days`). */
    purgeAfter: timestamp('purge_after', { withTimezone: true }),
    purgedAt: timestamp('purged_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('firm_settings_firm_uq').on(t.firmId),
    check('firm_settings_fee_mode_chk', sql`fee_charge_mode IN ('ADVANCE','ARREARS')`),
    check('firm_settings_due_day_chk', sql`fee_due_day BETWEEN 1 AND 28`),
    check('firm_settings_income_book_version_chk', sql`income_book_version IN ('V1','V2')`),
  ],
);

/** Accounts that receive the firm's fees (business 19.2 "Bankovni računi biroa"). */
export const firmBankAccount = pgTable(
  'firm_bank_account',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    /** DOMESTIC = account number in BAM; FOREIGN = IBAN + SWIFT in a foreign currency (business 11.7). */
    kind: text('kind').notNull().default('DOMESTIC'),
    bankName: text('bank_name'),
    bankAddress: text('bank_address'),
    /** Digits only. Required for DOMESTIC, optional for FOREIGN. */
    accountNumber: text('account_number'),
    iban: text('iban'),
    swift: text('swift'),
    intermediaryBankName: text('intermediary_bank_name'),
    intermediaryBankAddress: text('intermediary_bank_address'),
    intermediarySwift: text('intermediary_swift'),
    currency: char('currency', { length: 3 }).notNull().default('BAM'),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    uniqueIndex('firm_bank_account_number_uq').on(t.firmId, t.accountNumber),
    uniqueIndex('firm_bank_account_iban_uq').on(t.firmId, t.iban).where(sql`iban IS NOT NULL`),
    uniqueIndex('firm_bank_account_default_uq').on(t.firmId).where(sql`is_default AND is_active`),
    check('firm_bank_account_kind_chk', sql`(kind = 'DOMESTIC' AND account_number IS NOT NULL AND currency = 'BAM') OR (kind = 'FOREIGN' AND currency <> 'BAM' AND iban IS NOT NULL)`),
  ],
);

/** The SP's own preferences (business 19.3): invoicing defaults, automation opt-ins, SP email opt-outs. */
export const spSettings = pgTable(
  'sp_settings',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    // Fakturisanje.
    invoiceNumberPattern: text('invoice_number_pattern').notNull().default('{N}/{YYYY}'),
    proformaNumberPattern: text('proforma_number_pattern').notNull().default('P-{N}/{YYYY}'),
    creditNoteNumberPattern: text('credit_note_number_pattern').notNull().default('KO-{N}/{YYYY}'),
    /** Zero padding of `{N}` and whether the counter restarts every year (business 17.2.2). */
    numberWidth: integer('number_width').notNull().default(3),
    numberResetYearly: boolean('number_reset_yearly').notNull().default(true),
    /** A small PNG or JPEG as a data URL (business 17.2.4). */
    logo: text('logo'),
    showBamEquivalent: boolean('show_bam_equivalent').notNull().default(true),
    showPaymentReference: boolean('show_payment_reference').notNull().default(false),
    paymentTermsDays: integer('payment_terms_days').notNull().default(15),
    defaultIncomeColumn: text('default_income_column').notNull().default('services'),
    template: text('template').notNull().default('classic'),
    accentColor: text('accent_color'),
    documentLanguage: text('document_language').notNull().default('ba'),
    notes: text('notes'),
    footer: text('footer'),
    placeOfIssue: text('place_of_issue'),
    validWithoutStamp: boolean('valid_without_stamp').notNull().default(true),
    nonVatNote: text('non_vat_note'),
    // Bankovni računi: the treasury account used for slips (restricted row).
    treasuryAccount: text('treasury_account'),
    // Automatizacija: opt-in auto-apply of HIGH matches per class (business 12.1.5) and category extras.
    autoApplyClasses: jsonb('auto_apply_classes').notNull().default(sql`'[]'::jsonb`),
    categoryExtras: jsonb('category_extras').notNull().default(sql`'[]'::jsonb`),
    // Obavještenja SP-u: notification types the SP opted out of.
    emailOptOuts: jsonb('email_opt_outs').notNull().default(sql`'[]'::jsonb`),
    // Kraj poslovanja (19.6): an ended SP is read-only and purged after `retention.years`.
    endedAt: timestamp('ended_at', { withTimezone: true }),
    purgeAfter: timestamp('purge_after', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('sp_settings_sp_uq').on(t.spId),
    check('sp_settings_income_column_chk', sql`default_income_column IN ('services','goods','products','other')`),
    check('sp_settings_language_chk', sql`document_language IN ('ba','en')`),
    check('sp_settings_template_chk', sql`template IN ('classic','modern')`),
    check('sp_settings_width_chk', sql`number_width BETWEEN 1 AND 9`),
    check('sp_settings_terms_chk', sql`payment_terms_days BETWEEN 0 AND 365`),
    index('sp_settings_purge_idx').on(t.purgeAfter).where(sql`purge_after IS NOT NULL`),
  ],
);

/** Dated service-fee schedule of an SP (business 19.3 "Naknada biroa"; a restricted row). */
export const spFeeSchedule = pgTable(
  'sp_fee_schedule',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('sp_fee_schedule_sp_from_uq').on(t.spId, t.validFrom),
    check('sp_fee_schedule_amount_chk', sql`amount >= 0`),
  ],
);

/**
 * The firm's subscription (business 19.4): one row per firm, created on first read with the 14-day trial. The payment
 * provider (Stripe) sits behind a port; `provider_*` hold its references and are null for the stub.
 */
export const subscription = pgTable(
  'subscription',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    status: text('status').notNull().default('trialing'),
    method: text('method'),
    interval: text('interval').notNull().default('MONTH'),
    trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }).notNull(),
    currentPeriodStart: date('current_period_start', { mode: 'string' }),
    currentPeriodEnd: date('current_period_end', { mode: 'string' }),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    /** After a failed payment: banners until this time, read-only mode after it. */
    graceEndsAt: timestamp('grace_ends_at', { withTimezone: true }),
    provider: text('provider'),
    providerCustomerRef: text('provider_customer_ref'),
    providerSubscriptionRef: text('provider_subscription_ref'),
  },
  (t) => [
    uniqueIndex('subscription_firm_uq').on(t.firmId),
    uniqueIndex('subscription_provider_customer_uq').on(t.providerCustomerRef).where(sql`provider_customer_ref IS NOT NULL`),
    index('subscription_provider_sub_idx').on(t.providerSubscriptionRef).where(sql`provider_subscription_ref IS NOT NULL`),
    check('subscription_status_chk', sql`status IN ('trialing','active','past_due','paused','cancelled')`),
    check('subscription_method_chk', sql`method IS NULL OR method IN ('CARD','TRANSFER')`),
    check('subscription_interval_chk', sql`interval IN ('MONTH','YEAR')`),
  ],
);

/** An invoice of the platform to a firm (card: mirrored from the provider; transfer: issued by us, business 19.4). */
export const billingInvoice = pgTable(
  'billing_invoice',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    number: text('number').notNull(),
    periodStart: date('period_start', { mode: 'string' }).notNull(),
    periodEnd: date('period_end', { mode: 'string' }).notNull(),
    activeSpCount: integer('active_sp_count').notNull(),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /** The SPs counted: `[{ id, name }]`. */
    lines: jsonb('lines').notNull().default(sql`'[]'::jsonb`),
    method: text('method').notNull(),
    status: text('status').notNull().default('OPEN'),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    providerRef: text('provider_ref'),
    /** Hosted invoice page of the provider (card invoices come from Stripe, business 19.4). */
    providerUrl: text('provider_url'),
  },
  (t) => [
    uniqueIndex('billing_invoice_number_uq').on(t.firmId, t.number),
    uniqueIndex('billing_invoice_provider_ref_uq').on(t.firmId, t.providerRef).where(sql`provider_ref IS NOT NULL`),
    uniqueIndex('billing_invoice_period_uq').on(t.firmId, t.periodStart).where(sql`status <> 'VOID'`),
    check('billing_invoice_status_chk', sql`status IN ('OPEN','PAID','VOID','FAILED')`),
    check('billing_invoice_method_chk', sql`method IN ('CARD','TRANSFER')`),
  ],
);

/** A requested data export (business 19.5). SP exports have `sp_id`; a firm export is one ZIP of all SPs. */
export const dataExport = pgTable(
  'data_export',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    spId: uuid('sp_id'),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('QUEUED'),
    requestedBy: uuid('requested_by').notNull(),
    storageKey: text('storage_key'),
    fileName: text('file_name'),
    sizeBytes: integer('size_bytes'),
    failure: text('failure'),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** The download link works for 24 hours. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('data_export_firm_idx').on(t.firmId, t.createdAt),
    index('data_export_queue_idx').on(t.status, t.createdAt),
    check('data_export_kind_chk', sql`kind IN ('SP','FIRM')`),
    check('data_export_status_chk', sql`status IN ('QUEUED','RUNNING','READY','FAILED','EXPIRED')`),
    check('data_export_scope_chk', sql`(kind = 'SP' AND sp_id IS NOT NULL) OR (kind = 'FIRM' AND sp_id IS NULL)`),
  ],
);

/** Provider webhook events already applied: the unique key makes the handler idempotent (tech spec 05). */
export const billingEvent = pgTable(
  'billing_event',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull().references(() => firm.id),
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    type: text('type').notNull(),
  },
  (t) => [uniqueIndex('billing_event_provider_event_uq').on(t.provider, t.eventId)],
);
