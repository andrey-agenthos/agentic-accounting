import { Injectable } from '@nestjs/common';
import { and, eq, sql, queryList, schema, type FieldDef, type ListSpec, type Tx } from '@sp/db';
import {
  type Currency, type InvoiceDetail, type InvoicePayment, type InvoiceRow, type InvoiceStatus, type InvoiceType, type ListInput, type ListOutput,
} from '@sp/contracts';

const i = schema.invoice;

/** "Today" in the SP's calendar: the overdue overlay must not flip at UTC midnight. */
const TODAY = sql`(now() AT TIME ZONE 'Europe/Sarajevo')::date`;
const OPEN = sql`invoice.status IN ('ISSUED','SENT','PARTIALLY_PAID')`;
const OVERDUE = sql`(${OPEN} AND invoice.due_date < ${TODAY})`;
const OPEN_AMOUNT = sql`(CASE WHEN ${OPEN} THEN invoice.total - invoice.paid_amount ELSE 0::numeric(14,2) END)::numeric(14,2)`;

const searchExpr = sql`f_unaccent(lower(coalesce(invoice.number, '') || ' ' || customer.name || ' ' || invoice.total::text))`;

const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });

/** List allowlist (tech spec 02 §2.6). Keys are the API names; `issued_at`/`due_at`/`amount` map to the stored columns. */
export const INVOICE_LIST: ListSpec = {
  idExpr: sql`invoice.id`,
  searchExpr,
  defaultSort: [{ field: 'issued_at', direction: 'desc' }],
  fields: {
    number: f({ type: 'text', pgType: 'text', expr: sql`invoice.number`, sortExpr: sql`coalesce(invoice.number, '')`, sortable: true }),
    customer: f({ type: 'text', pgType: 'text', expr: sql`customer.name`, sortExpr: sql`lower(customer.name) COLLATE sp_text`, sortable: true }),
    customer_id: f({ type: 'enum', pgType: 'text', expr: sql`invoice.customer_id::text` }),
    type: f({ type: 'enum', pgType: 'text', expr: sql`invoice.type`, sortable: true }),
    status: f({ type: 'enum', pgType: 'text', expr: sql`invoice.status`, sortable: true }),
    overdue: f({ type: 'boolean', pgType: 'boolean', expr: OVERDUE }),
    issued_at: f({ type: 'date', pgType: 'date', expr: sql`invoice.issue_date`, sortable: true }),
    due_at: f({ type: 'date', pgType: 'date', expr: sql`invoice.due_date`, sortable: true }),
    currency: f({ type: 'enum', pgType: 'text', expr: sql`invoice.currency` }),
    amount: f({ type: 'money', pgType: 'numeric', expr: sql`invoice.total`, currency: sql`invoice.currency`, sortable: true }),
    paid_amount: f({ type: 'money', pgType: 'numeric', expr: sql`invoice.paid_amount`, currency: sql`invoice.currency`, sortable: true }),
    open_amount: f({ type: 'money', pgType: 'numeric', expr: OPEN_AMOUNT, currency: sql`invoice.currency`, sortable: true }),
    source: f({ type: 'enum', pgType: 'text', expr: sql`invoice.source` }),
  },
};

const FROM = sql`FROM invoice JOIN customer ON customer.id = invoice.customer_id`;
const COLUMNS = sql`
  invoice.id, invoice.type, invoice.number, invoice.customer_id, customer.name AS customer,
  invoice.issue_date::text AS issued_at, invoice.due_date::text AS due_at, invoice.currency,
  invoice.total AS amount, invoice.total_bam AS amount_bam, invoice.paid_amount, ${OPEN_AMOUNT} AS open_amount,
  invoice.status, (CASE WHEN ${OVERDUE} THEN (${TODAY} - invoice.due_date) END)::integer AS overdue_days,
  invoice.source, invoice.version, invoice.income_column, invoice.language, invoice.notes, invoice.status_reason,
  invoice.fiscal_receipt_number, invoice.paid_at::text AS paid_at, invoice.sent_at, invoice.created_at`;

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));

export function toRow(r: Raw): InvoiceRow {
  return {
    id: String(r['id']),
    type: r['type'] as InvoiceType,
    number: str(r['number']),
    customer_id: String(r['customer_id']),
    customer: String(r['customer']),
    issued_at: String(r['issued_at']),
    due_at: String(r['due_at']),
    currency: String(r['currency']).trim() as Currency,
    amount: String(r['amount']),
    amount_bam: str(r['amount_bam']),
    paid_amount: String(r['paid_amount']),
    open_amount: String(r['open_amount']),
    status: r['status'] as InvoiceStatus,
    overdue_days: r['overdue_days'] === null || r['overdue_days'] === undefined ? null : Number(r['overdue_days']),
    source: r['source'] as InvoiceRow['source'],
    version: Number(r['version']),
  };
}

export type InvoiceWrite = {
  type: InvoiceType;
  number?: string | null;
  numberYear?: number | null;
  numberSeq?: number | null;
  customerId: string;
  issueDate: string;
  dueDate: string;
  currency: Currency;
  total: string;
  totalBam: string | null;
  incomeColumn: 'services' | 'goods' | 'products' | 'other';
  language: 'ba' | 'en';
  notes: string | null;
  fiscalReceiptNumber: string | null;
  status?: InvoiceStatus;
};
export type LineWrite = { position: number; description: string; quantity: string; unit: string | null; unitPrice: string; amount: string };
export type InvoiceUpdate = Partial<InvoiceWrite> & { statusReason?: string | null; sentAt?: Date | null; paidAt?: string | null; paidAmount?: string };
type Scope = { firmId: string; spId: string; actorId: string | null };

/** The only place that touches the invoice tables (tech spec 02 §2.1). Tenant isolation is RLS; the SP is explicit. */
@Injectable()
export class InvoicesRepository {
  list(tx: Tx, spId: string, input: ListInput): Promise<ListOutput<InvoiceRow>> {
    return queryList(tx, INVOICE_LIST, input, { select: COLUMNS, from: FROM, where: sql`invoice.sp_id = ${spId}`, mapRow: toRow });
  }

  async find(tx: Tx, spId: string, id: string): Promise<InvoiceDetail | undefined> {
    const r = await tx.execute(sql`SELECT ${COLUMNS} ${FROM} WHERE invoice.id = ${id} AND invoice.sp_id = ${spId}`);
    const raw = r.rows[0] as Raw | undefined;
    if (!raw) return undefined;
    const lines = await tx.select().from(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, id)).orderBy(schema.invoiceLine.position);
    const payments = await this.payments(tx, id);
    return {
      ...toRow(raw),
      income_column: raw['income_column'] as InvoiceDetail['income_column'],
      language: raw['language'] as InvoiceDetail['language'],
      notes: str(raw['notes']),
      status_reason: str(raw['status_reason']),
      fiscal_receipt_number: str(raw['fiscal_receipt_number']),
      paid_at: str(raw['paid_at']),
      sent_at: iso(raw['sent_at']),
      created_at: iso(raw['created_at'])!,
      lines: lines.map((l) => ({ position: l.position, description: l.description, quantity: String(Number(l.quantity)), unit: l.unit, unit_price: l.unitPrice, amount: l.amount })),
      payments,
    };
  }

  async payments(tx: Tx, invoiceId: string): Promise<InvoicePayment[]> {
    const rows = await tx.select().from(schema.invoicePayment).where(eq(schema.invoicePayment.invoiceId, invoiceId)).orderBy(schema.invoicePayment.paidOn, schema.invoicePayment.createdAt);
    return rows.map((p) => ({ id: p.id, paid_on: p.paidOn, amount: p.amount, source: p.source as InvoicePayment['source'] }));
  }

  /** The customer fields that default an invoice, or undefined when it is not this SP's customer. */
  async customer(tx: Tx, spId: string, id: string) {
    const [row] = await tx
      .select({ id: schema.customer.id, currency: schema.customer.defaultCurrency, incomeColumn: schema.customer.defaultIncomeColumn, language: schema.customer.documentLanguage })
      .from(schema.customer)
      .where(and(eq(schema.customer.id, id), eq(schema.customer.spId, spId)));
    return row;
  }

  /** Serialises numbering for one series (SP + type + year): two writers can never take the same counter (AC-17.2.2). */
  async lockSeries(tx: Tx, spId: string, type: InvoiceType, year: number): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`invoice-number:${spId}:${type}:${year}`}, 0))`);
  }

  async maxSeq(tx: Tx, spId: string, type: InvoiceType, year: number): Promise<number> {
    const r = await tx.execute(sql`SELECT coalesce(max(number_seq), 0)::int AS n FROM invoice WHERE sp_id = ${spId} AND type = ${type} AND number_year = ${year}`);
    return Number((r.rows[0] as { n: number }).n);
  }

  async numberTaken(tx: Tx, spId: string, type: InvoiceType, year: number, number: string, excludeId?: string): Promise<boolean> {
    const r = await tx.execute(sql`SELECT 1 FROM invoice WHERE sp_id = ${spId} AND type = ${type} AND number_year = ${year} AND number = ${number}
      ${excludeId ? sql`AND id <> ${excludeId}` : sql``} LIMIT 1`);
    return r.rows.length > 0;
  }

  async insert(tx: Tx, scope: Scope, values: InvoiceWrite, lines: LineWrite[]): Promise<string> {
    const [row] = await tx
      .insert(i)
      .values({ ...values, firmId: scope.firmId, spId: scope.spId, createdBy: scope.actorId, updatedBy: scope.actorId })
      .returning({ id: i.id });
    await this.insertLines(tx, scope, row!.id, lines);
    return row!.id;
  }

  private async insertLines(tx: Tx, scope: Scope, invoiceId: string, lines: LineWrite[]): Promise<void> {
    await tx.insert(schema.invoiceLine).values(lines.map((l) => ({ ...l, firmId: scope.firmId, spId: scope.spId, invoiceId, createdBy: scope.actorId, updatedBy: scope.actorId })));
  }

  /** Optimistic concurrency (tech spec 02 §2.5): false when the version no longer matches. */
  async update(
    tx: Tx, scope: Scope, id: string, expectedVersion: number,
    values: InvoiceUpdate,
    lines?: LineWrite[],
  ): Promise<boolean> {
    const rows = await tx
      .update(i)
      .set({ ...values, version: sql`${i.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(i.id, id), eq(i.spId, scope.spId), eq(i.version, expectedVersion)))
      .returning({ id: i.id });
    if (rows.length !== 1) return false;
    if (lines) {
      await tx.delete(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, id));
      await this.insertLines(tx, scope, id, lines);
    }
    return true;
  }

  async insertPayment(tx: Tx, scope: Scope, invoiceId: string, paidOn: string, amount: string): Promise<string> {
    const [row] = await tx
      .insert(schema.invoicePayment)
      .values({ firmId: scope.firmId, spId: scope.spId, invoiceId, paidOn, amount, createdBy: scope.actorId, updatedBy: scope.actorId })
      .returning({ id: schema.invoicePayment.id });
    return row!.id;
  }

  async deletePayment(tx: Tx, invoiceId: string, paymentId: string): Promise<void> {
    await tx.delete(schema.invoicePayment).where(and(eq(schema.invoicePayment.id, paymentId), eq(schema.invoicePayment.invoiceId, invoiceId)));
  }

  async remove(tx: Tx, spId: string, id: string): Promise<void> {
    await tx.delete(i).where(and(eq(i.id, id), eq(i.spId, spId)));
  }
}
