import { sql } from 'drizzle-orm';
import { boolean, char, check, date, foreignKey, index, integer, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { customer } from './customer';
import { invoice, invoicePayment } from './invoice';
import { statementLine } from './statements';
import { sp } from './tenancy';

/**
 * Income book and expenses (business 13, 14). SP-owned tables carry `firm_id` + `sp_id` with the composite FK to
 * `sp(id, firm_id)` and forced RLS (migration `ledger`). `expense_category` is firm-level: `sp_id` is null for a
 * category shared by every SP of the firm, set for a per-SP extra.
 */

/** One row per collected amount, numbered per SP and year (business 13.2). A storno keeps its number. */
export const incomeEntry = pgTable(
  'income_entry',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    year: integer('year').notNull(),
    entryNumber: integer('entry_number').notNull(),
    postedAt: date('posted_at', { mode: 'string' }).notNull(),
    description: text('description').notNull(),
    products: numeric('products', { precision: 14, scale: 2 }).notNull().default('0.00'),
    goods: numeric('goods', { precision: 14, scale: 2 }).notNull().default('0.00'),
    services: numeric('services', { precision: 14, scale: 2 }).notNull().default('0.00'),
    other: numeric('other', { precision: 14, scale: 2 }).notNull().default('0.00'),
    financial: numeric('financial', { precision: 14, scale: 2 }).notNull().default('0.00'),
    /** Always 0 for a small SP; kept for the over-100k book. */
    pdv: numeric('pdv', { precision: 14, scale: 2 }).notNull().default('0.00'),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    source: text('source').notNull(),
    /** ACTIVE counts everywhere; STORNO is shown struck through and counts nowhere. */
    status: text('status').notNull().default('ACTIVE'),
    stornoAt: timestamp('storno_at', { withTimezone: true }),
    stornoReason: text('storno_reason'),
    /** Null once the statement is deleted: a storno entry keeps its number and amount, not the gone line (business 13.4). */
    statementLineId: uuid('statement_line_id').references(() => statementLine.id, { onDelete: 'set null' }),
    invoicePaymentId: uuid('invoice_payment_id').references(() => invoicePayment.id, { onDelete: 'set null' }),
    invoiceId: uuid('invoice_id').references(() => invoice.id),
    customerId: uuid('customer_id').references(() => customer.id),
    /** REFUND entries: the credit note the money left for (business 17.2.5a). */
    creditNoteId: uuid('credit_note_id').references(() => invoice.id),
    /** Set when the user acknowledged an automatic entry ("U redu"); null for a hand entry or one still unseen. */
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    /** Which book the row belongs to (business 22.2). Only the income book (KPR) exists in the MVP. */
    bookType: text('book_type').notNull().default('KPR'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    // Numbers are never reused, storno rows included (business 13.2, AC-13.3).
    uniqueIndex('income_entry_number_uq').on(t.spId, t.year, t.entryNumber),
    // One payment = one entry: a live entry per invoice payment and per statement line.
    uniqueIndex('income_entry_payment_uq').on(t.invoicePaymentId).where(sql`status = 'ACTIVE' AND invoice_payment_id IS NOT NULL`),
    index('income_entry_sp_date_idx').on(t.spId, t.postedAt, t.id),
    index('income_entry_invoice_idx').on(t.invoiceId),
    index('income_entry_line_idx').on(t.statementLineId),
    check('income_entry_source_chk', sql`source IN ('STATEMENT','MANUAL','INVOICE_MANUAL','CASH_REPORT','REFUND')`),
    check('income_entry_book_type_chk', sql`book_type IN ('KPR','KIF','KUF')`),
    check('income_entry_status_chk', sql`status IN ('ACTIVE','STORNO')`),
    check('income_entry_total_chk', sql`total = products + goods + services + other + financial + pdv`),
    // A refund is the only negative entry (business 17.2.5a, Q-MA-04).
    check('income_entry_amounts_chk', sql`source = 'REFUND' OR (products >= 0 AND goods >= 0 AND services >= 0 AND other >= 0 AND financial >= 0 AND pdv >= 0)`),
    check('income_entry_year_chk', sql`year = extract(year FROM posted_at)::int`),
  ],
);

/** Business categories of a firm (business 14.2). System categories are fixed codes in the contracts, not rows. */
export const expenseCategory = pgTable(
  'expense_category',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    /** Null = shared by all SPs of the firm. */
    spId: uuid('sp_id'),
    nameBa: text('name_ba').notNull(),
    nameEn: text('name_en').notNull(),
    /** The meaning of the category for the AI categoriser. */
    description: text('description').notNull().default(''),
    color: text('color').notNull().default('slate'),
    parentId: uuid('parent_id'),
    sortOrder: integer('sort_order').notNull().default(0),
    archived: boolean('archived').notNull().default(false),
    /** Merged into another category: kept so history resolves, never offered. */
    mergedInto: uuid('merged_into'),
    /** Seed key (`OTHER` sorts last in pickers). */
    seedKey: text('seed_key'),
    /** Default column of the expense book for expenses of this category (business 26.6); null = "Ostalo" (9). */
    bookColumn: text('book_column'),
    /** Default recognised share of the category's expenses, 0..1 (business 26.6); null = 100 %. */
    deductibleShare: numeric('deductible_share', { precision: 5, scale: 4 }),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    foreignKey({ columns: [t.parentId], foreignColumns: [t.id] }),
    index('expense_category_firm_idx').on(t.firmId, t.sortOrder),
    uniqueIndex('expense_category_seed_uq').on(t.firmId, t.seedKey).where(sql`seed_key IS NOT NULL`),
    check('expense_category_share_chk', sql`deductible_share IS NULL OR (deductible_share >= 0 AND deductible_share <= 1)`),
    check('expense_category_book_column_chk', sql`book_column IS NULL OR book_column IN ('GOODS','MATERIAL','PERSONAL','PRODUCTION_SERVICES','OTHER','FINANCIAL','DEPRECIATION','INVENTORY_SHORTAGE')`),
  ],
);

export const expense = pgTable(
  'expense',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    /** The payment date. */
    date: date('date', { mode: 'string' }).notNull(),
    title: text('title').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    /** At the date's rate; null only while the rate is missing (business 14.3, R-14.3). */
    amountBam: numeric('amount_bam', { precision: 14, scale: 2 }),
    /** A business category, or a system one in `system_category`; both null = uncategorised. */
    categoryId: uuid('category_id').references(() => expenseCategory.id),
    systemCategory: text('system_category'),
    supplier: text('supplier'),
    class: text('class').notNull().default('EXPENSE'),
    source: text('source').notNull(),
    statementLineId: uuid('statement_line_id').references(() => statementLine.id),
    /** Id of a supplier document (slice 09); no FK until that table exists. */
    supplierDocumentId: uuid('supplier_document_id'),
    /** Typed system links, never text markers in notes (business 14.1). */
    obligationIds: uuid('obligation_ids').array().notNull().default(sql`'{}'::uuid[]`),
    notes: text('notes'),
    /** Share of the expense that is tax deductible, 0..1; null for a small SP (business 22.2). */
    deductibleShare: numeric('deductible_share', { precision: 5, scale: 4 }),
    /** Expense book column (business 26.6); null = the category's default. */
    bookColumn: text('book_column'),
    /** Deductible input PDV inside `amount_bam` (PDV payers only). */
    vatAmount: numeric('vat_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    /** Expense book number, per SP and year, given on insert by the `book_counter` trigger and never reused. */
    bookYear: integer('book_year'),
    bookNumber: integer('book_number'),
    /** The supplier invoice this expense pays (business 26.7 part 2). */
    supplierInvoiceId: uuid('supplier_invoice_id'),
    /**
     * `STORNO`: a manual expense of a `STANDARD` SP that was deleted (business 26.6). It keeps its book number, prints
     * struck through in the expense book and counts nowhere.
     */
    status: text('status').notNull().default('ACTIVE'),
    stornoAt: timestamp('storno_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    check('expense_deductible_share_chk', sql`deductible_share IS NULL OR (deductible_share >= 0 AND deductible_share <= 1)`),
    index('expense_sp_date_idx').on(t.spId, t.date, t.id),
    index('expense_category_idx').on(t.categoryId),
    uniqueIndex('expense_line_uq').on(t.statementLineId).where(sql`statement_line_id IS NOT NULL`),
    check('expense_source_chk', sql`source IN ('STATEMENT','MANUAL','DOCUMENT')`),
    check(
      'expense_class_chk',
      sql`class IN ('EXPENSE','BANK_FEE','CONTRIBUTION_PAYMENT','INCOME_TAX_PAYMENT','OTHER_PUBLIC_REVENUE','SERVICE_FEE_PAYMENT')`,
    ),
    check('expense_system_category_chk', sql`system_category IS NULL OR system_category IN ('SYS_TAXES','SYS_FEES_PUBLIC','SYS_BANK','SYS_ACCOUNTING')`),
    check('expense_book_column_chk', sql`book_column IS NULL OR book_column IN ('GOODS','MATERIAL','PERSONAL','PRODUCTION_SERVICES','OTHER','FINANCIAL','DEPRECIATION','INVENTORY_SHORTAGE')`),
    index('expense_supplier_invoice_idx').on(t.supplierInvoiceId),
    check('expense_one_category_chk', sql`NOT (category_id IS NOT NULL AND system_category IS NOT NULL)`),
    check('expense_amount_chk', sql`amount > 0`),
    check('expense_status_chk', sql`status IN ('ACTIVE','STORNO')`),
  ],
);
