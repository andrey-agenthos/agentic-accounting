import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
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
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('supplier_invoice_sp_received_idx').on(t.spId, t.receivedDate),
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
