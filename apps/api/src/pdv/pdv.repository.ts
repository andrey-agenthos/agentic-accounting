import { Injectable } from '@nestjs/common';
import type { ListInput, ListOutput, SupplierInvoiceRow } from '@sp/contracts';
import { and, eq, queryList, schema, sql, type FieldDef, type ListSpec, type Tx } from '@sp/db';

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const f = (def: FieldDef): FieldDef => ({ sortable: true, filterable: true, ...def });
const money = (col: string): FieldDef => f({ type: 'money', pgType: 'numeric', expr: sql.raw(`s.${col}`), currency: sql`'BAM'::text` });

export const SUPPLIER_INVOICE_LIST: ListSpec = {
  idExpr: sql`s.id`,
  searchExpr: sql`f_unaccent(lower(s.supplier_name || ' ' || s.number || ' ' || coalesce(s.supplier_tax_id, '')))`,
  defaultSort: [{ field: 'received_date', direction: 'desc' }],
  fields: {
    supplier_name: f({ type: 'text', pgType: 'text', expr: sql`s.supplier_name`, sortExpr: sql`lower(s.supplier_name) COLLATE sp_text` }),
    number: f({ type: 'text', pgType: 'text', expr: sql`s.number` }),
    invoice_date: f({ type: 'date', pgType: 'date', expr: sql`s.invoice_date` }),
    received_date: f({ type: 'date', pgType: 'date', expr: sql`s.received_date` }),
    net_amount: money('net_amount'), vat_amount: money('vat_amount'), total: money('total'),
    vat_deductible: f({ type: 'boolean', pgType: 'boolean', expr: sql`s.vat_deductible` }),
  },
};

const COLUMNS = sql`s.id, s.supplier_name, s.supplier_tax_id, s.number, s.invoice_date::text AS invoice_date, s.received_date::text AS received_date,
  s.due_date::text AS due_date, s.net_amount::text AS net_amount, s.vat_amount::text AS vat_amount, s.vat_deductible, s.total::text AS total, s.note, s.version`;

const toRow = (r: Raw): SupplierInvoiceRow => ({
  id: String(r['id']), supplier_name: String(r['supplier_name']), supplier_tax_id: str(r['supplier_tax_id']), number: String(r['number']),
  invoice_date: String(r['invoice_date']), received_date: String(r['received_date']), due_date: str(r['due_date']),
  net_amount: String(r['net_amount']), vat_amount: String(r['vat_amount']), vat_deductible: Boolean(r['vat_deductible']), total: String(r['total']),
  note: str(r['note']), version: Number(r['version']),
});

export type SupplierInvoiceWrite = {
  supplierName: string; supplierTaxId: string | null; number: string; invoiceDate: string; receivedDate: string; dueDate: string | null;
  netAmount: string; vatAmount: string; vatDeductible: boolean; total: string; note: string | null;
};
export type MonthFigures = { output: Map<number, { amount: string; count: number }>; input: Map<number, { amount: string; count: number }>; adjustments: Map<number, { amount: string; reason: string }> };
type Scope = { firmId: string; spId: string; actorId: string | null };

/** The only place that touches the PDV tables (tech spec 02 §2.1). Tenant isolation is RLS; the SP is explicit. */
@Injectable()
export class PdvRepository {
  listSupplierInvoices(tx: Tx, spId: string, input: ListInput): Promise<ListOutput<SupplierInvoiceRow>> {
    return queryList(tx, SUPPLIER_INVOICE_LIST, input, { select: COLUMNS, from: sql`FROM supplier_invoice s`, where: sql`s.sp_id = ${spId}`, mapRow: toRow });
  }

  async supplierInvoice(tx: Tx, spId: string, id: string): Promise<SupplierInvoiceRow | undefined> {
    const r = await tx.execute(sql`SELECT ${COLUMNS} FROM supplier_invoice s WHERE s.id = ${id} AND s.sp_id = ${spId}`);
    const raw = r.rows[0] as Raw | undefined;
    return raw ? toRow(raw) : undefined;
  }

  async insertSupplierInvoice(tx: Tx, scope: Scope, v: SupplierInvoiceWrite): Promise<string> {
    const [row] = await tx.insert(schema.supplierInvoice).values({ ...v, firmId: scope.firmId, spId: scope.spId, createdBy: scope.actorId, updatedBy: scope.actorId }).returning({ id: schema.supplierInvoice.id });
    return row!.id;
  }

  async updateSupplierInvoice(tx: Tx, scope: Scope, id: string, version: number, v: SupplierInvoiceWrite): Promise<boolean> {
    const s = schema.supplierInvoice;
    const rows = await tx.update(s).set({ ...v, version: sql`${s.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(s.id, id), eq(s.spId, scope.spId), eq(s.version, version))).returning({ id: s.id });
    return rows.length === 1;
  }

  async deleteSupplierInvoice(tx: Tx, spId: string, id: string): Promise<boolean> {
    const s = schema.supplierInvoice;
    return (await tx.delete(s).where(and(eq(s.id, id), eq(s.spId, spId))).returning({ id: s.id })).length === 1;
  }

  async setAdjustment(tx: Tx, scope: Scope, period: string, amount: string, reason: string): Promise<void> {
    if (Number(amount) === 0) {
      await tx.execute(sql`DELETE FROM vat_adjustment WHERE sp_id = ${scope.spId} AND period = ${period}`);
      return;
    }
    await tx.execute(sql`
      INSERT INTO vat_adjustment (id, firm_id, sp_id, period, amount, reason, created_by, updated_by)
      VALUES (gen_random_uuid(), ${scope.firmId}, ${scope.spId}, ${period}, ${amount}, ${reason}, ${scope.actorId}, ${scope.actorId})
      ON CONFLICT (sp_id, period) DO UPDATE SET amount = EXCLUDED.amount, reason = EXCLUDED.reason, version = vat_adjustment.version + 1,
        updated_at = now(), updated_by = EXCLUDED.updated_by`);
  }

  /** Dated PDV periods of the SP (business 26.1): which days it was in PDV. */
  async pdvPeriods(tx: Tx, spId: string): Promise<{ from: string; to: string | null }[]> {
    const r = await tx.execute(sql`SELECT valid_from::text AS f, valid_to::text AS t FROM sp_regime_period WHERE sp_id = ${spId} AND pdv_status = 'IN_PDV' ORDER BY valid_from`);
    return (r.rows as { f: string; t: string | null }[]).map((x) => ({ from: x.f, to: x.t }));
  }

  /** Output PDV (invoices issued, credit notes negative), deductible input PDV (supplier invoices received) and corrections, by month. */
  async monthFigures(tx: Tx, spId: string, year: number): Promise<MonthFigures> {
    const out = await tx.execute(sql`
      SELECT extract(month FROM issue_date)::int AS m, count(*)::int AS n,
        coalesce(sum(CASE WHEN type = 'CREDIT_NOTE' THEN -1 ELSE 1 END * coalesce(total_vat_bam, 0)), 0)::numeric(14,2)::text AS amount
      FROM invoice
      WHERE sp_id = ${spId} AND type IN ('INVOICE','CREDIT_NOTE') AND status <> 'DRAFT'
        -- A cancelled invoice still counts when a credit note cancelled it: the credit note reverses its PDV.
        AND (status <> 'CANCELLED' OR credited_amount > 0)
        AND extract(year FROM issue_date) = ${year}
      GROUP BY 1`);
    const inp = await tx.execute(sql`
      SELECT extract(month FROM received_date)::int AS m, count(*)::int AS n,
        coalesce(sum(vat_amount) FILTER (WHERE vat_deductible), 0)::numeric(14,2)::text AS amount
      FROM supplier_invoice WHERE sp_id = ${spId} AND extract(year FROM received_date) = ${year} GROUP BY 1`);
    const adj = await tx.execute(sql`SELECT period, amount::text AS amount, reason FROM vat_adjustment WHERE sp_id = ${spId} AND period LIKE ${`${year}-%`}`);
    const byMonth = (rows: unknown[]) => new Map((rows as { m: number; n: number; amount: string }[]).map((x) => [Number(x.m), { amount: x.amount, count: Number(x.n) }]));
    return {
      output: byMonth(out.rows), input: byMonth(inp.rows),
      adjustments: new Map((adj.rows as { period: string; amount: string; reason: string }[]).map((x) => [Number(x.period.slice(5)), { amount: x.amount, reason: x.reason }])),
    };
  }
}
