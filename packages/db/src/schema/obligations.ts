import { sql } from 'drizzle-orm';
import { char, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { sp } from './tenancy';

/**
 * Obligations, service fee and the monthly email run (business 06, 08). SP-owned tables: `firm_id` + `sp_id`, the
 * composite FK to `sp(id, firm_id)` and forced RLS (migration `obligations`). `period` is the month the obligation is
 * for (`YYYY-MM`); the charge is created on the 1st of the following month.
 */
export const obligation = pgTable(
  'obligation',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    period: text('period').notNull(),
    kind: text('kind').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    paidAmount: numeric('paid_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    status: text('status').notNull().default('OPEN'),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    paidOn: date('paid_on', { mode: 'string' }),
    /** MANUAL ("Označi kao plaćeno") or STATEMENT (detected on a bank line). */
    paidVia: text('paid_via'),
    statementLineId: uuid('statement_line_id'),
    waivedReason: text('waived_reason'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    // Idempotent generation (tech spec 05 §5.1): one obligation per SP, month and kind.
    uniqueIndex('obligation_sp_period_kind_uq').on(t.spId, t.period, t.kind),
    index('obligation_firm_period_idx').on(t.firmId, t.period),
    index('obligation_due_idx').on(t.firmId, t.status, t.dueDate),
    check('obligation_kind_chk', sql`kind IN ('INCOME_TAX','CONTRIBUTIONS','VAT','SERVICE_FEE')`),
    check('obligation_status_chk', sql`status IN ('OPEN','PAID','PAID_PARTLY','WAIVED')`),
    check('obligation_period_chk', sql`period ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
    check('obligation_amount_chk', sql`amount > 0 AND paid_amount >= 0`),
    check('obligation_paid_via_chk', sql`paid_via IS NULL OR paid_via IN ('MANUAL','STATEMENT')`),
  ],
);

/**
 * Every payment received on a charge (business 29, tech 16.2). Written for `SERVICE_FEE` only for now;
 * `obligation.paid_amount` stays the cache every reader uses and always equals the sum of these rows.
 */
export const obligationPayment = pgTable(
  'obligation_payment',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    obligationId: uuid('obligation_id').notNull().references(() => obligation.id, { onDelete: 'cascade' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    source: text('source').notNull(),
    statementLineId: uuid('statement_line_id'),
    note: text('note'),
    /** Groups the parts of one "Evidentiraj uplatu" split across several charges. */
    allocationId: uuid('allocation_id'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('obligation_payment_obligation_idx').on(t.obligationId),
    index('obligation_payment_sp_paid_idx').on(t.spId, t.paidOn),
    uniqueIndex('obligation_payment_line_uq').on(t.obligationId, t.statementLineId).where(sql`statement_line_id IS NOT NULL`),
    check('obligation_payment_source_chk', sql`source IN ('MANUAL','STATEMENT')`),
    check('obligation_payment_amount_chk', sql`amount > 0`),
  ],
);

/** Dated service-fee changes; history is kept (business 8.1). The latest `valid_from_month` <= the month wins. */
export const feeSchedule = pgTable(
  'fee_schedule',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('BAM'),
    validFromMonth: text('valid_from_month').notNull(),
    validToMonth: text('valid_to_month'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('fee_schedule_sp_from_uq').on(t.spId, t.validFromMonth),
    check('fee_schedule_amount_chk', sql`amount >= 0`),
    check('fee_schedule_period_chk', sql`valid_from_month ~ '^\\d{4}-(0[1-9]|1[0-2])$' AND (valid_to_month IS NULL OR valid_to_month >= valid_from_month)`),
  ],
);

/** One obligations email to one SP for one month (business 8.4). Doubles as the durable queue of the run. */
export const obligationEmail = pgTable(
  'obligation_email',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    period: text('period').notNull(),
    status: text('status').notNull().default('QUEUED'),
    recipients: jsonb('recipients').notNull().default(sql`'[]'::jsonb`),
    /** Everything the email asked the SP to pay: the month plus arrears. */
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    /** The month's own obligations at sending time; a later difference is "Promijenjeno nakon slanja". */
    monthAmount: numeric('month_amount', { precision: 14, scale: 2 }).notNull(),
    /** Hashes of what was sent (attachments land with the PDF package). */
    contentHash: text('content_hash'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    lastError: text('last_error'),
    providerMessageId: text('provider_message_id'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    /** A permanent bounce or a complaint reported by the email provider. */
    bouncedAt: timestamp('bounced_at', { withTimezone: true }),
    /** A corrected email after the obligations changed ("Ispravka obaveza"). */
    correction: integer('correction').notNull().default(0),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('obligation_email_sp_period_idx').on(t.spId, t.period, t.createdAt),
    index('obligation_email_provider_message_idx').on(t.providerMessageId),
    index('obligation_email_firm_period_idx').on(t.firmId, t.period, t.status),
    // A double click never queues the same SP and month twice.
    uniqueIndex('obligation_email_queued_uq').on(t.spId, t.period).where(sql`status = 'QUEUED'`),
    check('obligation_email_status_chk', sql`status IN ('QUEUED','SENT','FAILED')`),
    check('obligation_email_period_chk', sql`period ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
  ],
);

/**
 * The month's returns marked filed by the firm (business 6.2.1): Obrazac 1007 (`INCOME_TAX`) and Obrazac 1002
 * (`CONTRIBUTIONS`). A row means filed; unmarking deletes it. SP-owned, RLS as `obligation`.
 */
export const monthFiling = pgTable(
  'month_filing',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    period: text('period').notNull(),
    kind: text('kind').notNull(),
    filedOn: date('filed_on', { mode: 'string' }).notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('month_filing_sp_period_kind_uq').on(t.spId, t.period, t.kind),
    index('month_filing_firm_period_idx').on(t.firmId, t.period),
    check('month_filing_kind_chk', sql`kind IN ('INCOME_TAX','CONTRIBUTIONS','VAT')`),
    check('month_filing_period_chk', sql`period ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
  ],
);
