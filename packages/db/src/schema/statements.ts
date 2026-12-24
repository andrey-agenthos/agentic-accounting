import { sql } from 'drizzle-orm';
import { boolean, char, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { customer } from './customer';
import { expenseCategory } from './ledger';
import { sp } from './tenancy';

/**
 * Bank statements slice (business 11, 12). Every table is SP-owned (tech spec 03 §3.1): `firm_id`, `sp_id`,
 * composite FK to `sp(id, firm_id)`, forced RLS (migration `statements`).
 */

/**
 * One business account of an SP (business 11.7). Attribution of a statement is by normalized number or IBAN plus currency.
 * `kind` decides the fields: DOMESTIC = account number in BAM; FOREIGN = IBAN + SWIFT in a foreign currency, optional intermediary bank.
 */
export const bankAccount = pgTable(
  'bank_account',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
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
    currency: char('currency', { length: 3 }).notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    origin: text('origin').notNull().default('MANUAL'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('bank_account_sp_number_uq').on(t.spId, t.accountNumber, t.currency),
    uniqueIndex('bank_account_sp_iban_uq').on(t.spId, t.iban, t.currency).where(sql`iban IS NOT NULL`),
    check('bank_account_origin_chk', sql`origin IN ('MANUAL','STATEMENT')`),
    check('bank_account_kind_chk', sql`(kind = 'DOMESTIC' AND account_number IS NOT NULL AND currency = 'BAM') OR (kind = 'FOREIGN' AND currency <> 'BAM' AND (iban IS NOT NULL OR account_number IS NOT NULL))`),
  ],
);

/**
 * A PDF in our own storage and its processing job (tech spec 05 §5.4). The status column is the durable queue the
 * worker drains: `QUEUED` rows ordered by `queued_at` (queue position = rows ahead of it, platform-wide).
 */
export const statementUpload = pgTable(
  'statement_upload',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    fileName: text('file_name').notNull(),
    storageKey: text('storage_key').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    /** Filled when the upload is confirmed (the worker side re-reads the stored bytes). */
    sha256: text('sha256'),
    /** `DELETED`: every statement of the file was deleted; the row lives until its file and VorxOS's copy are gone (`StatementPurger`). */
    status: text('status').notNull().default('PENDING_UPLOAD'),
    /** Provider failure reason (business 11.2) or `INTERNAL`. */
    failureReason: text('failure_reason'),
    /** Id of the provider job; ownership of provider documents is checked through this column (business 11.1). */
    providerJobId: text('provider_job_id'),
    attempts: integer('attempts').notNull().default(0),
    queuedAt: timestamp('queued_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** Statements created from this upload (a PDF may split into several). */
    statementCount: integer('statement_count').notNull().default(0),
    /** `UPLOAD` (a person uploaded the file) or `EMAIL` (it came to the firm address; tech 12.3). */
    source: text('source').notNull().default('UPLOAD'),
    /** The email it came in, for `EMAIL` uploads. */
    emailMessageId: uuid('email_message_id'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('statement_upload_sp_idx').on(t.spId, t.createdAt),
    index('statement_upload_queue_idx').on(t.status, t.queuedAt),
    // Identical content for the same SP is never processed twice (business 11.2, AC-9.5); race-safe.
    uniqueIndex('statement_upload_sha_uq').on(t.spId, t.sha256).where(sql`status IN ('QUEUED','PROCESSING','COMPLETED') AND sha256 IS NOT NULL`),
    check('statement_upload_source_chk', sql`source IN ('UPLOAD','EMAIL')`),
    check('statement_upload_status_chk', sql`status IN ('PENDING_UPLOAD','QUEUED','PROCESSING','COMPLETED','FAILED','DUPLICATE','DELETED')`),
  ],
);

export const statement = pgTable(
  'statement',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    uploadId: uuid('upload_id').notNull().references(() => statementUpload.id),
    bankAccountId: uuid('bank_account_id').references(() => bankAccount.id),
    fileName: text('file_name').notNull(),
    bankName: text('bank_name'),
    accountNumber: text('account_number').notNull(),
    iban: text('iban'),
    statementNumber: text('statement_number'),
    periodFrom: date('period_from', { mode: 'string' }).notNull(),
    periodTo: date('period_to', { mode: 'string' }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    openingBalance: numeric('opening_balance', { precision: 14, scale: 2 }).notNull(),
    closingBalance: numeric('closing_balance', { precision: 14, scale: 2 }).notNull(),
    totalIn: numeric('total_in', { precision: 14, scale: 2 }).notNull(),
    totalOut: numeric('total_out', { precision: 14, scale: 2 }).notNull(),
    lineCount: integer('line_count').notNull().default(0),
    status: text('status').notNull().default('PARSED'),
    /** Provider warnings (business 11.4): `[{code, row?, detail?, resolved}]`. Unresolved ones block booking. */
    warnings: jsonb('warnings').notNull().default(sql`'[]'::jsonb`),
    bookedAt: timestamp('booked_at', { withTimezone: true }),
    bookedBy: uuid('booked_by'),
    /** The provider's document this statement was read from: how its duplicate pairs are recognised (business 11.5). Null for older rows. */
    providerDocumentId: text('provider_document_id'),
    /**
     * What the provider says about duplicates: `PENDING` not asked yet, `CLEAR`, or `OPEN` (it carries another statement's
     * transactions). Only `CLEAR` books. Null: imported before statements booked themselves; nothing asks until a person does.
     */
    duplicateCheck: text('duplicate_check'),
    duplicateCheckedAt: timestamp('duplicate_checked_at', { withTimezone: true }),
    /** The open pairs: `[{statement_id, kind}]`, statements of the same SP only. */
    duplicateOf: jsonb('duplicate_of').notNull().default(sql`'[]'::jsonb`),
    /** Statements a person said to count next to this one ("Računaj oba"). */
    countedWith: uuid('counted_with').array().notNull().default(sql`'{}'::uuid[]`),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('statement_sp_period_idx').on(t.spId, t.periodTo, t.id),
    index('statement_upload_idx').on(t.uploadId),
    index('statement_duplicate_due_idx').on(t.duplicateCheckedAt).where(sql`status = 'PARSED' AND duplicate_check IN ('PENDING','OPEN')`),
    check('statement_duplicate_check_chk', sql`duplicate_check IN ('PENDING','CLEAR','OPEN')`),
    check('statement_status_chk', sql`status IN ('PARSED','BOOKED','SUPERSEDED','DELETED')`),
  ],
);

/** A transaction line. Matching state lives on the line (business 12.1.3). */
export const statementLine = pgTable(
  'statement_line',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    statementId: uuid('statement_id').notNull().references(() => statement.id, { onDelete: 'cascade' }),
    rowIndex: integer('row_index').notNull(),
    postedAt: date('posted_at', { mode: 'string' }).notNull(),
    valueDate: date('value_date', { mode: 'string' }),
    direction: text('direction').notNull(),
    /** Signed: out is negative. */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    description: text('description').notNull().default(''),
    counterpartyName: text('counterparty_name').notNull().default(''),
    counterpartyAccount: text('counterparty_account'),
    /** Poziv na broj. */
    reference: text('reference'),
    bankReference: text('bank_reference'),
    fee: numeric('fee', { precision: 14, scale: 2 }),
    balanceAfter: numeric('balance_after', { precision: 14, scale: 2 }),
    /** Payment-slip facts (business 12.3.2): from the parser when it delivers them, else read from the text at import. */
    revenueCode: text('revenue_code'),
    taxPeriodFrom: date('tax_period_from', { mode: 'string' }),
    taxPeriodTo: date('tax_period_to', { mode: 'string' }),
    /** `(account, posted_at, amount, normalized text)#occurrence` (business 11.5). */
    fingerprint: text('fingerprint').notNull(),
    // Matching state.
    resolution: text('resolution').notNull().default('PENDING'),
    class: text('class'),
    confidenceBand: text('confidence_band'),
    score: integer('score'),
    evidence: jsonb('evidence').notNull().default(sql`'[]'::jsonb`),
    suggestions: jsonb('suggestions').notNull().default(sql`'[]'::jsonb`),
    matchedCustomerId: uuid('matched_customer_id').references(() => customer.id),
    /** Id of an invoice of the invoices slice; no FK across slices until that table exists on this branch. */
    matchedInvoiceId: uuid('matched_invoice_id'),
    appliedRuleId: uuid('applied_rule_id'),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Review item type (business 12.5.2) while the line waits for a human. */
    reviewType: text('review_type'),
    /** Forwarded to the SP user with "Pitaj preduzetnika" (business 12.5.1, Q-T-01). */
    askSp: boolean('ask_sp').notNull().default(false),
    /** The AI adapter failed or timed out for this line (business 12.4.6): no suggestion from it, no user-visible error. */
    aiUnavailable: boolean('ai_unavailable').notNull().default(false),
    /** The split decided for a `CUSTOMER_PAYMENT`: `[{invoice_id, amount}]`, amounts in the line currency. */
    allocations: jsonb('allocations').notNull().default(sql`'[]'::jsonb`),
    /**
     * The expense category decided for an `EXPENSE` line: a business category, or a system one in `system_category` (as on
     * `expense`). The expense takes it over when the statement is booked; from then on the expense's category counts.
     */
    categoryId: uuid('category_id').references(() => expenseCategory.id),
    systemCategory: text('system_category'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('statement_line_sp_date_idx').on(t.spId, t.postedAt, t.id),
    index('statement_line_statement_idx').on(t.statementId, t.rowIndex),
    index('statement_line_review_idx').on(t.spId, t.resolution),
    // A line already booked from another live statement of the same account is skipped as OVERLAP (business 11.5).
    uniqueIndex('statement_line_fingerprint_uq').on(t.spId, t.fingerprint).where(sql`resolution <> 'SKIPPED_OVERLAP'`),
    check('statement_line_direction_chk', sql`direction IN ('IN','OUT')`),
    check('statement_line_sign_chk', sql`(direction = 'IN' AND amount >= 0) OR (direction = 'OUT' AND amount <= 0)`),
    check(
      'statement_line_resolution_chk',
      sql`resolution IN ('PENDING','AUTO','CONFIRMED','MANUAL','REVIEW','REVIEW_NO_SUGGESTION','SKIPPED_OVERLAP','IGNORED')`,
    ),
  ],
);

/**
 * A learned rule (business 12.4). This pass creates SP-scope rules only: FIRM and PLATFORM scope are suggestion-only
 * layers that arrive with the learning slice; the column stays so no migration is needed then.
 */
export const matchRule = pgTable(
  'match_rule',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    scope: text('scope').notNull().default('SP'),
    direction: text('direction').notNull(),
    keyType: text('key_type').notNull(),
    key: text('key').notNull(),
    outcomeClass: text('outcome_class').notNull(),
    customerId: uuid('customer_id').references(() => customer.id),
    /** For the outcome `EXPENSE`: the category it is filed under (business 12.4.1); both null = "Bez kategorije". */
    categoryId: uuid('category_id').references(() => expenseCategory.id),
    systemCategory: text('system_category'),
    status: text('status').notNull().default('TRUSTED'),
    confirmations: integer('confirmations').notNull().default(1),
    reversals: integer('reversals').notNull().default(0),
    hits: integer('hits').notNull().default(0),
    lastHitAt: timestamp('last_hit_at', { withTimezone: true }),
    createdFromLineId: uuid('created_from_line_id'),
    /** `member` or `sp_user`: a rule taught by an SP user never counts toward FIRM promotion (business 12.4.3, Q-T-02). */
    createdByActorType: text('created_by_actor_type').notNull(),
    /** Observed min and max of |amount| of the lines this rule decided; the band is ±30% after 3 uses (business 12.4.1). */
    amountMin: numeric('amount_min', { precision: 14, scale: 2 }),
    amountMax: numeric('amount_max', { precision: 14, scale: 2 }),
    /** One payer mapped to several customers (Payoneer, PayPal): ignored as evidence (business 12.4.3). */
    shared: boolean('shared').notNull().default(false),
    /** An accountant confirmed a rule an SP user taught (it then counts as a member decision, Q-T-02). */
    confirmedBy: uuid('confirmed_by'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('match_rule_key_uq').on(t.spId, t.direction, t.keyType, t.key),
    check('match_rule_scope_chk', sql`scope = 'SP'`),
    check('match_rule_key_type_chk', sql`key_type IN ('ACCOUNT','NAME_KEY')`),
    check('match_rule_status_chk', sql`status IN ('TRUSTED','SUGGEST','DISABLED')`),
  ],
);
