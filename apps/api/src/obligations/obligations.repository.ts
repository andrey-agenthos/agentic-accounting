import { Injectable } from '@nestjs/common';
import { and, eq, schema, sql, type Tx } from '@sp/db';
import type { FeeScheduleItem, ObligationKind, ObligationRow, ObligationStatus } from '@sp/contracts';
import { daysBetween } from './months';

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
export type Scope = { firmId: string; actorId: string | null };

export function toObligationRow(r: Raw, today: string): ObligationRow {
  const status = r['status'] as ObligationStatus;
  const open = status === 'OPEN' || status === 'PAID_PARTLY';
  const due = String(r['due_date']);
  return {
    id: String(r['id']), period: String(r['period']), kind: r['kind'] as ObligationKind, amount: String(r['amount']), paid_amount: String(r['paid_amount']),
    remaining: open ? (Math.round((Number(r['amount']) - Number(r['paid_amount'])) * 100) / 100).toFixed(2) : '0.00',
    status, due_date: due, paid_on: str(r['paid_on']), paid_via: str(r['paid_via']) as ObligationRow['paid_via'], waived_reason: str(r['waived_reason']),
    days_late: open ? Math.max(0, daysBetween(due, today)) : 0, version: Number(r['version']),
  };
}

const COLS = sql`id, period, kind, amount, paid_amount, status, due_date::text AS due_date, paid_on::text AS paid_on, paid_via, waived_reason, version`;

/** The only place that touches the obligation, fee and email tables for the generation and payment paths (tech spec 02 §2.1). */
@Injectable()
export class ObligationsRepository {
  async list(tx: Tx, spId: string, today: string, month?: string): Promise<ObligationRow[]> {
    const where = month ? sql`AND period = ${month}` : sql``;
    const r = await tx.execute(sql`SELECT ${COLS} FROM obligation WHERE sp_id = ${spId} ${where} ORDER BY period DESC, array_position(ARRAY['CONTRIBUTIONS','INCOME_TAX','VAT','SERVICE_FEE']::text[], kind)`);
    return (r.rows as Raw[]).map((x) => toObligationRow(x, today));
  }

  async find(tx: Tx, spId: string, id: string, today: string): Promise<ObligationRow | undefined> {
    const r = await tx.execute(sql`SELECT ${COLS} FROM obligation WHERE sp_id = ${spId} AND id = ${id}`);
    return r.rows[0] ? toObligationRow(r.rows[0] as Raw, today) : undefined;
  }

  /** Idempotent on (sp, period, kind). Returns what happened so the job can count. */
  async upsert(tx: Tx, scope: Scope, v: { spId: string; period: string; kind: ObligationKind; amount: string; dueDate: string }): Promise<'created' | 'updated' | 'unchanged'> {
    const existing = await tx.execute(sql`SELECT id, amount, status FROM obligation WHERE sp_id = ${v.spId} AND period = ${v.period} AND kind = ${v.kind} FOR UPDATE`);
    const row = existing.rows[0] as { id: string; amount: string; status: string } | undefined;
    if (!row) {
      await tx.insert(schema.obligation).values({ firmId: scope.firmId, spId: v.spId, period: v.period, kind: v.kind, amount: v.amount, dueDate: v.dueDate, createdBy: scope.actorId, updatedBy: scope.actorId });
      return 'created';
    }
    // Paid and waived charges are history; open and partly paid ones follow the book (business 24.4).
    if ((row.status !== 'OPEN' && row.status !== 'PAID_PARTLY') || Number(row.amount) === Number(v.amount)) return 'unchanged';
    await tx.execute(sql`UPDATE obligation SET amount = ${v.amount}, version = version + 1, updated_at = now(), updated_by = ${scope.actorId}
      WHERE id = ${row.id}`);
    return 'updated';
  }

  /** Obligations of the SP that disappeared from the calculation (amount now 0) and are still untouched. */
  async dropUntouched(tx: Tx, spId: string, period: string, kinds: ObligationKind[]): Promise<number> {
    if (kinds.length === 0) return 0;
    const r = await tx.execute(sql`DELETE FROM obligation WHERE sp_id = ${spId} AND period = ${period} AND status = 'OPEN' AND paid_amount = 0
      AND kind IN (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})`);
    return r.rowCount ?? 0;
  }

  async pay(tx: Tx, scope: Scope, spId: string, id: string, expectedVersion: number, v: { paidAmount: string; status: ObligationStatus; paidOn: string; via: 'MANUAL' | 'STATEMENT'; lineId?: string | null }): Promise<boolean> {
    const rows = await tx.update(schema.obligation)
      .set({ paidAmount: v.paidAmount, status: v.status, paidOn: v.paidOn, paidVia: v.via, statementLineId: v.lineId ?? null, version: sql`${schema.obligation.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(schema.obligation.id, id), eq(schema.obligation.spId, spId), eq(schema.obligation.version, expectedVersion)))
      .returning({ id: schema.obligation.id });
    return rows.length === 1;
  }

  /** Back to OPEN with nothing paid; only a manual payment (`paid_via = MANUAL`) is undone here. */
  async unpay(tx: Tx, scope: Scope, spId: string, id: string, expectedVersion: number): Promise<boolean> {
    const rows = await tx.update(schema.obligation)
      .set({ paidAmount: '0.00', status: 'OPEN', paidOn: null, paidVia: null, statementLineId: null, version: sql`${schema.obligation.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(schema.obligation.id, id), eq(schema.obligation.spId, spId), eq(schema.obligation.version, expectedVersion), eq(schema.obligation.paidVia, 'MANUAL')))
      .returning({ id: schema.obligation.id });
    return rows.length === 1;
  }

  async waive(tx: Tx, scope: Scope, spId: string, id: string, expectedVersion: number, reason: string): Promise<boolean> {
    const rows = await tx.update(schema.obligation)
      .set({ status: 'WAIVED', waivedReason: reason, version: sql`${schema.obligation.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(schema.obligation.id, id), eq(schema.obligation.spId, spId), eq(schema.obligation.version, expectedVersion)))
      .returning({ id: schema.obligation.id });
    return rows.length === 1;
  }

  /* ---- payment history (business 29, tech 16.2): written for SERVICE_FEE only ---- */
  async addPayment(tx: Tx, scope: Scope, v: { spId: string; obligationId: string; amount: string; paidOn: string; source: 'MANUAL' | 'STATEMENT'; lineId?: string | null; note?: string | null; allocationId?: string | null }): Promise<void> {
    await tx.insert(schema.obligationPayment).values({
      firmId: scope.firmId, spId: v.spId, obligationId: v.obligationId, amount: v.amount, paidOn: v.paidOn, source: v.source,
      statementLineId: v.lineId ?? null, note: v.note ?? null, allocationId: v.allocationId ?? null, createdBy: scope.actorId, updatedBy: scope.actorId,
    });
  }

  /** Removes the manual payments of a charge, or the payments one bank line made; returns the charges touched. */
  async deletePayments(tx: Tx, spId: string, where: { obligationId: string; source: 'MANUAL' } | { lineId: string }): Promise<string[]> {
    const cond = 'lineId' in where ? sql`statement_line_id = ${where.lineId}` : sql`obligation_id = ${where.obligationId} AND source = ${where.source}`;
    const r = await tx.execute(sql`DELETE FROM obligation_payment WHERE sp_id = ${spId} AND ${cond} RETURNING obligation_id`);
    return [...new Set((r.rows as { obligation_id: string }[]).map((x) => x.obligation_id))];
  }

  /**
   * The paid state of a charge from its payment rows: the sum, the status (a waived charge stays waived) and the latest
   * payment as `paid_on` / `paid_via` / `statement_line_id`. Every fee write path ends here, so the cache cannot drift.
   */
  async recomputeFromPayments(tx: Tx, scope: Scope, obligationId: string): Promise<void> {
    await tx.execute(sql`
      UPDATE obligation o SET
        paid_amount = p.total,
        status = CASE WHEN o.status = 'WAIVED' THEN 'WAIVED' WHEN p.total >= o.amount THEN 'PAID' WHEN p.total > 0 THEN 'PAID_PARTLY' ELSE 'OPEN' END,
        paid_on = l.paid_on, paid_via = l.source, statement_line_id = l.statement_line_id,
        version = o.version + 1, updated_at = now(), updated_by = ${scope.actorId}::uuid
      FROM (SELECT coalesce(sum(amount), 0)::numeric(14,2) AS total FROM obligation_payment WHERE obligation_id = ${obligationId}) p
      LEFT JOIN LATERAL (SELECT paid_on, source, statement_line_id FROM obligation_payment WHERE obligation_id = ${obligationId}
        ORDER BY paid_on DESC, created_at DESC LIMIT 1) l ON TRUE
      WHERE o.id = ${obligationId}`);
  }

  /* ---- fee schedule ---- */
  async schedule(tx: Tx, spId: string): Promise<FeeScheduleItem[]> {
    const r = await tx.execute(sql`SELECT id, amount, valid_from_month, valid_to_month FROM fee_schedule WHERE sp_id = ${spId} ORDER BY valid_from_month DESC`);
    return (r.rows as Raw[]).map((x) => ({ id: String(x['id']), amount: String(x['amount']), valid_from_month: String(x['valid_from_month']), valid_to_month: str(x['valid_to_month']) }));
  }

  /** The charge of a month: the schedule row valid for it, else the monthly fee of onboarding (business 5.3, 8.1). */
  async feeFor(tx: Tx, spId: string, month: string): Promise<string | null> {
    const r = await tx.execute(sql`SELECT amount FROM fee_schedule WHERE sp_id = ${spId} AND valid_from_month <= ${month} AND (valid_to_month IS NULL OR valid_to_month >= ${month})
      ORDER BY valid_from_month DESC LIMIT 1`);
    if (r.rows[0]) return String((r.rows[0] as { amount: string }).amount);
    const has = await tx.execute(sql`SELECT 1 FROM fee_schedule WHERE sp_id = ${spId} LIMIT 1`);
    if (has.rows[0]) return null;
    const o = await tx.execute(sql`SELECT monthly_fee FROM sp WHERE id = ${spId}`);
    return str((o.rows[0] as { monthly_fee: string | null } | undefined)?.monthly_fee);
  }

  async setSchedule(tx: Tx, scope: Scope, spId: string, amount: string, from: string): Promise<void> {
    // A later row would overlap: it is replaced; the row before it is closed the month before.
    await tx.execute(sql`DELETE FROM fee_schedule WHERE sp_id = ${spId} AND valid_from_month >= ${from}`);
    await tx.execute(sql`UPDATE fee_schedule SET valid_to_month = to_char((${from}||'-01')::date - interval '1 month', 'YYYY-MM'), version = version + 1, updated_at = now()
      WHERE sp_id = ${spId} AND valid_from_month < ${from} AND (valid_to_month IS NULL OR valid_to_month >= ${from})`);
    await tx.insert(schema.feeSchedule).values({ firmId: scope.firmId, spId, amount, validFromMonth: from, createdBy: scope.actorId, updatedBy: scope.actorId });
  }

  /** SPs charged in a month: ACTIVE and PAUSED, never DRAFT or closed (business 8.1, Q-FE-02). */
  async chargeableSps(tx: Tx): Promise<{ id: string; name: string }[]> {
    const r = await tx.execute(sql`SELECT id, name FROM sp WHERE status IN ('ACTIVE','PAUSED') ORDER BY name`);
    return r.rows as { id: string; name: string }[];
  }

  async feeReport(tx: Tx, month: string, viewerUserId: string | null) {
    const scope = viewerUserId ? sql`AND sp.id IN (SELECT sp_id FROM sp_assignment WHERE user_id = ${viewerUserId})` : sql``;
    const r = await tx.execute(sql`
      SELECT sp.id AS sp_id, sp.name AS sp_name, o.amount AS charged, o.paid_amount AS paid, o.status,
        (CASE WHEN o.status IN ('OPEN','PAID_PARTLY') THEN o.amount - o.paid_amount ELSE 0 END)::numeric(14,2) AS open
      FROM obligation o JOIN sp ON sp.id = o.sp_id WHERE o.period = ${month} AND o.kind = 'SERVICE_FEE' ${scope} ORDER BY sp.name`);
    return r.rows as Raw[];
  }
}
