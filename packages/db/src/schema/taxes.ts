import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { expense } from './ledger';
import { sp } from './tenancy';

/**
 * Taxes, contributions and official forms (business 15, 10). SP-owned tables: `firm_id` + `sp_id`, the composite FK to
 * `sp(id, firm_id)` and forced RLS (migration `taxes`). The service-fee obligation is a different table (slice 08).
 */

/** Dated events that cut a month into segments (business 02 §2.3a). Activity history, pauses and the closing day. */
export const spLifecycleEvent = pgTable(
  'sp_lifecycle_event',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    kind: text('kind').notNull(),
    effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
    activityType: text('activity_type'),
    /** ADDITIONAL activity of an owner employed elsewhere: no contributions (Q-RS-04). */
    employedElsewhere: boolean('employed_elsewhere').notNull().default(false),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('sp_lifecycle_event_sp_idx').on(t.spId, t.effectiveOn, t.createdAt),
    check('sp_lifecycle_event_kind_chk', sql`kind IN ('ACTIVITY','PAUSE_START','PAUSE_END','CLOSE')`),
    check('sp_lifecycle_event_activity_chk', sql`(kind = 'ACTIVITY') = (activity_type IS NOT NULL) AND (activity_type IS NULL OR activity_type IN ('PRIMARY','SUPPLEMENTARY','ADDITIONAL'))`),
  ],
);

/**
 * One contribution or income-tax obligation of an SP and month (business 15.1). `amount` is what is owed and freezes
 * with the first payment (invariant I-4); `calculated_amount` always holds the latest calculation, so a difference
 * after the freeze is shown, never overwritten.
 */
export const taxObligation = pgTable(
  'tax_obligation',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    kind: text('kind').notNull(),
    periodYear: integer('period_year').notNull(),
    periodMonth: integer('period_month').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    calculatedAmount: numeric('calculated_amount', { precision: 14, scale: 2 }).notNull(),
    /** Credit from an earlier overpayment that lowered `amount` (decided Q-TX-02). */
    creditApplied: numeric('credit_applied', { precision: 14, scale: 2 }).notNull().default('0.00'),
    paidAmount: numeric('paid_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    /** Contributions: base, salary, segments with lines. Income tax: income, ytd, prev ytd, bracket. */
    breakdown: jsonb('breakdown').notNull(),
    /** Every config value used with its key and validity (tech spec 02 §2.9). */
    calculationSnapshot: jsonb('calculation_snapshot').notNull(),
    frozen: boolean('frozen').notNull().default(false),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('tax_obligation_period_uq').on(t.spId, t.kind, t.periodYear, t.periodMonth),
    index('tax_obligation_firm_due_idx').on(t.firmId, t.dueDate),
    check('tax_obligation_kind_chk', sql`kind IN ('CONTRIBUTIONS','INCOME_TAX')`),
    check('tax_obligation_month_chk', sql`period_month BETWEEN 1 AND 12`),
    check('tax_obligation_amounts_chk', sql`amount >= 0 AND calculated_amount >= 0 AND paid_amount >= 0 AND credit_applied >= 0`),
  ],
);

/** A payment of an obligation: a bank line (matching slice) or a manual "Označi kao plaćeno" (business 15.3). */
export const taxObligationPayment = pgTable(
  'tax_obligation_payment',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    obligationId: uuid('obligation_id').notNull().references(() => taxObligation.id, { onDelete: 'cascade' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    source: text('source').notNull(),
    statementLineId: uuid('statement_line_id'),
    /** The "Porezi i doprinosi" expense this payment made; removed with a manual payment. */
    expenseId: uuid('expense_id').references(() => expense.id, { onDelete: 'set null' }),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('tax_obligation_payment_obl_idx').on(t.obligationId),
    uniqueIndex('tax_obligation_payment_line_uq').on(t.obligationId, t.statementLineId).where(sql`statement_line_id IS NOT NULL`),
    check('tax_obligation_payment_source_chk', sql`source IN ('MANUAL','STATEMENT')`),
    check('tax_obligation_payment_amount_chk', sql`amount > 0`),
  ],
);

/** Every form download, with a hash of its content: the log of 10.4 and the base of "changed after download". */
export const generatedDocument = pgTable(
  'generated_document',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    obligationId: uuid('obligation_id').notNull().references(() => taxObligation.id, { onDelete: 'cascade' }),
    form: text('form').notNull(),
    format: text('format').notNull(),
    /** TIP_PRIJAVE: O original, I amended. */
    returnType: text('return_type').notNull().default('O'),
    contentHash: text('content_hash').notNull(),
    /** Hash of the obligation numbers the file was built from. */
    sourceHash: text('source_hash').notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('generated_document_obl_idx').on(t.obligationId, t.form, t.format, t.createdAt),
    check('generated_document_form_chk', sql`form IN ('1002','1007')`),
    check('generated_document_format_chk', sql`format IN ('PDF','XML')`),
    check('generated_document_type_chk', sql`return_type IN ('O','I')`),
  ],
);

/**
 * Akontacija schedule of a `STANDARD` SP (business 26.4, tech 14): the monthly income-tax advance the accountant sets,
 * dated like the fee schedule. The latest `valid_from_month` <= the month wins; a month before the first row has none.
 */
export const spTaxAdvance = pgTable(
  'sp_tax_advance',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    validFromMonth: text('valid_from_month').notNull(),
    /** Why the amount was chosen (e.g. "Porez za 2025 / 12"). */
    note: text('note'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('sp_tax_advance_sp_from_uq').on(t.spId, t.validFromMonth),
    check('sp_tax_advance_amount_chk', sql`amount >= 0`),
    check('sp_tax_advance_month_chk', sql`valid_from_month ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
  ],
);
