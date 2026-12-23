import { Injectable } from '@nestjs/common';
import { and, eq, inArray, queryList, schema, sql, type FieldDef, type ListSpec, type SQL, type Tx } from '@sp/db';
import type { Breakdown, FormRow, ListInput, ListOutput, TaxAdvance, TaxKind, TaxRow, TaxState } from '@sp/contracts';
import type { LifecycleEvent } from '@sp/domain';

const o = schema.taxObligation;

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });

/** "Today" and the due-soon window enter the SQL as parameters, so the state is the same function in tests and in prod. */
export type Clock = { today: string; dueSoonDays: number };

const MONTH_END = sql`(make_date(o.period_year, o.period_month, 1) + interval '1 month - 1 day')::date`;
const stateExpr = (c: Clock) => sql`CASE
  WHEN o.amount <= 0 OR o.paid_amount >= o.amount - 0.01 THEN 'PAID'
  WHEN o.paid_amount > 0 THEN 'PAID_PARTLY'
  WHEN ${c.today}::date <= ${MONTH_END} THEN 'UPCOMING'
  WHEN ${c.today}::date > o.due_date THEN 'LATE'
  WHEN o.due_date - ${c.today}::date <= ${c.dueSoonDays}::int THEN 'DUE_SOON'
  ELSE 'OPEN' END`;

const BASE = sql`(o.breakdown->>'base')::numeric`;
const INCOME = sql`(o.breakdown->>'income')::numeric`;
const YTD = sql`(o.breakdown->>'ytd')::numeric`;
const money = (expr: ReturnType<typeof sql>, sortable = true): FieldDef =>
  f({ type: 'money', pgType: 'numeric', expr, sortExpr: sql`coalesce(${expr}, 0)`, currency: sql`'BAM'::text`, sortable });

const FROM = sql`FROM tax_obligation o LEFT JOIN LATERAL (
  SELECT p.paid_on, p.source FROM tax_obligation_payment p WHERE p.obligation_id = o.id ORDER BY p.paid_on DESC, p.created_at DESC LIMIT 1
) lp ON true`;

const columns = (c: Clock) => sql`
  o.id, o.kind, o.period_year, o.period_month, o.amount, o.calculated_amount, o.credit_applied, o.paid_amount,
  greatest(o.amount - o.paid_amount, 0.00)::numeric(14,2) AS remaining,
  CASE WHEN o.frozen THEN o.amount - o.calculated_amount ELSE 0 END AS difference,
  o.due_date::text AS due_date, ${stateExpr(c)} AS state,
  CASE WHEN ${c.today}::date > o.due_date THEN (${c.today}::date - o.due_date) ELSE 0 END AS days_late,
  lp.paid_on::text AS paid_on, lp.source AS paid_source, o.frozen,
  ${BASE} AS base, ${INCOME} AS income, ${YTD} AS ytd, o.breakdown->>'activity' AS activity,
  (${c.today}::date <= ${MONTH_END}) AS preview, o.version, o.breakdown, o.calculation_snapshot`;

export const taxListSpec = (c: Clock): ListSpec => ({
  idExpr: sql`o.id`,
  defaultSort: [{ field: 'period_month', direction: 'asc' }],
  fields: {
    kind: f({ type: 'enum', pgType: 'text', expr: sql`o.kind` }),
    period_year: f({ type: 'number', pgType: 'integer', expr: sql`o.period_year` }),
    period_month: f({ type: 'number', pgType: 'integer', expr: sql`o.period_month`, sortable: true }),
    amount: money(sql`o.amount`),
    paid_amount: money(sql`o.paid_amount`),
    base: money(BASE),
    income: money(INCOME),
    ytd: money(YTD),
    due_date: f({ type: 'date', pgType: 'date', expr: sql`o.due_date`, sortable: true }),
    state: f({ type: 'enum', pgType: 'text', expr: stateExpr(c) }),
  },
});

export const formListSpec = (c: Clock): ListSpec => ({
  idExpr: sql`o.id`,
  defaultSort: [{ field: 'period_month', direction: 'desc' }],
  fields: {
    form: f({ type: 'enum', pgType: 'text', expr: sql`CASE o.kind WHEN 'CONTRIBUTIONS' THEN '1002' ELSE '1007' END` }),
    period_year: f({ type: 'number', pgType: 'integer', expr: sql`o.period_year` }),
    period_month: f({ type: 'number', pgType: 'integer', expr: sql`o.period_month`, sortable: true }),
    amount: money(sql`o.amount`),
    state: f({ type: 'enum', pgType: 'text', expr: stateExpr(c) }),
  },
});

export function toTaxRow(r: Raw): TaxRow {
  return {
    id: String(r['id']), kind: r['kind'] as TaxKind, period_year: Number(r['period_year']), period_month: Number(r['period_month']),
    amount: String(r['amount']), calculated_amount: String(r['calculated_amount']), credit_applied: String(r['credit_applied']), paid_amount: String(r['paid_amount']),
    remaining: String(r['remaining']), difference: Number(r['difference']).toFixed(2), due_date: String(r['due_date']), state: r['state'] as TaxState,
    days_late: r['state'] === 'LATE' ? Number(r['days_late']) : 0, paid_on: str(r['paid_on']), paid_source: str(r['paid_source']) as TaxRow['paid_source'],
    frozen: Boolean(r['frozen']), base: str(r['base']), income: str(r['income']), ytd: str(r['ytd']), activity: str(r['activity']),
    preview: Boolean(r['preview']), version: Number(r['version']),
  };
}

export type ObligationDraft = {
  kind: TaxKind;
  year: number;
  month: number;
  amount: string;
  calculatedAmount: string;
  creditApplied: string;
  dueDate: string;
  breakdown: Breakdown;
  snapshot: Record<string, unknown>;
};
export type ExistingObligation = { id: string; kind: TaxKind; month: number; amount: string; calculatedAmount: string; creditApplied: string; paidAmount: string; frozen: boolean; breakdown: Breakdown; version: number };
type Scope = { firmId: string; spId: string; actorId: string | null };

/** The only place that touches the taxes tables (tech spec 02 §2.1). Tenant isolation is RLS; the SP is explicit. */
@Injectable()
export class TaxesRepository {
  list(tx: Tx, spId: string, input: ListInput, c: Clock): Promise<ListOutput<TaxRow>> {
    return queryList(tx, taxListSpec(c), input, { select: columns(c), from: FROM, where: sql`o.sp_id = ${spId}`, mapRow: toTaxRow });
  }

  /** One row per obligation; the download state comes from `generated_document`. */
  forms(tx: Tx, spId: string, input: ListInput, c: Clock): Promise<ListOutput<Omit<FormRow, 'missing'>>> {
    const from = sql`FROM tax_obligation o
      LEFT JOIN LATERAL (SELECT max(created_at) AS at FROM generated_document d WHERE d.obligation_id = o.id AND d.format = 'PDF') dp ON true
      LEFT JOIN LATERAL (SELECT created_at AS at, source_hash FROM generated_document d WHERE d.obligation_id = o.id AND d.format = 'XML' ORDER BY created_at DESC LIMIT 1) dx ON true`;
    const select = sql`o.id, o.kind, o.period_year, o.period_month, o.amount, ${stateExpr(c)} AS state, dp.at AS last_pdf_at, dx.at AS last_xml_at,
      (dx.at IS NOT NULL AND dx.source_hash <> md5(o.amount::text || '|' || o.breakdown::text)) AS changed`;
    return queryList(tx, formListSpec(c), input, {
      select, from, where: sql`o.sp_id = ${spId}`,
      mapRow: (r: Raw) => ({
        id: String(r['id']), obligation_id: String(r['id']), form: r['kind'] === 'CONTRIBUTIONS' ? '1002' : '1007', kind: r['kind'] as TaxKind,
        period_year: Number(r['period_year']), period_month: Number(r['period_month']), amount: String(r['amount']), state: r['state'] as TaxState,
        last_pdf_at: r['last_pdf_at'] ? new Date(r['last_pdf_at'] as string).toISOString() : null,
        last_xml_at: r['last_xml_at'] ? new Date(r['last_xml_at'] as string).toISOString() : null,
        changed_after_download: Boolean(r['changed']),
      }),
    });
  }

  async find(tx: Tx, spId: string, id: string, c: Clock): Promise<(TaxRow & { breakdown: Breakdown; snapshot: Record<string, { value: unknown; valid_from: string }> }) | undefined> {
    const r = await tx.execute(sql`SELECT ${columns(c)} ${FROM} WHERE o.id = ${id} AND o.sp_id = ${spId}`);
    const raw = r.rows[0] as Raw | undefined;
    return raw ? { ...toTaxRow(raw), breakdown: raw['breakdown'] as Breakdown, snapshot: raw['calculation_snapshot'] as never } : undefined;
  }

  async payments(tx: Tx, obligationId: string) {
    const rows = await tx
      .select().from(schema.taxObligationPayment).where(eq(schema.taxObligationPayment.obligationId, obligationId))
      .orderBy(schema.taxObligationPayment.paidOn, schema.taxObligationPayment.createdAt);
    return rows.map((p) => ({ id: p.id, amount: p.amount, paid_on: p.paidOn, source: p.source as 'MANUAL' | 'STATEMENT', statement_line_id: p.statementLineId, expenseId: p.expenseId }));
  }

  /** The SP's treasury account for slips (settings, restricted row); null when none is set. */
  async treasuryAccount(tx: Tx, spId: string): Promise<string | null> {
    const [row] = await tx.select({ a: schema.spSettings.treasuryAccount }).from(schema.spSettings).where(eq(schema.spSettings.spId, spId));
    return row?.a ?? null;
  }

  async sp(tx: Tx, spId: string) {
    const [row] = await tx.select().from(schema.sp).where(eq(schema.sp.id, spId));
    return row;
  }

  async events(tx: Tx, spId: string): Promise<LifecycleEvent[]> {
    const rows = await tx.select().from(schema.spLifecycleEvent).where(eq(schema.spLifecycleEvent.spId, spId)).orderBy(schema.spLifecycleEvent.createdAt);
    return rows.map((e) =>
      e.kind === 'ACTIVITY'
        ? { kind: 'ACTIVITY', on: e.effectiveOn, activityType: e.activityType as 'PRIMARY', employedElsewhere: e.employedElsewhere }
        : ({ kind: e.kind, on: e.effectiveOn } as LifecycleEvent),
    );
  }

  /** Collected income per month, optionally only inside the SP's active window (income tax is not divided by days, 2.3a). */
  async monthlyIncome(tx: Tx, spId: string, year: number, window: { from: string | null; to: string | null }): Promise<Map<number, string>> {
    const r = await tx.execute(sql`
      SELECT extract(month FROM posted_at)::int AS month, coalesce(sum(total), 0)::numeric(14,2)::text AS total FROM income_entry
      WHERE sp_id = ${spId} AND year = ${year} AND status = 'ACTIVE'
        AND (${window.from}::date IS NULL OR posted_at >= ${window.from}::date) AND (${window.to}::date IS NULL OR posted_at <= ${window.to}::date)
      GROUP BY 1`);
    return new Map((r.rows as { month: number; total: string }[]).map((x) => [Number(x.month), x.total]));
  }

  /**
   * Tax regime of each month of the year: the state on the month's last day (R-26.1.3), from `sp_regime_period`, with
   * the SP's current regime for months no period covers.
   */
  async regimeByMonth(tx: Tx, spId: string, year: number): Promise<Map<number, 'SMALL_LUMP_SUM' | 'STANDARD'>> {
    const r = await tx.execute(sql`
      SELECT m AS month, coalesce(
        (SELECT p.tax_regime FROM sp_regime_period p
          WHERE p.sp_id = ${spId} AND p.valid_from <= (make_date(${year}::int, m, 1) + interval '1 month - 1 day')::date
            AND (p.valid_to IS NULL OR p.valid_to >= (make_date(${year}::int, m, 1) + interval '1 month - 1 day')::date)
          ORDER BY p.valid_from DESC LIMIT 1),
        (SELECT s.tax_regime FROM sp s WHERE s.id = ${spId})) AS regime
      FROM generate_series(1, 12) AS m`);
    return new Map((r.rows as { month: number; regime: string | null }[]).map((x) => [Number(x.month), x.regime === 'STANDARD' ? 'STANDARD' : 'SMALL_LUMP_SUM']));
  }

  async advances(tx: Tx, spId: string): Promise<TaxAdvance[]> {
    const rows = await tx.select().from(schema.spTaxAdvance).where(eq(schema.spTaxAdvance.spId, spId)).orderBy(schema.spTaxAdvance.validFromMonth);
    return rows.map((a) => ({ id: a.id, amount: Number(a.amount).toFixed(2), valid_from_month: a.validFromMonth, note: a.note, version: a.version }));
  }

  /** One row per SP and month: setting the same month again replaces its amount. */
  async upsertAdvance(tx: Tx, scope: Scope, v: { validFromMonth: string; amount: string; note: string | null }): Promise<void> {
    await tx
      .insert(schema.spTaxAdvance)
      .values({ firmId: scope.firmId, spId: scope.spId, amount: v.amount, validFromMonth: v.validFromMonth, note: v.note, createdBy: scope.actorId, updatedBy: scope.actorId })
      .onConflictDoUpdate({
        target: [schema.spTaxAdvance.spId, schema.spTaxAdvance.validFromMonth],
        set: { amount: v.amount, note: v.note, version: sql`${schema.spTaxAdvance.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId },
      });
  }

  async deleteAdvance(tx: Tx, spId: string, id: string): Promise<{ validFromMonth: string } | undefined> {
    const [row] = await tx.delete(schema.spTaxAdvance).where(and(eq(schema.spTaxAdvance.id, id), eq(schema.spTaxAdvance.spId, spId))).returning({ validFromMonth: schema.spTaxAdvance.validFromMonth });
    return row;
  }

  /**
   * The year-to-date figures of a bigger SP's estimate (business 26.4): KPR column 10 (collected income without PDV) and
   * KR column 14 (recognised expenses) through `to`.
   */
  async standardYtd(tx: Tx, spId: string, year: number, to: string, krSource: SQL): Promise<{ income: string; recognized: string }> {
    const r = await tx.execute(sql`
      SELECT
        (SELECT coalesce(sum(total - pdv), 0) FROM income_entry WHERE sp_id = ${spId} AND status = 'ACTIVE' AND year = ${year} AND posted_at <= ${to}::date)::numeric(14,2)::text AS income,
        (SELECT coalesce(sum(b.recognized), 0) FROM ${krSource} WHERE b.year = ${year} AND b.date <= ${to}::date)::numeric(14,2)::text AS recognized`);
    const row = r.rows[0] as { income: string; recognized: string };
    return { income: row.income, recognized: row.recognized };
  }

  /** Years the SP has bank lines or income in. */
  async activeYears(tx: Tx, spId: string): Promise<number[]> {
    const r = await tx.execute(sql`
      SELECT DISTINCT extract(year FROM l.posted_at)::int AS y FROM statement_line l WHERE l.sp_id = ${spId}
      UNION SELECT DISTINCT year FROM income_entry WHERE sp_id = ${spId} AND status = 'ACTIVE' ORDER BY 1`);
    return (r.rows as { y: number }[]).map((x) => Number(x.y));
  }

  async existing(tx: Tx, spId: string, year: number): Promise<ExistingObligation[]> {
    const rows = await tx.select().from(o).where(and(eq(o.spId, spId), eq(o.periodYear, year)));
    return rows.map((x) => ({
      id: x.id, kind: x.kind as TaxKind, month: x.periodMonth, amount: x.amount, calculatedAmount: x.calculatedAmount, creditApplied: x.creditApplied, paidAmount: x.paidAmount,
      frozen: x.frozen, breakdown: x.breakdown as Breakdown, version: x.version,
    }));
  }

  async insert(tx: Tx, scope: Scope, d: ObligationDraft): Promise<string> {
    const [row] = await tx.insert(o).values({
      firmId: scope.firmId, spId: scope.spId, kind: d.kind, periodYear: d.year, periodMonth: d.month, amount: d.amount, calculatedAmount: d.calculatedAmount,
      creditApplied: d.creditApplied, dueDate: d.dueDate, breakdown: d.breakdown, calculationSnapshot: d.snapshot, createdBy: scope.actorId, updatedBy: scope.actorId,
    }).returning({ id: o.id });
    return row!.id;
  }

  async update(tx: Tx, scope: Scope, id: string, v: Partial<{ amount: string; calculatedAmount: string; creditApplied: string; dueDate: string; breakdown: Breakdown; snapshot: Record<string, unknown> }>): Promise<void> {
    await tx.update(o).set({
      ...(v.amount !== undefined ? { amount: v.amount } : {}), ...(v.calculatedAmount !== undefined ? { calculatedAmount: v.calculatedAmount } : {}),
      ...(v.creditApplied !== undefined ? { creditApplied: v.creditApplied } : {}), ...(v.dueDate !== undefined ? { dueDate: v.dueDate } : {}),
      ...(v.breakdown ? { breakdown: v.breakdown } : {}), ...(v.snapshot ? { calculationSnapshot: v.snapshot } : {}),
      version: sql`${o.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId,
    }).where(and(eq(o.id, id), eq(o.spId, scope.spId)));
  }

  async addPayment(tx: Tx, scope: Scope, v: { obligationId: string; amount: string; paidOn: string; source: 'MANUAL' | 'STATEMENT'; statementLineId?: string | null; expenseId?: string | null }): Promise<string> {
    const [row] = await tx.insert(schema.taxObligationPayment).values({
      firmId: scope.firmId, spId: scope.spId, obligationId: v.obligationId, amount: v.amount, paidOn: v.paidOn, source: v.source,
      statementLineId: v.statementLineId ?? null, expenseId: v.expenseId ?? null, createdBy: scope.actorId, updatedBy: scope.actorId,
    }).returning({ id: schema.taxObligationPayment.id });
    return row!.id;
  }

  /** Locks an obligation of the SP for a payment change; undefined when it does not exist. */
  async lockObligation(tx: Tx, spId: string, id: string): Promise<{ year: number; month: number; kind: string } | undefined> {
    const r = await tx.execute(sql`SELECT period_year, period_month, kind FROM tax_obligation WHERE id = ${id} AND sp_id = ${spId} FOR UPDATE`);
    const row = r.rows[0] as { period_year: number; period_month: number; kind: string } | undefined;
    return row ? { year: Number(row.period_year), month: Number(row.period_month), kind: row.kind } : undefined;
  }

  async relinkPayment(tx: Tx, scope: Scope, id: string, v: { source: 'MANUAL' | 'STATEMENT'; paidOn: string; statementLineId: string | null }): Promise<void> {
    await tx.update(schema.taxObligationPayment)
      .set({ source: v.source, paidOn: v.paidOn, statementLineId: v.statementLineId, version: sql`${schema.taxObligationPayment.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(schema.taxObligationPayment.id, id), eq(schema.taxObligationPayment.spId, scope.spId)));
  }

  async expenseDate(tx: Tx, id: string): Promise<string | null> {
    const [row] = await tx.select({ d: schema.expense.date }).from(schema.expense).where(eq(schema.expense.id, id));
    return row?.d ?? null;
  }

  /** Moves the expense of a payment to the bank date and line (a claim), or back (its undo). */
  async relinkExpense(tx: Tx, scope: Scope, id: string, v: { date: string; statementLineId: string | null; source: 'MANUAL' | 'STATEMENT' }): Promise<void> {
    await tx.update(schema.expense)
      .set({ date: v.date, statementLineId: v.statementLineId, source: v.source, version: sql`${schema.expense.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(schema.expense.id, id), eq(schema.expense.spId, scope.spId)));
  }

  async removePayment(tx: Tx, id: string): Promise<void> {
    await tx.delete(schema.taxObligationPayment).where(eq(schema.taxObligationPayment.id, id));
  }

  /** Recomputes the paid sum and the freeze from the payments, and bumps the version (optimistic concurrency). */
  async refreshPaid(tx: Tx, scope: Scope, id: string): Promise<void> {
    await tx.execute(sql`
      UPDATE tax_obligation SET
        paid_amount = coalesce((SELECT sum(amount) FROM tax_obligation_payment WHERE obligation_id = ${id}), 0),
        frozen = EXISTS (SELECT 1 FROM tax_obligation_payment WHERE obligation_id = ${id}),
        version = version + 1, updated_at = now(), updated_by = ${scope.actorId}
      WHERE id = ${id} AND sp_id = ${scope.spId}`);
  }

  /** The "Porezi i doprinosi" expense of a payment (business 15.3); dated on the payment date. */
  async insertExpense(tx: Tx, scope: Scope, v: { date: string; title: string; amount: string; klass: 'CONTRIBUTION_PAYMENT' | 'INCOME_TAX_PAYMENT'; obligationId: string }): Promise<string> {
    const [row] = await tx.insert(schema.expense).values({
      firmId: scope.firmId, spId: scope.spId, date: v.date, title: v.title, amount: v.amount, currency: 'BAM', amountBam: v.amount,
      systemCategory: 'SYS_TAXES', class: v.klass, source: 'MANUAL', obligationIds: [v.obligationId], createdBy: scope.actorId, updatedBy: scope.actorId,
    }).returning({ id: schema.expense.id });
    return row!.id;
  }

  async removeExpense(tx: Tx, id: string): Promise<void> {
    await tx.delete(schema.expense).where(inArray(schema.expense.id, [id]));
  }

  /** A fingerprint of the numbers a form is built from; a later difference means "changed after download". */
  async sourceHash(tx: Tx, id: string): Promise<string> {
    const r = await tx.execute(sql`SELECT md5(amount::text || '|' || breakdown::text) AS h FROM tax_obligation WHERE id = ${id}`);
    return String((r.rows[0] as { h: string }).h);
  }

  async years(tx: Tx, spId: string): Promise<number[]> {
    const r = await tx.execute(sql`SELECT DISTINCT period_year FROM tax_obligation WHERE sp_id = ${spId} ORDER BY 1 DESC`);
    return (r.rows as { period_year: number }[]).map((x) => Number(x.period_year));
  }

  /** Summary numbers of one year, computed with the same state expression as the list. */
  async summary(tx: Tx, spId: string, year: number, c: Clock, kind?: string) {
    const ofKind = kind ? sql` AND o.kind = ${kind}` : sql``;
    const r = await tx.execute(sql`
      SELECT
        coalesce(sum(CASE WHEN st IN ('LATE','DUE_SOON') THEN amount - paid_amount END), 0)::numeric(14,2)::text AS owed_now,
        coalesce(sum(paid_amount), 0)::numeric(14,2)::text AS paid,
        coalesce(sum(amount), 0)::numeric(14,2)::text AS total,
        count(*)::int AS count
      FROM (SELECT o.amount, o.paid_amount, ${stateExpr(c)} AS st FROM tax_obligation o WHERE o.sp_id = ${spId} AND o.period_year = ${year}${ofKind}) s`);
    const next = await tx.execute(sql`
      SELECT o.due_date::text AS due_date, greatest(o.amount - o.paid_amount, 0)::text AS amount, o.kind FROM tax_obligation o
      WHERE o.sp_id = ${spId} AND o.amount > 0 AND o.paid_amount < o.amount - 0.01 AND o.due_date >= ${c.today}::date${ofKind}
      ORDER BY o.due_date, o.kind LIMIT 1`);
    return { totals: r.rows[0] as Raw, next: next.rows[0] as Raw | undefined };
  }
}
