import { sql, type Tx } from '@sp/db';

/**
 * Obligations that depend on tax calculations (business 15) are read through this narrow port. The taxes slice binds
 * the real calculator under `TAX_CALCULATOR`; until then the stub below keeps the monthly run working.
 */
export const TAX_CALCULATOR = Symbol('TAX_CALCULATOR');
export type TaxFigures = {
  /** Decimal strings, `0.00` when nothing is owed. */
  incomeTax: string;
  contributions: string;
};
export interface TaxCalculator {
  calculate(tx: Tx, input: { spId: string; month: string }): Promise<TaxFigures>;
}

/** Firm settings of business 8 (`fee.due_day`, `email.allow_open_month`, `email.include_arrears`); the settings slice supplies them later. */
export const OBLIGATION_SETTINGS = Symbol('OBLIGATION_SETTINGS');
export type ObligationSettings = {
  feeDueDay: number;
  taxDueDay: number;
  contributionsDueDay: number;
  allowOpenMonth: boolean;
  includeArrears: boolean;
  includeSummary: boolean;
};
export interface ObligationSettingsProvider {
  forFirm(tx: Tx, firmId: string): Promise<ObligationSettings>;
}
export const DEFAULT_OBLIGATION_SETTINGS: ObligationSettings = {
  feeDueDay: 20, taxDueDay: 10, contributionsDueDay: 20, allowOpenMonth: false, includeArrears: true, includeSummary: true,
};

/**
 * Background work (tech spec 05 §5.1). Production binds BullMQ queues and repeatable jobs with an explicit time zone;
 * development and tests bind the in-process adapter. Handlers must be idempotent: a job may run twice.
 */
export const JOBS = Symbol('JOBS');
export interface Jobs {
  handle(name: string, handler: (payload: never) => Promise<void>): void;
  enqueue(name: string, payload: unknown, opts?: { delayMs?: number }): Promise<void>;
  /** Registers a repeatable job idempotently; `cron` is `minute hour day-of-month month day-of-week`. */
  repeat(name: string, spec: { cron: string; tz: string }, handler: () => Promise<void>): void;
}

/** Stand-in until the taxes slice lands: 10 % of the positive result of the month, no contributions. */
export class StubTaxCalculator implements TaxCalculator {
  async calculate(tx: Tx, { spId, month }: { spId: string; month: string }): Promise<TaxFigures> {
    const from = `${month}-01`;
    const r = await tx.execute(sql`
      SELECT round(greatest(0,
        (SELECT coalesce(sum(total), 0) FROM income_entry WHERE sp_id = ${spId} AND status = 'ACTIVE' AND posted_at >= ${from}::date AND posted_at < (${from}::date + interval '1 month'))
        - (SELECT coalesce(sum(amount_bam), 0) FROM expense WHERE sp_id = ${spId} AND date >= ${from}::date AND date < (${from}::date + interval '1 month'))
      ) * 0.10, 2)::text AS tax`);
    return { incomeTax: String((r.rows[0] as { tax: string }).tax), contributions: '0.00' };
  }
}
