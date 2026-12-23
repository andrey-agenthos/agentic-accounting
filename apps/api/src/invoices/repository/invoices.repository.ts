import { Injectable } from '@nestjs/common';
import { and, desc, eq, sql, queryList, schema, type FieldDef, type ListSpec, type Tx } from '@sp/db';
import { subMoney } from '@sp/domain';
import { SEED_PATTERNS, SEED_WIDTH, type NumberSetting } from '../service/numbering';
import {
  type Currency, type InvoiceDetail, type InvoiceEmail, type InvoicePayment, type InvoiceRow, type InvoiceStatus, type InvoiceType, type ListInput, type ListOutput,
} from '@sp/contracts';

const i = schema.invoice;

/** "Today" in the SP's calendar: the overdue overlay must not flip at UTC midnight. */
const TODAY = sql`(now() AT TIME ZONE 'Europe/Sarajevo')::date`;
/** A credit note is never receivable or overdue; its own refund is tracked separately. */
const OPEN = sql`(invoice.status IN ('ISSUED','SENT','PARTIALLY_PAID') AND invoice.type <> 'CREDIT_NOTE')`;
const OVERDUE = sql`(${OPEN} AND invoice.due_date < ${TODAY})`;
const OPEN_AMOUNT = sql`(CASE WHEN ${OPEN} THEN greatest(invoice.total - invoice.credited_amount - invoice.paid_amount, 0) ELSE 0::numeric(14,2) END)::numeric(14,2)`;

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
    payment_account_id: f({ type: 'enum', pgType: 'text', expr: sql`invoice.payment_account_id::text` }),
  },
};

const FROM = sql`FROM invoice JOIN customer ON customer.id = invoice.customer_id`;
const COLUMNS = sql`
  invoice.id, invoice.type, invoice.number, invoice.customer_id, customer.name AS customer,
  invoice.issue_date::text AS issued_at, invoice.due_date::text AS due_at, invoice.currency,
  invoice.total AS amount, invoice.total_bam AS amount_bam, invoice.paid_amount, ${OPEN_AMOUNT} AS open_amount,
  invoice.status, (CASE WHEN ${OVERDUE} THEN (${TODAY} - invoice.due_date) END)::integer AS overdue_days,
  invoice.source, invoice.version, invoice.income_column, invoice.language, invoice.notes, invoice.status_reason,
  invoice.credited_amount, invoice.credit_of_invoice_id, invoice.template, invoice.accent_color, invoice.payment_account_id,
  invoice.converted_invoice_id, invoice.proforma_id, invoice.total, invoice.paid_amount AS paid_amount_raw,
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
    credited_amount: String(r['credited_amount']),
    credit_of_invoice_id: str(r['credit_of_invoice_id']),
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
  /** PDV (business 26.5.2); omitted means not in PDV (net = total). */
  totalNet?: string;
  totalVat?: string;
  totalVatBam?: string | null;
  incomeColumn: 'services' | 'goods' | 'products' | 'other';
  language: 'ba' | 'en';
  notes: string | null;
  fiscalReceiptNumber: string | null;
  template?: 'classic' | 'modern' | null;
  accentColor?: string | null;
  paymentAccountId?: string | null;
  creditOfInvoiceId?: string | null;
  proformaId?: string | null;
  status?: InvoiceStatus;
};
export type LineWrite = {
  position: number; description: string; quantity: string; unit: string | null; unitPrice: string; amount: string;
  /** Undefined = the SP's rate on the issue date (`vatTotals`); a value is the line's own choice. */
  vatRate?: string | null; vatExemptReason?: string | null;
};
export type InvoiceUpdate = Partial<InvoiceWrite> & {
  statusReason?: string | null; sentAt?: Date | null; paidAt?: string | null; paidAmount?: string; creditedAmount?: string; convertedInvoiceId?: string | null;
};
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
    const link = async (linkId: unknown) => {
      if (!linkId) return null;
      const [x] = await tx.select({ id: i.id, number: i.number, total: i.total }).from(i).where(eq(i.id, String(linkId)));
      return x ? { id: x.id, number: x.number, amount: x.total } : null;
    };
    const creditRows = raw['type'] === 'INVOICE'
      ? (await tx.select({ id: i.id, number: i.number, total: i.total }).from(i).where(and(eq(i.creditOfInvoiceId, id), eq(i.spId, spId))).orderBy(i.createdAt))
      : [];
    const refundDue = raw['type'] === 'CREDIT_NOTE' ? await this.refundDue(tx, id) : '0.00';
    return {
      ...toRow(raw),
      template: (raw['template'] ?? null) as InvoiceDetail['template'],
      accent_color: str(raw['accent_color']),
      payment_account_id: str(raw['payment_account_id']),
      converted_invoice: await link(raw['converted_invoice_id']),
      proforma: await link(raw['proforma_id']),
      credit_of: await link(raw['credit_of_invoice_id']),
      credit_notes: creditRows.map((x) => ({ id: x.id, number: x.number, amount: x.total })),
      net_amount: subMoney(String(raw['total']), String(raw['credited_amount'])),
      refund_due: refundDue,
      emails: await this.emails(tx, id),
      income_column: raw['income_column'] as InvoiceDetail['income_column'],
      language: raw['language'] as InvoiceDetail['language'],
      notes: str(raw['notes']),
      status_reason: str(raw['status_reason']),
      fiscal_receipt_number: str(raw['fiscal_receipt_number']),
      paid_at: str(raw['paid_at']),
      sent_at: iso(raw['sent_at']),
      created_at: iso(raw['created_at'])!,
      lines: lines.map((l) => ({
        position: l.position, description: l.description, quantity: String(Number(l.quantity)), unit: l.unit, unit_price: l.unitPrice, amount: l.amount,
        vat_rate: l.vatRate === null ? null : Number(l.vatRate).toFixed(2), vat_exempt_reason: l.vatExemptReason,
      })),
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
      .select({
        id: schema.customer.id, currency: schema.customer.defaultCurrency, incomeColumn: schema.customer.defaultIncomeColumn, language: schema.customer.documentLanguage,
        type: schema.customer.type, name: schema.customer.name, address: schema.customer.address, city: schema.customer.city, postalCode: schema.customer.postalCode,
        country: schema.customer.country, taxId: schema.customer.taxId, pdvNumber: schema.customer.pdvNumber, email: schema.customer.email, numberFormat: schema.customer.numberFormat,
        paymentTermsDays: schema.customer.paymentTermsDays,
      })
      .from(schema.customer)
      .where(and(eq(schema.customer.id, id), eq(schema.customer.spId, spId)));
    return row;
  }

  /** The SP's numbering setting for a document type; the seed values while the settings row does not exist yet. */
  async numbering(tx: Tx, spId: string, type: InvoiceType): Promise<NumberSetting> {
    const [row] = await tx.select().from(schema.spSettings).where(eq(schema.spSettings.spId, spId));
    const pattern = type === 'INVOICE' ? row?.invoiceNumberPattern : type === 'PROFORMA' ? row?.proformaNumberPattern : row?.creditNoteNumberPattern;
    return { pattern: pattern ?? SEED_PATTERNS[type], width: row?.numberWidth ?? SEED_WIDTH, resetYearly: row?.numberResetYearly ?? true };
  }

  /** What the PDF needs of the SP: issuer data and the document settings (business 17.2.3, 17.2.4). */
  async documentSettings(tx: Tx, spId: string) {
    const [issuer] = await tx.select().from(schema.sp).where(eq(schema.sp.id, spId));
    const [settings] = await tx.select().from(schema.spSettings).where(eq(schema.spSettings.spId, spId));
    return { issuer, settings };
  }

  async account(tx: Tx, spId: string, id: string) {
    const [row] = await tx.select().from(schema.bankAccount).where(and(eq(schema.bankAccount.id, id), eq(schema.bankAccount.spId, spId)));
    return row;
  }

  /** Domestic customers pay to the default domestic (BAM) account; foreign ones to the default foreign account in the invoice currency, else any foreign account (business 17.2). */
  async defaultAccount(tx: Tx, spId: string, customerType: string, currency: string): Promise<string | null> {
    const accounts = await tx.select().from(schema.bankAccount).where(and(eq(schema.bankAccount.spId, spId), eq(schema.bankAccount.isActive, true)))
      .orderBy(desc(schema.bankAccount.isDefault), schema.bankAccount.createdAt);
    if (customerType !== 'FOREIGN') return (accounts.find((a) => a.kind === 'DOMESTIC') ?? accounts[0])?.id ?? null;
    const foreign = accounts.filter((a) => a.kind === 'FOREIGN');
    return (foreign.find((a) => a.currency.trim() === currency) ?? foreign[0] ?? accounts[0])?.id ?? null;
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

  async updatePayment(tx: Tx, actorId: string | null, invoiceId: string, paymentId: string, paidOn: string, amount: string): Promise<void> {
    await tx.update(schema.invoicePayment).set({ paidOn, amount, updatedAt: new Date(), updatedBy: actorId })
      .where(and(eq(schema.invoicePayment.id, paymentId), eq(schema.invoicePayment.invoiceId, invoiceId)));
  }

  async deletePayment(tx: Tx, invoiceId: string, paymentId: string): Promise<void> {
    await tx.delete(schema.invoicePayment).where(and(eq(schema.invoicePayment.id, paymentId), eq(schema.invoicePayment.invoiceId, invoiceId)));
  }

  /** What still has to go back to the customer for a credit note: capped by what is left to refund on the invoice it corrects. */
  async refundDue(tx: Tx, creditNoteId: string): Promise<string> {
    const r = await tx.execute(sql`
      SELECT greatest(least(
        c.total - c.paid_amount,
        greatest(o.paid_amount - (o.total - o.credited_amount), 0)
          - coalesce((SELECT sum(x.paid_amount) FROM invoice x WHERE x.credit_of_invoice_id = o.id AND x.id <> c.id), 0) - c.paid_amount
      ), 0)::numeric(14,2) AS due
      FROM invoice c JOIN invoice o ON o.id = c.credit_of_invoice_id WHERE c.id = ${creditNoteId}`);
    return String((r.rows[0] as { due: string } | undefined)?.due ?? '0.00');
  }

  async emails(tx: Tx, invoiceId: string): Promise<InvoiceEmail[]> {
    const rows = await tx.select().from(schema.invoiceEmail).where(eq(schema.invoiceEmail.invoiceId, invoiceId)).orderBy(schema.invoiceEmail.sentAt);
    return rows.map((e) => ({
      id: e.id, kind: e.kind as InvoiceEmail['kind'], to: e.toAddresses as string[], cc: e.ccAddresses as string[], subject: e.subject,
      status: e.status as InvoiceEmail['status'], at: e.sentAt.toISOString(),
    }));
  }

  async insertEmail(tx: Tx, scope: Scope, invoiceId: string, v: { kind: 'INVOICE' | 'REMINDER'; to: string[]; cc: string[]; subject: string; status: 'SENT' | 'FAILED'; providerId?: string | null; error?: string | null }): Promise<void> {
    await tx.insert(schema.invoiceEmail).values({
      firmId: scope.firmId, spId: scope.spId, invoiceId, kind: v.kind, toAddresses: v.to, ccAddresses: v.cc, subject: v.subject, status: v.status, providerId: v.providerId ?? null, error: v.error ?? null,
      createdBy: scope.actorId, updatedBy: scope.actorId,
    });
  }

  /** Emails of the month that count toward the pooled quota; a failed send does not count (business 17.2.5). */
  async emailsThisMonth(tx: Tx, monthStart: string): Promise<number> {
    const r = await tx.execute(sql`SELECT count(*)::int AS n FROM invoice_email WHERE status = 'SENT' AND sent_at >= ${monthStart}::date`);
    return Number((r.rows[0] as { n: number }).n);
  }

  async activeSpCount(tx: Tx): Promise<number> {
    const r = await tx.execute(sql`SELECT count(*)::int AS n FROM sp WHERE status NOT IN ('ENDED','CLOSED')`);
    return Number((r.rows[0] as { n: number }).n);
  }

  async creditedOf(tx: Tx, invoiceId: string): Promise<string> {
    const r = await tx.execute(sql`SELECT coalesce(sum(total), 0)::numeric(14,2) AS n FROM invoice WHERE credit_of_invoice_id = ${invoiceId} AND status <> 'DRAFT'`);
    return String((r.rows[0] as { n: string }).n);
  }

  async lines(tx: Tx, invoiceId: string) {
    return tx.select().from(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, invoiceId)).orderBy(schema.invoiceLine.position);
  }

  /** The raw stored row, for recomputation inside the service. */
  async stored(tx: Tx, spId: string, id: string) {
    const [row] = await tx.select().from(i).where(and(eq(i.id, id), eq(i.spId, spId)));
    return row;
  }

  async remove(tx: Tx, spId: string, id: string): Promise<void> {
    await tx.delete(i).where(and(eq(i.id, id), eq(i.spId, spId)));
  }
}
