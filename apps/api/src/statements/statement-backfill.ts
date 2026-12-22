import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type Database, type Tx } from '@sp/db';
import { subMoney } from '@sp/domain';
import { NotificationsService } from '../notifications/notifications.service';
import { DATABASE } from '../platform/tokens';
import { TaxesService } from '../taxes/service/taxes.service';
import { MATCHING_ENGINE, STATEMENT_HOOKS, type DuplicatePair, type MatchingEngine, type StatementHooks } from './ports';
import { StatementDuplicateGuard } from './statement-duplicate-guard';

export type BackfillTotals = {
  /** Statements that were waiting for the button and are booked now. */
  statements_booked: number;
  /** Statements that stay unbooked: the balance does not add up, a warning is open, or another statement repeats them. */
  statements_blocked: number;
  invoice_payments: number; invoice_payments_sum: string;
  income_entries: number; income_sum: string;
  expenses: number; expenses_sum: string;
  tax_obligations: number; tax_payments: number; tax_payments_sum: string;
  /** Lines waiting for an answer: fewer when a payment found its obligation, more when a manual expense looks like the same one. */
  open_questions: number;
  /** Statements, booked ones too, that VorxOS says repeat another one. Nothing is written from them. */
  statements_duplicate: number;
};
export type BackfillSp = { firm_id: string; sp_id: string; sp_name: string; changes?: BackfillTotals; error?: string };

/** Undoes a dry run: the same code runs, then everything is rolled back. */
class DryRun extends Error {}

/**
 * Brings statements imported before they booked themselves to the state a new import has (business 12.1.8): obligations
 * exist, what can be booked is booked, and booked statements get the expenses their outflows never made. It writes
 * payments, income and expenses, so nothing starts it: an operator runs `statements:backfill`, first as a dry run.
 * Repeating it changes nothing. Each SP is one transaction; one that fails is reported and the rest go on.
 */
@Injectable()
export class StatementBackfill {
  private readonly log = new Logger('StatementBackfill');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(StatementDuplicateGuard) private readonly duplicates: StatementDuplicateGuard,
    @Inject(STATEMENT_HOOKS) private readonly hooks: StatementHooks,
    @Inject(MATCHING_ENGINE) private readonly engine: MatchingEngine,
    @Inject(TaxesService) private readonly taxes: TaxesService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  async run(opts: { apply: boolean; firmId?: string }): Promise<BackfillSp[]> {
    const sps = await this.db.runCrossFirm('statement backfill: entrepreneurs with statements', async (tx) => (await tx.execute(sql`
      SELECT s.id AS sp_id, s.firm_id, s.name AS sp_name FROM sp s
      WHERE EXISTS (SELECT 1 FROM statement t WHERE t.sp_id = s.id AND t.status IN ('PARSED','BOOKED')) ${opts.firmId ? sql`AND s.firm_id = ${opts.firmId}` : sql``}
      ORDER BY s.firm_id, s.name, s.id`)).rows as { sp_id: string; firm_id: string; sp_name: string }[]);
    const out: BackfillSp[] = [];
    for (const sp of sps) out.push(await this.one(sp, opts.apply));
    return out;
  }

  private async one(sp: { sp_id: string; firm_id: string; sp_name: string }, apply: boolean): Promise<BackfillSp> {
    let changes: BackfillTotals | undefined;
    try {
      // Asked before the transaction; without an answer this SP is reported as failed and nothing is written.
      const pairs = await this.duplicates.openPairs();
      let held = 0;
      // Nobody is mailed about months-old income, and a dry run must not mail at all: notifications have their own transaction.
      await this.notifications.muted(() => this.db.runInScope({ firmId: sp.firm_id, actor: { type: 'system', id: null } }, async (tx) => {
        const before = await totals(tx, sp.sp_id);
        held = await this.work(tx, sp.firm_id, sp.sp_id, pairs);
        changes = { ...difference(before, await totals(tx, sp.sp_id)), statements_duplicate: held };
        if (!apply) throw new DryRun();
      }));
    } catch (e) {
      if (!(e instanceof DryRun)) {
        this.log.error(`SP ${sp.sp_id}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        return { ...sp, error: e instanceof Error ? e.message : String(e) };
      }
    }
    return { ...sp, ...(changes ? { changes } : {}) };
  }

  private async work(tx: Tx, firmId: string, spId: string, pairs: readonly DuplicatePair[]): Promise<number> {
    const ctx = { tx, firmId, spId, actorId: null };
    const requestId = 'statement-backfill';
    await this.taxes.recalculateAll({ tx, firmId, actor: { type: 'system', id: null }, requestId }, spId);
    // Obligations that were created by the button earlier may explain payments nobody matched since.
    await this.engine.match(ctx, { obligations: true });
    const statements = (await tx.execute(sql`SELECT id, status FROM statement WHERE sp_id = ${spId} AND status IN ('PARSED','BOOKED')
      ORDER BY period_to NULLS LAST, created_at, id`)).rows as { id: string; status: string }[];
    const { open } = await this.duplicates.settle(tx, { firmId, spId, requestId }, new Set(statements.filter((s) => s.status === 'PARSED').map((s) => s.id)), pairs);
    // Two booked copies would each write the same expenses: they are reported and left as they are.
    for (const s of statements) if (s.status === 'BOOKED' && !open.has(s.id)) await this.hooks.onBooked(ctx, s.id, { recheckDuplicates: true });
    return open.size;
  }
}

async function totals(tx: Tx, spId: string): Promise<Record<string, string>> {
  const r = await tx.execute(sql`SELECT
    (SELECT count(*) FROM statement WHERE sp_id = ${spId} AND status = 'BOOKED')::text AS statements_booked,
    (SELECT count(*) FROM statement WHERE sp_id = ${spId} AND status = 'PARSED')::text AS statements_blocked,
    (SELECT count(*) FROM invoice_payment WHERE sp_id = ${spId})::text AS invoice_payments,
    (SELECT coalesce(sum(amount), 0) FROM invoice_payment WHERE sp_id = ${spId})::text AS invoice_payments_sum,
    (SELECT count(*) FROM income_entry WHERE sp_id = ${spId} AND status = 'ACTIVE')::text AS income_entries,
    (SELECT coalesce(sum(total), 0) FROM income_entry WHERE sp_id = ${spId} AND status = 'ACTIVE')::text AS income_sum,
    (SELECT count(*) FROM expense WHERE sp_id = ${spId} AND status = 'ACTIVE')::text AS expenses,
    (SELECT coalesce(sum(amount_bam), 0) FROM expense WHERE sp_id = ${spId} AND status = 'ACTIVE')::text AS expenses_sum,
    (SELECT count(*) FROM tax_obligation WHERE sp_id = ${spId})::text AS tax_obligations,
    (SELECT count(*) FROM tax_obligation_payment WHERE sp_id = ${spId})::text AS tax_payments,
    (SELECT coalesce(sum(amount), 0) FROM tax_obligation_payment WHERE sp_id = ${spId})::text AS tax_payments_sum,
    (SELECT count(*) FROM statement_line WHERE sp_id = ${spId} AND resolution IN ('REVIEW','REVIEW_NO_SUGGESTION'))::text AS open_questions`);
  return r.rows[0] as Record<string, string>;
}

function difference(a: Record<string, string>, b: Record<string, string>): Omit<BackfillTotals, 'statements_duplicate'> {
  const n = (k: string) => Number(b[k]) - Number(a[k]);
  const m = (k: string) => subMoney(b[k]!, a[k]!);
  return {
    statements_booked: n('statements_booked'), statements_blocked: Number(b['statements_blocked']),
    invoice_payments: n('invoice_payments'), invoice_payments_sum: m('invoice_payments_sum'),
    income_entries: n('income_entries'), income_sum: m('income_sum'),
    expenses: n('expenses'), expenses_sum: m('expenses_sum'),
    tax_obligations: n('tax_obligations'), tax_payments: n('tax_payments'), tax_payments_sum: m('tax_payments_sum'),
    open_questions: n('open_questions'),
  };
}
