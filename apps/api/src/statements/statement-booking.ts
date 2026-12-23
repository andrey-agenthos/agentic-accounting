import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Tx } from '@sp/db';
import type { StatementRow } from '@sp/contracts';
import { compareMoney } from '@sp/domain';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { STATEMENT_HOOKS, type StatementHooks } from './ports';
import { StatementsRepository, type StatementWithWarnings } from './statements.repository';

/** Tolerance of the balance rule (business 11.4). */
const BALANCE_TOLERANCE = '0.01';
const abs = (m: string) => (m.startsWith('-') ? m.slice(1) : m);

export type BookingBlocker = { reason: 'BALANCE_MISMATCH'; difference: string } | { reason: 'OPEN_WARNINGS'; count: number }
  | { reason: 'DUPLICATE_STATEMENT' } | { reason: 'DUPLICATE_CHECK' };
export type BookingContext = Pick<ScopedContext, 'tx' | 'firmId' | 'requestId'>;

/**
 * The one rule for what may be booked (business 11.4, 11.5): the balance adds up, no warning is open, and the provider said
 * that no other statement carries the same transactions. `DUPLICATE_CHECK`: it was not asked or has not answered yet.
 */
export function bookingBlocker(row: Pick<StatementRow, 'balance_diff' | 'open_warnings'> & Pick<StatementWithWarnings, 'duplicateCheck'>): BookingBlocker | undefined {
  if (compareMoney(abs(row.balance_diff), BALANCE_TOLERANCE) > 0) return { reason: 'BALANCE_MISMATCH', difference: row.balance_diff };
  if (row.open_warnings > 0) return { reason: 'OPEN_WARNINGS', count: row.open_warnings };
  if (row.duplicateCheck === 'OPEN') return { reason: 'DUPLICATE_STATEMENT' };
  if (row.duplicateCheck !== 'CLEAR') return { reason: 'DUPLICATE_CHECK' };
  return undefined;
}

/**
 * Booking a statement (business 12.1.8): the status, the effects of its decided lines and the audit entry, in the
 * caller's transaction. Every path books here: the check after the import, the last resolved warning, the button and the pass over
 * existing statements.
 */
@Injectable()
export class StatementBooking {
  private readonly log = new Logger('StatementBooking');

  constructor(
    @Inject(StatementsRepository) private readonly repo: StatementsRepository,
    @Inject(STATEMENT_HOOKS) private readonly hooks: StatementHooks,
  ) {}

  /** Books a PARSED statement whose blocker the caller has checked. False when its version moved on. */
  async book(ctx: BookingContext & Pick<ScopedContext, 'actor'>, spId: string, id: string, opts: { expectedVersion?: number; automatic?: boolean } = {}): Promise<boolean> {
    const ok = await this.repo.updateStatement(ctx.tx, spId, id, opts.expectedVersion, { status: 'BOOKED', bookedAt: new Date(), bookedBy: ctx.actor.id, updatedBy: ctx.actor.id });
    if (!ok) return false;
    // Decided lines now act: payments, income and expenses are written (business 12.1.6).
    await this.hooks.onBooked({ tx: ctx.tx, firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id);
    const summary = await this.repo.summary(ctx.tx, id);
    await recordAudit(ctx.tx, ctx, {
      action: 'statement.booked', entity: 'statement', entityId: id, spId, before: { status: 'PARSED' },
      after: { status: 'BOOKED', summary, ...(opts.automatic ? { automatic: true } : {}) },
    });
    return true;
  }

  /**
   * Books the statement as the system when nothing blocks it. In a savepoint: a statement that cannot be booked stays
   * PARSED with its lines, and the button remains, instead of losing what the caller did.
   */
  async bookIfReady(ctx: BookingContext, spId: string, id: string): Promise<boolean> {
    const row = await this.repo.findStatement(ctx.tx, spId, id);
    if (!row || row.status !== 'PARSED' || bookingBlocker(row)) return false;
    try {
      return await ctx.tx.transaction((inner) => this.book({ ...ctx, tx: inner as unknown as Tx, actor: { type: 'system', id: null } }, spId, id, { automatic: true }));
    } catch (e) {
      this.log.error(`statement ${id} could not be booked automatically: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      return false;
    }
  }
}
