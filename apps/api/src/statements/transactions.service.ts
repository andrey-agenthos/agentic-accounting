import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, can, type FirmTransactionRow, type FirmTransactionsSummary, type ListInput, type ListOutput, type TransactionDetail, type TransactionRow,
} from '@sp/contracts';
import type { ScopedContext } from '../platform/operations';
import { StatementsRepository, toTransactionDetail } from './statements.repository';

/** Reading lines. Deciding them (the review queue, rules, effects) is the matching slice: `apps/api/src/matching`. */
@Injectable()
export class TransactionsService {
  constructor(@Inject(StatementsRepository) private readonly repo: StatementsRepository) {}

  list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<TransactionRow>> {
    return this.repo.listTransactions(ctx.tx, spId, input);
  }

  /** Firm-wide lines (business 12.5.5): an ACCOUNTANT sees the SPs assigned to them, like the monthly overview. */
  listFirm(ctx: ScopedContext, input: ListInput): Promise<ListOutput<FirmTransactionRow>> {
    return this.repo.listFirmTransactions(ctx.tx, this.assignedTo(ctx), input);
  }

  firmSummary(ctx: ScopedContext): Promise<FirmTransactionsSummary> {
    return this.repo.firmTransactionsSummary(ctx.tx, this.assignedTo(ctx));
  }

  /** Open lines the member has to answer, rolled up per entrepreneur and review type (for "Čeka vas"). */
  openLinesBySp(ctx: ScopedContext) {
    return this.repo.firmOpenLinesBySp(ctx.tx, this.assignedTo(ctx));
  }

  private assignedTo(ctx: ScopedContext): string | undefined {
    return ctx.role === 'ACCOUNTANT' ? ctx.user.id : undefined;
  }

  /** Evidence and ranked suggestions are accountant data, except for a question forwarded to the SP user (business 12.5.1). */
  async get(ctx: ScopedContext, spId: string, id: string): Promise<TransactionDetail> {
    const raw = await this.repo.findTransactionRaw(ctx.tx, spId, id);
    if (!raw) throw new AppError('NOT_FOUND');
    return toTransactionDetail(raw, can(ctx.role, 'review:read') || Boolean(raw['ask_sp']));
  }
}
