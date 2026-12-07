import { sql } from 'drizzle-orm';
import { char, check, foreignKey, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { sp } from './tenancy';

/** SP-owned (tech spec 03 §3.1): `firm_id`, `sp_id`, composite FK to `sp(id, firm_id)`, RLS. Business slice 16. */
export const customer = pgTable(
  'customer',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    name: text('name').notNull(),
    /** Lower-case, accents folded, whitespace collapsed: the duplicate check on name + country (R-16.2). */
    nameKey: text('name_key').notNull(),
    country: char('country', { length: 2 }).notNull(),
    type: text('type').notNull(),
    taxId: text('tax_id'),
    pdvNumber: text('pdv_number'),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    city: text('city'),
    postalCode: text('postal_code'),
    defaultCurrency: char('default_currency', { length: 3 }),
    documentLanguage: text('document_language').notNull(),
    numberFormat: text('number_format').notNull(),
    paymentTermsDays: integer('payment_terms_days'),
    defaultIncomeColumn: text('default_income_column'),
    notes: text('notes'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('customer_sp_name_idx').on(t.firmId, t.spId, t.name, t.id),
    index('customer_sp_tax_idx').on(t.spId, t.taxId),
    index('customer_sp_name_key_idx').on(t.spId, t.country, t.nameKey),
    check('customer_type_chk', sql`type IN ('DOMESTIC_COMPANY','DOMESTIC_PERSON','FOREIGN')`),
    check('customer_language_chk', sql`document_language IN ('ba','en')`),
    check('customer_number_format_chk', sql`number_format IN ('BA','EN')`),
    check('customer_income_column_chk', sql`default_income_column IS NULL OR default_income_column IN ('services','goods','products','other')`),
    check('customer_terms_chk', sql`payment_terms_days IS NULL OR payment_terms_days BETWEEN 0 AND 365`),
  ],
);
