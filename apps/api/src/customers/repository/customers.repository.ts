import { Injectable } from '@nestjs/common';
import { and, eq, ne, or, sql, type SQL, queryList, schema, type FieldDef, type ListSpec, type Tx } from '@sp/db';
import { missingCustomerFields, type CustomerRow, type CustomerType, type FilterAst, type ListInput, type ListOutput } from '@sp/contracts';

const c = schema.customer;

/** Same expression as the `customer_search_idx` trigram index (migration 0001), so searches use it. */
const searchExpr = sql`f_unaccent(lower(${c.name} || ' ' || coalesce(${c.taxId}, '') || ' ' || coalesce(${c.email}, '') || ' ' || coalesce(${c.city}, '')))`;

const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });

/** Derived from the customer's invoices (drafts, proformas and credit notes do not count as invoices issued to them). */
const ISSUED = sql`x.customer_id = customer.id AND x.type = 'INVOICE' AND x.status <> 'DRAFT'`;
const INVOICES_COUNT = sql`(SELECT count(*)::integer FROM invoice x WHERE ${ISSUED})`;
/** What the customer still owes, in BAM (an invoice in another currency counts at its issue-date rate when one is known). */
const OPEN_AMOUNT = sql`(SELECT coalesce(sum(greatest(x.total - x.credited_amount - x.paid_amount, 0) * coalesce(x.total_bam / nullif(x.total, 0), 1)), 0)::numeric(14,2) FROM invoice x WHERE x.customer_id = customer.id AND x.type = 'INVOICE' AND x.status IN ('ISSUED','SENT','PARTIALLY_PAID'))`;
const LAST_INVOICE_AT = sql`(SELECT max(x.issue_date) FROM invoice x WHERE ${ISSUED})`;

/** List allowlist (tech spec 02 §2.6). `invoices_count`, `open_amount` and `last_invoice_at` are aggregates over the invoices. */
export const CUSTOMER_LIST: ListSpec = {
  idExpr: sql`${c.id}`,
  searchExpr,
  defaultSort: [{ field: 'name', direction: 'asc' }],
  fields: {
    name: f({ type: 'text', pgType: 'text', expr: sql`${c.name}`, sortExpr: sql`lower(${c.name}) COLLATE sp_text`, sortable: true }),
    type: f({ type: 'enum', pgType: 'text', expr: sql`${c.type}`, sortExpr: sql`${c.type}`, sortable: true }),
    tax_id: f({ type: 'text', pgType: 'text', expr: sql`${c.taxId}` }),
    city: f({ type: 'text', pgType: 'text', expr: sql`${c.city}`, sortExpr: sql`coalesce(lower(${c.city}), '') COLLATE sp_text`, sortable: true }),
    country: f({ type: 'text', pgType: 'text', expr: sql`${c.country}`, sortExpr: sql`${c.country}`, sortable: true }),
    email: f({ type: 'text', pgType: 'text', expr: sql`${c.email}` }),
    archived: f({ type: 'boolean', pgType: 'boolean', expr: sql`(${c.archivedAt} IS NOT NULL)` }),
    invoices_count: f({ type: 'number', pgType: 'integer', expr: INVOICES_COUNT, sortable: true }),
    open_amount: f({ type: 'money', pgType: 'numeric', expr: OPEN_AMOUNT, currency: sql`'BAM'`, sortable: true }),
    last_invoice_at: f({ type: 'date', pgType: 'date', expr: LAST_INVOICE_AT, sortExpr: sql`coalesce(${LAST_INVOICE_AT}, '0001-01-01'::date)`, sortable: true }),
  },
};

const BASE_COLUMNS = sql.raw(
  [
    'customer.id', 'customer.name', 'customer.type', 'customer.country', 'customer.tax_id', 'customer.pdv_number', 'customer.email',
    'customer.phone', 'customer.address', 'customer.city', 'customer.postal_code', 'customer.default_currency',
    'customer.document_language', 'customer.number_format', 'customer.payment_terms_days', 'customer.default_income_column',
    'customer.notes', 'customer.archived_at IS NOT NULL AS archived', 'customer.version',
  ].join(', '),
);
const COLUMNS = sql`${BASE_COLUMNS}, ${INVOICES_COUNT} AS invoices_count, ${OPEN_AMOUNT} AS open_amount, (${LAST_INVOICE_AT})::text AS last_invoice_at`;

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export function toRow(r: Raw): CustomerRow {
  const base = {
    country: String(r['country']).trim(),
    type: r['type'] as CustomerType,
    tax_id: str(r['tax_id']),
    address: str(r['address']),
    city: str(r['city']),
  };
  return {
    id: String(r['id']),
    name: String(r['name']),
    ...base,
    pdv_number: str(r['pdv_number']),
    email: str(r['email']),
    phone: str(r['phone']),
    postal_code: str(r['postal_code']),
    default_currency: r['default_currency'] ? (String(r['default_currency']).trim() as CustomerRow['default_currency']) : null,
    document_language: r['document_language'] as CustomerRow['document_language'],
    number_format: r['number_format'] as CustomerRow['number_format'],
    payment_terms_days: r['payment_terms_days'] === null ? null : Number(r['payment_terms_days']),
    default_income_column: (r['default_income_column'] ?? null) as CustomerRow['default_income_column'],
    notes: str(r['notes']),
    archived: Boolean(r['archived']),
    missing: missingCustomerFields(base),
    invoices_count: Number(r['invoices_count']),
    open_amount: String(r['open_amount']),
    last_invoice_at: str(r['last_invoice_at']),
    version: Number(r['version']),
  };
}

const mentions = (ast: FilterAst | undefined, field: string): boolean =>
  !!ast && JSON.stringify(ast).includes(`"${field}":`);

export type CustomerWrite = Omit<typeof c.$inferInsert, 'id' | 'firmId' | 'spId' | 'version' | 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy' | 'archivedAt'>;

/** The only place that touches the customer table (tech spec 02 §2.1). Tenant isolation is RLS; the SP is explicit. */
@Injectable()
export class CustomersRepository {
  list(tx: Tx, spId: string, input: ListInput): Promise<ListOutput<CustomerRow>> {
    // Archived customers have their own tab: hidden unless the filter asks about `archived`.
    const where: SQL[] = [sql`${c.spId} = ${spId}`];
    if (!mentions(input.filter, 'archived')) where.push(sql`${c.archivedAt} IS NULL`);
    return queryList(tx, CUSTOMER_LIST, input, {
      select: COLUMNS,
      from: sql`FROM customer`,
      where: sql.join(where, sql` AND `),
      mapRow: toRow,
    });
  }

  async find(tx: Tx, spId: string, id: string): Promise<CustomerRow | undefined> {
    const r = await tx.execute(sql`SELECT ${COLUMNS} FROM customer WHERE customer.id = ${id} AND customer.sp_id = ${spId}`);
    return r.rows[0] ? toRow(r.rows[0] as Raw) : undefined;
  }

  /** R-16.2: same tax id, or same normalized name in the same country. */
  async findDuplicate(
    tx: Tx, spId: string, key: { taxId: string | null; nameKey: string; country: string }, excludeId?: string,
  ): Promise<{ id: string; name: string } | undefined> {
    const same = [and(eq(c.nameKey, key.nameKey), eq(c.country, key.country))];
    if (key.taxId) same.push(eq(c.taxId, key.taxId));
    const [row] = await tx
      .select({ id: c.id, name: c.name })
      .from(c)
      .where(and(eq(c.spId, spId), excludeId ? ne(c.id, excludeId) : undefined, or(...same)))
      .limit(1);
    return row;
  }

  async insert(tx: Tx, scope: { firmId: string; spId: string; actorId: string | null }, values: CustomerWrite): Promise<string> {
    const [row] = await tx
      .insert(c)
      .values({ ...values, firmId: scope.firmId, spId: scope.spId, createdBy: scope.actorId, updatedBy: scope.actorId })
      .returning({ id: c.id });
    return row!.id;
  }

  /** Optimistic concurrency (tech spec 02 §2.5): false when the version no longer matches. */
  async update(tx: Tx, spId: string, id: string, expectedVersion: number, actorId: string | null, values: Partial<CustomerWrite> & { archivedAt?: Date | null }): Promise<boolean> {
    const rows = await tx
      .update(c)
      .set({ ...values, version: sql`${c.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(and(eq(c.id, id), eq(c.spId, spId), eq(c.version, expectedVersion)))
      .returning({ id: c.id });
    return rows.length === 1;
  }

  async remove(tx: Tx, spId: string, id: string): Promise<void> {
    await tx.delete(c).where(and(eq(c.id, id), eq(c.spId, spId)));
  }

  /** R-16.1. Zero until the invoices slice adds the table; then this counts the customer's invoices. */
  async invoiceCount(_tx: Tx, _id: string): Promise<number> {
    return 0;
  }
}
