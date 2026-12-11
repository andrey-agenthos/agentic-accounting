import { Injectable } from '@nestjs/common';
import { and, eq, sql, queryList, schema, type FieldDef, type ListSpec, type Tx } from '@sp/db';
import { subMoney } from '@sp/domain';
import type { IncomeBookColumn, IncomeEntryDetail, IncomeEntryRow, IncomeSource, IncomeStatus, IncomeSummary, ListInput, ListOutput } from '@sp/contracts';

const e = schema.incomeEntry;

const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });
/** A storno entry counts for nothing: filters, sorting and footer sums see 0 for it (business 13.2). */
const money = (col: string, sortable = true): FieldDef =>
  f({ type: 'money', pgType: 'numeric', expr: sql.raw(`(CASE WHEN income_entry.status = 'ACTIVE' THEN income_entry.${col} ELSE 0::numeric END)`), currency: sql`'BAM'::text`, sortable });

export const INCOME_LIST: ListSpec = {
  idExpr: sql`income_entry.id`,
  searchExpr: sql`f_unaccent(lower(income_entry.description || ' ' || coalesce(invoice.number, '') || ' ' || coalesce(customer.name, '')))`,
  defaultSort: [{ field: 'posted_at', direction: 'asc' }, { field: 'entry_number', direction: 'asc' }],
  fields: {
    year: f({ type: 'number', pgType: 'integer', expr: sql`income_entry.year` }),
    entry_number: f({ type: 'number', pgType: 'integer', expr: sql`income_entry.entry_number`, sortable: true }),
    posted_at: f({ type: 'date', pgType: 'date', expr: sql`income_entry.posted_at`, sortable: true }),
    description: f({ type: 'text', pgType: 'text', expr: sql`income_entry.description`, sortExpr: sql`lower(income_entry.description) COLLATE sp_text`, sortable: true }),
    products: money('products'),
    goods: money('goods'),
    services: money('services'),
    other: money('other'),
    financial: money('financial'),
    pdv: money('pdv'),
    total: money('total'),
    total_net: f({ type: 'money', pgType: 'numeric', expr: sql.raw(`(CASE WHEN income_entry.status = 'ACTIVE' THEN income_entry.total - income_entry.pdv ELSE 0::numeric END)`), currency: sql`'BAM'::text`, sortable: true }),
    source: f({ type: 'enum', pgType: 'text', expr: sql`income_entry.source` }),
    status: f({ type: 'enum', pgType: 'text', expr: sql`income_entry.status` }),
    customer_id: f({ type: 'enum', pgType: 'text', expr: sql`income_entry.customer_id::text` }),
  },
};

const FROM = sql`FROM income_entry LEFT JOIN customer ON customer.id = income_entry.customer_id LEFT JOIN invoice ON invoice.id = income_entry.invoice_id`;
const COLUMNS = sql`
  income_entry.id, income_entry.year, income_entry.entry_number, income_entry.posted_at::text AS posted_at, income_entry.description,
  income_entry.products, income_entry.goods, income_entry.services, income_entry.other, income_entry.financial, income_entry.pdv, income_entry.total,
  income_entry.source, income_entry.status, income_entry.invoice_id, invoice.number AS invoice_number, income_entry.customer_id,
  customer.name AS customer, income_entry.statement_line_id, income_entry.version,
  income_entry.storno_at, income_entry.storno_reason, income_entry.created_at, income_entry.created_by`;

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));

export function toRow(r: Raw): IncomeEntryRow {
  return {
    id: String(r['id']),
    year: Number(r['year']),
    entry_number: Number(r['entry_number']),
    posted_at: String(r['posted_at']),
    description: String(r['description']),
    products: String(r['products']),
    goods: String(r['goods']),
    services: String(r['services']),
    other: String(r['other']),
    financial: String(r['financial']),
    pdv: String(r['pdv']),
    total: String(r['total']),
    total_net: subMoney(String(r['total']), String(r['pdv'])),
    source: r['source'] as IncomeSource,
    status: r['status'] as IncomeStatus,
    invoice_id: str(r['invoice_id']),
    invoice_number: str(r['invoice_number']),
    customer_id: str(r['customer_id']),
    customer: str(r['customer']),
    statement_line_id: str(r['statement_line_id']),
    version: Number(r['version']),
  };
}

export type Amounts = Record<IncomeBookColumn, string> & { total: string };
export type EntryInsert = {
  year: number;
  entryNumber: number;
  postedAt: string;
  description: string;
  amounts: Amounts;
  source: IncomeSource;
  statementLineId?: string | null;
  invoicePaymentId?: string | null;
  invoiceId?: string | null;
  customerId?: string | null;
  creditNoteId?: string | null;
};
type Scope = { firmId: string; spId: string; actorId: string | null };

const COLS: readonly IncomeBookColumn[] = ['products', 'goods', 'services', 'other', 'financial'];

/** The only place that touches the income book tables (tech spec 02 §2.1). Tenant isolation is RLS; the SP is explicit. */
@Injectable()
export class IncomeBookRepository {
  list(tx: Tx, spId: string, input: ListInput): Promise<ListOutput<IncomeEntryRow>> {
    return queryList(tx, INCOME_LIST, input, { select: COLUMNS, from: FROM, where: sql`income_entry.sp_id = ${spId}`, mapRow: toRow });
  }

  async find(tx: Tx, spId: string, id: string): Promise<IncomeEntryDetail | undefined> {
    const r = await tx.execute(sql`SELECT ${COLUMNS} ${FROM} WHERE income_entry.id = ${id} AND income_entry.sp_id = ${spId}`);
    return this.detail(r.rows[0] as Raw | undefined);
  }

  /** The live entry of an invoice payment or a statement line, if any. */
  async findLive(tx: Tx, spId: string, by: { invoicePaymentId: string } | { statementLineId: string }): Promise<IncomeEntryDetail | undefined> {
    const where = 'invoicePaymentId' in by ? sql`income_entry.invoice_payment_id = ${by.invoicePaymentId}` : sql`income_entry.statement_line_id = ${by.statementLineId}`;
    const r = await tx.execute(sql`SELECT ${COLUMNS} ${FROM} WHERE income_entry.sp_id = ${spId} AND income_entry.status = 'ACTIVE' AND ${where} LIMIT 1`);
    return this.detail(r.rows[0] as Raw | undefined);
  }

  private detail(raw: Raw | undefined): IncomeEntryDetail | undefined {
    if (!raw) return undefined;
    return { ...toRow(raw), storno_at: iso(raw['storno_at']), storno_reason: str(raw['storno_reason']), created_at: iso(raw['created_at'])!, created_by_system: raw['created_by'] === null };
  }

  /** Serialises numbering for one SP and year: two writers can never take the same number (business 13.2). */
  async lockYear(tx: Tx, spId: string, year: number): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`income-entry:${spId}:${year}`}, 0))`);
  }

  /** Over every row including storno ones, so a number is never reused. */
  async nextNumber(tx: Tx, spId: string, year: number): Promise<number> {
    const r = await tx.execute(sql`SELECT coalesce(max(entry_number), 0)::int + 1 AS n FROM income_entry WHERE sp_id = ${spId} AND year = ${year}`);
    return Number((r.rows[0] as { n: number }).n);
  }

  async insert(tx: Tx, scope: Scope, v: EntryInsert): Promise<string> {
    const [row] = await tx
      .insert(e)
      .values({
        firmId: scope.firmId, spId: scope.spId, year: v.year, entryNumber: v.entryNumber, postedAt: v.postedAt, description: v.description,
        ...v.amounts, pdv: '0.00', source: v.source,
        statementLineId: v.statementLineId ?? null, invoicePaymentId: v.invoicePaymentId ?? null, invoiceId: v.invoiceId ?? null, customerId: v.customerId ?? null, creditNoteId: v.creditNoteId ?? null,
        createdBy: scope.actorId, updatedBy: scope.actorId,
      })
      .returning({ id: e.id });
    return row!.id;
  }

  /** Optimistic concurrency (tech spec 02 §2.5): false when the version no longer matches. */
  async update(
    tx: Tx, scope: Scope, id: string, expectedVersion: number,
    v: { description?: string; postedAt?: string; amounts?: Amounts; status?: IncomeStatus; stornoAt?: Date; stornoReason?: string },
  ): Promise<boolean> {
    const rows = await tx
      .update(e)
      .set({ ...v.amounts, description: v.description, postedAt: v.postedAt, status: v.status, stornoAt: v.stornoAt, stornoReason: v.stornoReason, version: sql`${e.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(e.id, id), eq(e.spId, scope.spId), eq(e.version, expectedVersion)))
      .returning({ id: e.id });
    return rows.length === 1;
  }

  async summary(tx: Tx, spId: string, year: number, currentYear: number): Promise<Omit<IncomeSummary, 'payments_without_entry' | 'income_book_version'>> {
    const sums = [...COLS, 'pdv'].map((c) => sql`coalesce(sum(${sql.raw(c)}), 0)::numeric(14,2) AS ${sql.identifier(c)}`)
      .concat(sql`coalesce(sum(total - pdv), 0)::numeric(14,2) AS total_net`);
    const monthly = await tx.execute(sql`
      SELECT extract(month FROM posted_at)::int AS month, count(*)::int AS count, ${sql.join(sums, sql`, `)}, coalesce(sum(total), 0)::numeric(14,2) AS total
      FROM income_entry WHERE sp_id = ${spId} AND year = ${year} AND status = 'ACTIVE' GROUP BY 1 ORDER BY 1`);
    const years = await tx.execute(sql`SELECT DISTINCT year FROM income_entry WHERE sp_id = ${spId} ORDER BY year DESC`);
    const zero = '0.00';
    const totals = { products: zero, goods: zero, services: zero, other: zero, financial: zero, pdv: zero, total: zero, total_net: zero };
    let running = 0;
    const months = (monthly.rows as Raw[]).map((m) => {
      running += Number(m['total']) * 100;
      return {
        month: Number(m['month']), count: Number(m['count']), ytd: (Math.round(running) / 100).toFixed(2),
        products: String(m['products']), goods: String(m['goods']), services: String(m['services']), other: String(m['other']), financial: String(m['financial']), pdv: String(m['pdv']), total: String(m['total']), total_net: String(m['total_net']),
      };
    });
    const count = months.reduce((n, m) => n + m.count, 0);
    if (months.length > 0) {
      const t = await tx.execute(sql`SELECT ${sql.join(sums, sql`, `)}, coalesce(sum(total), 0)::numeric(14,2) AS total FROM income_entry WHERE sp_id = ${spId} AND year = ${year} AND status = 'ACTIVE'`);
      const raw = t.rows[0] as Raw;
      for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] = String(raw[k]);
    }
    const found = (years.rows as { year: number }[]).map((r) => Number(r.year));
    return { year, years: [...new Set([currentYear, ...found])].sort((a, b) => b - a), months, totals, count };
  }

  /** The firm's one income book setting (business 26.3); V1 until the firm chooses. */
  async bookVersion(tx: Tx, firmId: string): Promise<'V1' | 'V2'> {
    const r = await tx.execute(sql`SELECT income_book_version FROM firm_settings WHERE firm_id = ${firmId}`);
    return ((r.rows[0] as Raw | undefined)?.['income_book_version'] as 'V1' | 'V2' | undefined) ?? 'V1';
  }

  /** Reconciliation (business 13.5): payments of invoices of the year that have no live entry. */
  async paymentsWithoutEntry(tx: Tx, spId: string, year: number): Promise<number> {
    const r = await tx.execute(sql`
      SELECT count(*)::int AS n FROM invoice_payment p
      WHERE p.sp_id = ${spId} AND extract(year FROM p.paid_on) = ${year}
        AND NOT EXISTS (SELECT 1 FROM income_entry x WHERE x.invoice_payment_id = p.id AND x.status = 'ACTIVE')`);
    return Number((r.rows[0] as { n: number }).n);
  }

  /** A payment with its invoice and customer, for building an entry. */
  async payment(tx: Tx, spId: string, paymentId: string) {
    const r = await tx.execute(sql`
      SELECT p.id, p.paid_on::text AS paid_on, p.amount, p.source, i.id AS invoice_id, i.number, i.currency, i.income_column, i.customer_id, c.name AS customer
      FROM invoice_payment p JOIN invoice i ON i.id = p.invoice_id JOIN customer c ON c.id = i.customer_id
      WHERE p.id = ${paymentId} AND p.sp_id = ${spId}`);
    const raw = r.rows[0] as Raw | undefined;
    return raw
      ? {
          id: String(raw['id']), paidOn: String(raw['paid_on']), amount: String(raw['amount']), source: String(raw['source']),
          invoiceId: String(raw['invoice_id']), invoiceNumber: str(raw['number']), currency: String(raw['currency']).trim(), incomeColumn: String(raw['income_column']),
          customerId: String(raw['customer_id']), customer: String(raw['customer']),
        }
      : undefined;
  }

  /** Links a live entry to the bank line that confirmed its payment (the engine claims a manual payment, IN-C5). */
  async linkLine(tx: Tx, id: string, statementLineId: string): Promise<void> {
    await tx.update(e).set({ statementLineId, source: 'STATEMENT' }).where(eq(e.id, id));
  }

  async customerBelongs(tx: Tx, spId: string, customerId: string): Promise<boolean> {
    const [row] = await tx.select({ id: schema.customer.id }).from(schema.customer).where(and(eq(schema.customer.id, customerId), eq(schema.customer.spId, spId)));
    return !!row;
  }
}
