import { sql } from 'drizzle-orm';
import { char, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { customer } from './customer';
import { sp } from './tenancy';

/** SP-owned (tech spec 03 §3.1): `firm_id`, `sp_id`, composite FK to `sp(id, firm_id)`, RLS. Business slice 17. */
export const invoice = pgTable(
  'invoice',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    type: text('type').notNull().default('INVOICE'),
    /** Null while DRAFT: a number is assigned on issuing (business 17.1.2). */
    number: text('number'),
    /** Counter and year of `number` under the seed pattern; null for free-text legacy numbers. Drives "next number". */
    numberYear: integer('number_year'),
    numberSeq: integer('number_seq'),
    customerId: uuid('customer_id').notNull().references(() => customer.id),
    issueDate: date('issue_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    /** Display only, at the issue-date rate; null when no rate is known. */
    totalBam: numeric('total_bam', { precision: 14, scale: 2 }),
    /** PDV (business 26.5.2): `total` is gross = `total_net` + `total_vat`. For an SP not in PDV, net = total, vat = 0. */
    totalNet: numeric('total_net', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalVat: numeric('total_vat', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalVatBam: numeric('total_vat_bam', { precision: 14, scale: 2 }),
    incomeColumn: text('income_column').notNull().default('services'),
    language: text('language').notNull().default('ba'),
    notes: text('notes'),
    status: text('status').notNull().default('DRAFT'),
    /** Why it was cancelled or declined. */
    statusReason: text('status_reason'),
    paidAt: date('paid_at', { mode: 'string' }),
    paidAmount: numeric('paid_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    source: text('source').notNull().default('CREATED'),
    fiscalReceiptNumber: text('fiscal_receipt_number'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** Difference closed by a statement decision (bank fee, FX; business 12.2.5). Never part of income. */
    writtenOffAmount: numeric('written_off_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    /** Per-invoice override of the SP template and accent colour (business 17.2.4); null follows the SP setting. */
    template: text('template'),
    accentColor: text('accent_color'),
    /** The SP bank account printed on the document, stored (business 17.1.1). */
    paymentAccountId: uuid('payment_account_id'),
    /** A converted proforma points at its invoice and back (business 17.2.1, AC-17.2.5). */
    convertedInvoiceId: uuid('converted_invoice_id'),
    proformaId: uuid('proforma_id'),
    /** CREDIT_NOTE: the invoice it corrects (business 17.2.5a). On an invoice, `credited_amount` is the sum of its credit notes. */
    creditOfInvoiceId: uuid('credit_of_invoice_id'),
    creditedAmount: numeric('credited_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('invoice_sp_number_uq').on(t.spId, t.type, t.numberYear, t.number).where(sql`number IS NOT NULL`),
    index('invoice_sp_issue_idx').on(t.firmId, t.spId, t.issueDate, t.id),
    index('invoice_sp_status_idx').on(t.spId, t.status),
    index('invoice_customer_idx').on(t.customerId),
    check('invoice_type_chk', sql`type IN ('INVOICE','PROFORMA','CREDIT_NOTE')`),
    check('invoice_status_chk', sql`status IN ('DRAFT','ISSUED','SENT','PARTIALLY_PAID','PAID','DECLINED','CANCELLED','CONVERTED','EXPIRED')`),
    check('invoice_source_chk', sql`source IN ('CREATED','UPLOADED')`),
    check('invoice_language_chk', sql`language IN ('ba','en')`),
    check('invoice_income_column_chk', sql`income_column IN ('services','goods','products','other')`),
    check('invoice_dates_chk', sql`due_date >= issue_date`),
    check('invoice_number_chk', sql`status = 'DRAFT' OR number IS NOT NULL`),
    check('invoice_paid_chk', sql`paid_amount >= 0`),
    check('invoice_template_chk', sql`template IS NULL OR template IN ('classic','modern')`),
    check('invoice_credit_chk', sql`credited_amount >= 0 AND (type = 'CREDIT_NOTE') = (credit_of_invoice_id IS NOT NULL)`),
    index('invoice_credit_of_idx').on(t.creditOfInvoiceId),
  ],
);

export const invoiceLine = pgTable(
  'invoice_line',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    invoiceId: uuid('invoice_id').notNull().references(() => invoice.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    description: text('description').notNull(),
    quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull().default('1'),
    unit: text('unit'),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /** PDV rate in percent; null for a small SP (business 22.2, kept for the over-100k book). */
    vatRate: numeric('vat_rate', { precision: 5, scale: 2 }),
    /** Code from `bih.pdv.exempt_reasons` on a 0 % line of an SP in PDV (business 26.5.2); null otherwise. */
    vatExemptReason: text('vat_exempt_reason'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('invoice_line_invoice_idx').on(t.invoiceId, t.position),
    check('invoice_line_qty_chk', sql`quantity > 0`),
  ],
);

/** A payment on an invoice. Manual today; statement matching (slice 12) adds `source = 'STATEMENT'`. */
export const invoicePayment = pgTable(
  'invoice_payment',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    invoiceId: uuid('invoice_id').notNull().references(() => invoice.id, { onDelete: 'cascade' }),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    source: text('source').notNull().default('MANUAL'),
    /** The statement line that created this payment (source STATEMENT); the unique key that keeps booking idempotent. */
    lineId: uuid('line_id'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('invoice_payment_line_uq').on(t.lineId, t.invoiceId).where(sql`line_id IS NOT NULL`),
    index('invoice_payment_invoice_idx').on(t.invoiceId, t.paidOn),
    check('invoice_payment_source_chk', sql`source IN ('MANUAL','STATEMENT')`),
    check('invoice_payment_amount_chk', sql`amount > 0`),
  ],
);

/**
 * Every email the app sent for an invoice (business 17.2.5): who, when, outcome, the provider's id. A bounce arrives
 * later and updates the row; the drawer timeline reads this table.
 */
export const invoiceEmail = pgTable(
  'invoice_email',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    invoiceId: uuid('invoice_id').notNull().references(() => invoice.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    toAddresses: jsonb('to_addresses').notNull(),
    ccAddresses: jsonb('cc_addresses').notNull().default(sql`'[]'::jsonb`),
    subject: text('subject').notNull(),
    status: text('status').notNull(),
    providerId: text('provider_id'),
    error: text('error'),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('invoice_email_provider_idx').on(t.providerId),
    index('invoice_email_invoice_idx').on(t.invoiceId, t.sentAt),
    index('invoice_email_sp_month_idx').on(t.firmId, t.sentAt),
    check('invoice_email_kind_chk', sql`kind IN ('INVOICE','REMINDER')`),
    check('invoice_email_status_chk', sql`status IN ('SENT','FAILED','BOUNCED')`),
  ],
);
