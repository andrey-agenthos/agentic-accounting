import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, integer, numeric, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { sp } from './tenancy';

/**
 * Bigger-SP books and PDV (business 26). SP-owned tables: `firm_id` + `sp_id`, the composite FK to `sp(id, firm_id)`
 * and forced RLS (migration `pdv`).
 */

/** A received supplier invoice (business 26.5.3, 26.7): input PDV, and later the payables part of Knjiga potraživanja i obaveza. */
export const supplierInvoice = pgTable(
  'supplier_invoice',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    supplierName: text('supplier_name').notNull(),
    supplierTaxId: text('supplier_tax_id'),
    number: text('number').notNull(),
    invoiceDate: date('invoice_date', { mode: 'string' }).notNull(),
    /** Input PDV belongs to the month of this date (26.5.5). */
    receivedDate: date('received_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }),
    netAmount: numeric('net_amount', { precision: 14, scale: 2 }).notNull(),
    vatAmount: numeric('vat_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    /** False when the accountant excludes the PDV from deduction (e.g. a passenger car). */
    vatDeductible: boolean('vat_deductible').notNull().default(true),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    note: text('note'),
    /** The confirmed SUPPLIER_BILL document it was made from (business 09.3, 26.7); one invoice per document. */
    documentId: uuid('document_id'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('supplier_invoice_sp_received_idx').on(t.spId, t.receivedDate),
    uniqueIndex('supplier_invoice_document_uq').on(t.documentId),
    check('supplier_invoice_amounts_chk', sql`net_amount >= 0 AND vat_amount >= 0 AND total = net_amount + vat_amount`),
  ],
);

/** The accountant's signed PDV correction for a month, with its reason (26.5.5 step 3). One per SP and month. */
export const vatAdjustment = pgTable(
  'vat_adjustment',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    period: text('period').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    uniqueIndex('vat_adjustment_sp_period_uq').on(t.spId, t.period),
    check('vat_adjustment_period_chk', sql`period ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
  ],
);

/** Last number given per SP, book and year (business 26.6, 26.8): numbers are never reused, even after a delete. */
export const bookCounter = pgTable(
  'book_counter',
  {
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    book: text('book').notNull(),
    year: integer('year').notNull(),
    lastNumber: integer('last_number').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.spId, t.book, t.year] }),
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    check('book_counter_book_chk', sql`book IN ('KR','KSS')`),
  ],
);

/** A fixed asset of a bigger SP (business 26.8). */
export const fixedAsset = pgTable(
  'fixed_asset',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    name: text('name').notNull(),
    inventoryNumber: text('inventory_number'),
    acquiredOn: date('acquired_on', { mode: 'string' }).notNull(),
    documentNumber: text('document_number'),
    documentDate: date('document_date', { mode: 'string' }),
    /** Acquisition value in BAM. */
    value: numeric('value', { precision: 14, scale: 2 }).notNull(),
    /** Depreciation already written off before the SP came to the app (an asset brought in at onboarding). */
    openingDepreciation: numeric('opening_depreciation', { precision: 14, scale: 2 }).notNull().default('0.00'),
    usefulLifeYears: integer('useful_life_years').notNull(),
    /** Percent a year, "20.00"; default 100 / life. */
    rate: numeric('rate', { precision: 6, scale: 2 }).notNull(),
    status: text('status').notNull().default('ACTIVE'),
    disposedOn: date('disposed_on', { mode: 'string' }),
    saleValue: numeric('sale_value', { precision: 14, scale: 2 }),
    expenseId: uuid('expense_id'),
    supplierInvoiceId: uuid('supplier_invoice_id'),
    note: text('note'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('fixed_asset_sp_idx').on(t.spId, t.acquiredOn),
    check('fixed_asset_status_chk', sql`status IN ('ACTIVE','DISPOSED')`),
    check('fixed_asset_values_chk', sql`value > 0 AND opening_depreciation >= 0 AND opening_depreciation <= value AND useful_life_years > 0 AND rate > 0 AND rate <= 100`),
    check('fixed_asset_disposal_chk', sql`(status = 'DISPOSED') = (disposed_on IS NOT NULL)`),
  ],
);

/**
 * A row of Knjiga stalnih sredstava (business 26.8): its columns as they were on its date. A `DEPRECIATION` row is
 * also a row of the expense book (column 11) under `kr_number`.
 */
export const fixedAssetEntry = pgTable(
  'fixed_asset_entry',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    assetId: uuid('asset_id').notNull().references(() => fixedAsset.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    year: integer('year').notNull(),
    bookNumber: integer('book_number').notNull(),
    entryDate: date('entry_date', { mode: 'string' }).notNull(),
    /** Column 7: acquisition value (opening, acquisition). */
    acquisitionValue: numeric('acquisition_value', { precision: 14, scale: 2 }).notNull().default('0.00'),
    /** Column 8 (rate) and 9 (depreciation of this row). */
    rate: numeric('rate', { precision: 6, scale: 2 }),
    depreciation: numeric('depreciation', { precision: 14, scale: 2 }).notNull().default('0.00'),
    /** Column 10: accumulated depreciation after this row; 11: written-down value after this row. */
    accumulated: numeric('accumulated', { precision: 14, scale: 2 }).notNull(),
    writtenDown: numeric('written_down', { precision: 14, scale: 2 }).notNull(),
    /** Columns 12 and 13 (disposal): sale value and gain (+) or loss (−). */
    saleValue: numeric('sale_value', { precision: 14, scale: 2 }),
    gain: numeric('gain', { precision: 14, scale: 2 }),
    /** Column 14: the expense book number of a depreciation row. */
    krNumber: integer('kr_number'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('fixed_asset_entry_sp_year_idx').on(t.spId, t.year, t.bookNumber),
    index('fixed_asset_entry_asset_idx').on(t.assetId),
    check('fixed_asset_entry_kind_chk', sql`kind IN ('OPENING','ACQUISITION','DEPRECIATION','DISPOSAL')`),
  ],
);

/**
 * The onboarding opening state of Knjiga potraživanja i obaveza (business 26.7): receivables and payables that were
 * open when the SP's books started in the app (documents the app never saw). Each is a document row on its own date,
 * so an earlier year's item lands in "Doneseno stanje"; `settled_on` adds the row that closes it.
 */
export const kpoOpeningItem = pgTable(
  'kpo_opening_item',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    part: text('part').notNull(),
    party: text('party').notNull(),
    documentNumber: text('document_number').notNull(),
    documentDate: date('document_date', { mode: 'string' }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    settledOn: date('settled_on', { mode: 'string' }),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('kpo_opening_item_sp_idx').on(t.spId, t.part),
    check('kpo_opening_item_part_chk', sql`part IN ('RECEIVABLE','PAYABLE')`),
    check('kpo_opening_item_amount_chk', sql`amount > 0`),
    check('kpo_opening_item_settled_chk', sql`settled_on IS NULL OR settled_on >= document_date`),
  ],
);
