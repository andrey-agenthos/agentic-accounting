import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AppError, type FeeScheduleItem, type ObligationKind, type ObligationRow, type ObligationStatus,
} from '@sp/contracts';
import { sql, type Database, type Tx } from '@sp/db';
import { translate, type MessageKey } from '@sp/messages';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { DATABASE } from '../platform/tokens';
import { NotificationsService } from '../notifications/notifications.service';
import { addMoney, compareMoney } from '@sp/domain';
import { addDays, dueDate, previousMonth, todayIso } from './months';
import { ObligationsRepository, type Scope } from './obligations.repository';
import { OBLIGATION_SETTINGS, TAX_CALCULATOR, type ObligationSettingsProvider, type TaxCalculator } from './ports';

/** The paid state of a monthly overview row. */
export type RowState = { paid_amount: string; status: string; paid_on: string | null; paid_via: string | null; statement_line_id: string | null };
/** What a bank line changed on a monthly overview row: the row, and its state before any bank line. */
export type MirrorState = { obligationId: string; original: RowState };
const statusOf = (paid: string, amount: string): ObligationStatus => (Number(paid) >= Number(amount) - 0.01 ? 'PAID' : Number(paid) > 0 ? 'PAID_PARTLY' : 'OPEN');

export type GenerateResult = { created: number; updated: number; sps: number; changedAfterEmail: { spId: string; spName: string }[] };

/** Obligations: monthly generation, payment, waiving, the dated service fee (business 8.1, 15). */
@Injectable()
export class ObligationsService {
  private readonly log = new Logger('Obligations');

  constructor(
    @Inject(ObligationsRepository) private readonly repo: ObligationsRepository,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(TAX_CALCULATOR) private readonly tax: TaxCalculator,
    @Inject(OBLIGATION_SETTINGS) private readonly settings: ObligationSettingsProvider,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  list(ctx: ScopedContext, spId: string, month?: string): Promise<{ items: ObligationRow[] }> {
    return this.repo.list(ctx.tx, spId, todayIso(), month).then((items) => ({ items }));
  }

  /** Creates or refreshes the obligations of `month` for every chargeable SP of the firm in `tx`. Idempotent. */
  async generate(tx: Tx, scope: Scope, month: string, only?: string[]): Promise<GenerateResult> {
    const cfg = await this.settings.forFirm(tx, scope.firmId);
    const result: GenerateResult = { created: 0, updated: 0, sps: 0, changedAfterEmail: [] };
    const sps = (await this.repo.chargeableSps(tx)).filter((s) => !only || only.includes(s.id));
    for (const sp of sps) {
      const figures = await this.tax.calculate(tx, { spId: sp.id, month });
      const fee = await this.repo.feeFor(tx, sp.id, month);
      const wanted: { kind: ObligationKind; amount: string; due: string }[] = [
        { kind: 'INCOME_TAX', amount: figures.incomeTax, due: dueDate(month, cfg.taxDueDay) },
        { kind: 'CONTRIBUTIONS', amount: figures.contributions, due: dueDate(month, cfg.contributionsDueDay) },
        { kind: 'VAT', amount: figures.vat, due: dueDate(month, cfg.vatDueDay) },
        { kind: 'SERVICE_FEE', amount: fee ?? '0.00', due: dueDate(month, cfg.feeDueDay) },
      ];
      let changed = false;
      const gone: ObligationKind[] = [];
      for (const w of wanted) {
        if (Number(w.amount) <= 0) { gone.push(w.kind); continue; }
        const r = await this.repo.upsert(tx, scope, { spId: sp.id, period: month, kind: w.kind, amount: w.amount, dueDate: w.due });
        if (r === 'created') result.created++;
        if (r === 'updated') { result.updated++; changed = true; }
      }
      if ((await this.repo.dropUntouched(tx, sp.id, month, gone)) > 0) changed = true;
      if (changed && (await this.sentFor(tx, sp.id, month))) result.changedAfterEmail.push({ spId: sp.id, spName: sp.name });
      result.sps++;
    }
    return result;
  }

  private async sentFor(tx: Tx, spId: string, month: string): Promise<boolean> {
    const r = await tx.execute(sql`SELECT 1 FROM obligation_email WHERE sp_id = ${spId} AND period = ${month} AND status = 'SENT' LIMIT 1`);
    return r.rows.length > 0;
  }

  /** The `obligations.generate` operation: the accountant or owner recalculates a month on demand. */
  async generateForRequest(ctx: ScopedContext, month: string, spIds?: string[]): Promise<{ month: string; created: number; updated: number; sps: number }> {
    // Business 8.6: the chosen entrepreneurs the member can see; the others are skipped, not an error.
    const visible = await this.visibleSpIds(ctx);
    const only = spIds ? (visible ? spIds.filter((id) => visible.includes(id)) : spIds) : visible;
    const r = await this.generate(ctx.tx, { firmId: ctx.firmId, actorId: ctx.user.id }, month, only);
    await recordAudit(ctx.tx, ctx, { action: 'obligations.generated', entity: 'obligation', entityId: ctx.firmId, after: { month, created: r.created, updated: r.updated } });
    ctx.afterCommit(() => this.notifyChanged(ctx.firmId, month, r));
    return { month, created: r.created, updated: r.updated, sps: r.sps };
  }

  /** ACCOUNTANT: assigned SPs only; OWNER: all (undefined). */
  async visibleSpIds(ctx: ScopedContext): Promise<string[] | undefined> {
    if (ctx.role !== 'ACCOUNTANT') return undefined;
    const r = await ctx.tx.execute(sql`SELECT sp_id FROM sp_assignment WHERE user_id = ${ctx.user.id}`);
    return (r.rows as { sp_id: string }[]).map((x) => x.sp_id);
  }

  /** Day 1 of M+1 (business 24.1): for every firm, the previous month. Failures of one firm never stop the others. */
  async runMonthly(month: string = previousMonth()): Promise<number> {
    const firms = await this.db.runCrossFirm('obligations: list firms', async (tx) => (await tx.execute(sql`SELECT id FROM firm`)).rows as { id: string }[]);
    let n = 0;
    for (const f of firms) {
      try {
        const r = await this.db.runInScope({ firmId: f.id, actor: { type: 'system', id: null } }, (tx) => this.generate(tx, { firmId: f.id, actorId: null }, month));
        await this.notifyChanged(f.id, month, r);
        if (r.sps > 0) await this.notifications.emit({ firmId: f.id, type: 'obligations_ready', dedupeKey: `obligations_ready:${month}`, params: { month }, actionUrl: `/monthly-obligations?month=${month}` });
        n += r.created;
      } catch (err) {
        this.log.error(`obligations for firm ${f.id} failed: ${err instanceof Error ? err.stack : String(err)}`);
      }
    }
    return n;
  }

  private async notifyChanged(firmId: string, month: string, r: GenerateResult): Promise<void> {
    for (const c of r.changedAfterEmail) {
      await this.notifications.emit({ firmId, spId: c.spId, type: 'obligation_changed_after_email', dedupeKey: `obl_changed:${c.spId}:${month}`, params: { obligation: `${c.spName} · ${month}` }, actionUrl: `/monthly-obligations?month=${month}` });
    }
  }

  async markPaid(ctx: ScopedContext, spId: string, id: string, input: { paid_on: string; amount?: string | undefined; expected_version: number }, extra?: { note: string | null; allocationId: string }): Promise<ObligationRow> {
    const today = todayIso();
    const row = await this.repo.find(ctx.tx, spId, id, today);
    if (!row) throw new AppError('NOT_FOUND');
    if (row.status !== 'OPEN' && row.status !== 'PAID_PARTLY') throw new AppError('INVALID_STATE');
    const amount = input.amount ?? row.remaining;
    if (Number(amount) <= 0 || Number(amount) > Number(row.remaining)) throw new AppError('VALIDATION_FAILED', undefined, { amount: 'invoice_form.err_price' });
    const paid = addMoney(row.paid_amount, amount);
    const status: ObligationStatus = compareMoney(paid, row.amount) >= 0 ? 'PAID' : 'PAID_PARTLY';
    const scope = { firmId: ctx.firmId, actorId: ctx.user.id };
    const ok = await this.repo.pay(ctx.tx, scope, spId, id, input.expected_version, { paidAmount: paid, status, paidOn: input.paid_on, via: 'MANUAL' });
    if (!ok) throw new AppError('VERSION_CONFLICT');
    if (row.kind === 'SERVICE_FEE') {
      await this.repo.addPayment(ctx.tx, scope, { spId, obligationId: id, amount: addMoney(amount), paidOn: input.paid_on, source: 'MANUAL', note: extra?.note ?? null, allocationId: extra?.allocationId ?? null });
      await this.repo.recomputeFromPayments(ctx.tx, scope, id);
    }
    await recordAudit(ctx.tx, ctx, { action: 'obligation.paid', entity: 'obligation', entityId: id, spId, before: { status: row.status, paid_amount: row.paid_amount }, after: { status, paid_amount: paid, via: 'MANUAL' } });
    return (await this.repo.find(ctx.tx, spId, id, today))!;
  }

  /** Undoes a manual payment (paid or partly paid); the charge is OPEN again. A statement-matched payment is refused. */
  async unmarkPaid(ctx: ScopedContext, spId: string, id: string, expectedVersion: number): Promise<ObligationRow> {
    const today = todayIso();
    const row = await this.repo.find(ctx.tx, spId, id, today);
    if (!row) throw new AppError('NOT_FOUND');
    if ((row.status !== 'PAID' && row.status !== 'PAID_PARTLY') || row.paid_via !== 'MANUAL') throw new AppError('INVALID_STATE');
    const scope = { firmId: ctx.firmId, actorId: ctx.user.id };
    if (!(await this.repo.unpay(ctx.tx, scope, spId, id, expectedVersion))) throw new AppError('VERSION_CONFLICT');
    // A fee keeps what bank lines paid: only the manual rows go, and the charge follows the rows left (tech 16.2).
    if (row.kind === 'SERVICE_FEE') {
      await this.repo.deletePayments(ctx.tx, spId, { obligationId: id, source: 'MANUAL' });
      await this.repo.recomputeFromPayments(ctx.tx, scope, id);
    }
    await recordAudit(ctx.tx, ctx, { action: 'obligation.unpaid', entity: 'obligation', entityId: id, spId, before: { status: row.status, paid_amount: row.paid_amount, paid_on: row.paid_on }, after: { status: 'OPEN', paid_amount: '0.00' } });
    return (await this.repo.find(ctx.tx, spId, id, today))!;
  }

  /**
   * Seam for the matching slice (business 12.3.2, 15.3): the monthly overview row of a contribution or income-tax
   * month follows its tax obligation after a bank line paid it. `paid` is what the tax obligation has received; a
   * larger manual mark on the row is kept. Returns the row as it was before any bank line touched it, for undo.
   */
  async mirrorLinePayment(tx: Tx, scope: Scope, v: { spId: string; kind: 'CONTRIBUTIONS' | 'INCOME_TAX'; period: string; paid: string; paidOn: string; lineId: string }): Promise<MirrorState | undefined> {
    const row = await this.lockRow(tx, v.spId, v.period, v.kind);
    if (!row || row.status === 'WAIVED') return undefined;
    const before: RowState = { paid_amount: row.paid_amount, status: row.status, paid_on: row.paid_on, paid_via: row.paid_via, statement_line_id: row.statement_line_id };
    // A row already paid by an earlier line remembers what it was before that line; that is what a full undo restores.
    const original = row.paid_via === 'STATEMENT' && row.statement_line_id ? (await this.originalOf(tx, row.statement_line_id, row.id)) ?? before : before;
    const kept = row.paid_via === 'MANUAL' && Number(row.paid_amount) > Number(v.paid) ? row.paid_amount : v.paid;
    await this.setRow(tx, scope, row.id, { paid_amount: kept, status: statusOf(kept, row.amount), paid_on: v.paidOn, paid_via: 'STATEMENT', statement_line_id: v.lineId });
    return { obligationId: row.id, original };
  }

  /** Undo of `mirrorLinePayment`: the row follows what its tax obligation still has from the bank, else it is restored. */
  async unmirrorLinePayment(tx: Tx, scope: Scope, v: { spId: string; mirror: MirrorState; paid: string; lastStatement: { paidOn: string; lineId: string } | null }): Promise<void> {
    const r = await tx.execute(sql`SELECT id, amount::text AS amount, status FROM obligation WHERE id = ${v.mirror.obligationId} AND sp_id = ${v.spId} FOR UPDATE`);
    const row = r.rows[0] as { id: string; amount: string; status: string } | undefined;
    if (!row || row.status === 'WAIVED') return;
    if (v.lastStatement && Number(v.paid) > 0) {
      await this.setRow(tx, scope, row.id, { paid_amount: v.paid, status: statusOf(v.paid, row.amount), paid_on: v.lastStatement.paidOn, paid_via: 'STATEMENT', statement_line_id: v.lastStatement.lineId });
    } else {
      await this.setRow(tx, scope, row.id, v.mirror.original);
    }
  }

  private async lockRow(tx: Tx, spId: string, period: string, kind: string) {
    const r = await tx.execute(sql`SELECT id, amount::text AS amount, paid_amount::text AS paid_amount, status, paid_on::text AS paid_on, paid_via, statement_line_id
      FROM obligation WHERE sp_id = ${spId} AND period = ${period} AND kind = ${kind} FOR UPDATE`);
    return r.rows[0] as ({ id: string; amount: string } & RowState) | undefined;
  }
  private async originalOf(tx: Tx, lineId: string, obligationId: string): Promise<RowState | undefined> {
    const r = await tx.execute(sql`SELECT details->'mirror'->'original' AS original FROM match_effect
      WHERE line_id = ${lineId} AND details->'mirror'->>'obligationId' = ${obligationId} LIMIT 1`);
    return (r.rows[0] as { original: RowState | null } | undefined)?.original ?? undefined;
  }
  private async setRow(tx: Tx, scope: Scope, id: string, s: RowState): Promise<void> {
    await tx.execute(sql`UPDATE obligation SET paid_amount = ${s.paid_amount}::numeric, status = ${s.status}, paid_on = ${s.paid_on}::date, paid_via = ${s.paid_via},
      statement_line_id = ${s.statement_line_id}::uuid, version = version + 1, updated_at = now(), updated_by = ${scope.actorId}::uuid WHERE id = ${id}`);
  }

  /** Seam for the matching slice (business 8.1, AC-8.5): a bank line paid a charge. Idempotent per line. */
  async recordStatementPayment(tx: Tx, scope: Scope, v: { spId: string; kind: ObligationKind; period: string; amount: string; paidOn: string; lineId: string }): Promise<boolean> {
    const r = await tx.execute(sql`SELECT id, amount, paid_amount, status, version, statement_line_id FROM obligation WHERE sp_id = ${v.spId} AND period = ${v.period} AND kind = ${v.kind} FOR UPDATE`);
    const row = r.rows[0] as { id: string; amount: string; paid_amount: string; status: string; version: number; statement_line_id: string | null } | undefined;
    if (!row || (row.status !== 'OPEN' && row.status !== 'PAID_PARTLY') || row.statement_line_id === v.lineId) return false;
    const paid = addMoney(row.paid_amount, v.amount);
    const ok = await this.repo.pay(tx, scope, v.spId, row.id, Number(row.version), { paidAmount: paid, status: compareMoney(paid, row.amount) >= 0 ? 'PAID' : 'PAID_PARTLY', paidOn: v.paidOn, via: 'STATEMENT', lineId: v.lineId });
    if (ok && v.kind === 'SERVICE_FEE') {
      await this.repo.addPayment(tx, scope, { spId: v.spId, obligationId: row.id, amount: addMoney(v.amount), paidOn: v.paidOn, source: 'STATEMENT', lineId: v.lineId });
      await this.repo.recomputeFromPayments(tx, scope, row.id);
    }
    return ok;
  }

  /** Undo of `recordStatementPayment` for a fee (the seam OUT-C8 will call, business 12.3.5): the charges follow the rows left. */
  async releaseStatementPayment(tx: Tx, scope: Scope, v: { spId: string; lineId: string }): Promise<void> {
    for (const id of await this.repo.deletePayments(tx, v.spId, { lineId: v.lineId })) await this.repo.recomputeFromPayments(tx, scope, id);
  }

  async waive(ctx: ScopedContext, spId: string, id: string, input: { reason: string; expected_version: number }): Promise<ObligationRow> {
    const today = todayIso();
    const row = await this.repo.find(ctx.tx, spId, id, today);
    if (!row) throw new AppError('NOT_FOUND');
    if (row.status !== 'OPEN' && row.status !== 'PAID_PARTLY') throw new AppError('INVALID_STATE');
    if (!(await this.repo.waive(ctx.tx, { firmId: ctx.firmId, actorId: ctx.user.id }, spId, id, input.expected_version, input.reason))) throw new AppError('VERSION_CONFLICT');
    await recordAudit(ctx.tx, ctx, { action: 'obligation.waived', entity: 'obligation', entityId: id, spId, before: { status: row.status }, after: { status: 'WAIVED', reason: input.reason } });
    return (await this.repo.find(ctx.tx, spId, id, today))!;
  }

  /* ---------------- fee ---------------- */

  schedule(ctx: ScopedContext, spId: string): Promise<{ items: FeeScheduleItem[] }> {
    return this.repo.schedule(ctx.tx, spId).then((items) => ({ items }));
  }

  async setSchedule(ctx: ScopedContext, spId: string, input: { amount: string; valid_from_month: string }): Promise<{ items: FeeScheduleItem[] }> {
    await this.repo.setSchedule(ctx.tx, { firmId: ctx.firmId, actorId: ctx.user.id }, spId, input.amount, input.valid_from_month);
    await recordAudit(ctx.tx, ctx, { action: 'fee_schedule.changed', entity: 'sp', entityId: spId, spId, after: input });
    return this.schedule(ctx, spId);
  }

  async feeReport(ctx: ScopedContext, month: string) {
    const rows = await this.repo.feeReport(ctx.tx, month, ctx.role === 'ACCOUNTANT' ? ctx.user.id : null);
    const items = rows.map((r) => ({
      sp_id: String(r['sp_id']), sp_name: String(r['sp_name']), charged: String(r['charged']), paid: String(r['paid']), open: String(r['open']),
      status: String(r['status']) as ObligationStatus,
    }));
    const sum = (k: 'charged' | 'paid' | 'open') => items.reduce((a, i) => (Math.round((Number(a) + Number(i[k])) * 100) / 100), 0).toFixed(2);
    return { month, items, charged: sum('charged'), paid: sum('paid'), open: sum('open') };
  }

  /** 08:00 job: charges that are due soon or late (business 18.2). One notification per charge and kind of reminder. */
  async runReminders(today: string = todayIso()): Promise<number> {
    const firms = await this.db.runCrossFirm('obligations: list firms', async (tx) => (await tx.execute(sql`SELECT id FROM firm`)).rows as { id: string }[]);
    let n = 0;
    for (const f of firms) {
      const rows = await this.db.runInScope({ firmId: f.id, actor: { type: 'system', id: null } }, async (tx) =>
        (await tx.execute(sql`SELECT o.id, o.sp_id, o.kind, o.period, o.due_date::text AS due, sp.name AS sp_name, o.due_date < ${today}::date AS late
          FROM obligation o JOIN sp ON sp.id = o.sp_id
          WHERE o.status IN ('OPEN','PAID_PARTLY') AND o.due_date <= ${addDays(today, 3)}::date AND sp.status IN ('ACTIVE','PAUSED')`)).rows as
          { id: string; sp_id: string; kind: ObligationKind; period: string; due: string; sp_name: string; late: boolean }[]);
      for (const o of rows) {
        const label = `${translate('ba', `obligation.kind.${o.kind}` as MessageKey)} ${o.period} · ${o.sp_name}`;
        await this.notifications.emit({
          firmId: f.id, spId: o.sp_id, type: o.late ? 'obligation_late' : 'obligation_due_soon', dedupeKey: `${o.late ? 'obl_late' : 'obl_due'}:${o.id}`,
          params: { obligation: label, due: o.due }, dueDate: o.due, actionUrl: `/overview?month=${o.period}`,
        });
        n++;
      }
    }
    return n;
  }
}
