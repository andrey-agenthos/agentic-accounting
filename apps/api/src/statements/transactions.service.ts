import { Inject, Injectable } from '@nestjs/common';
import { AppError, can, type ListInput, type ListOutput, type TransactionDetail, type TransactionRow } from '@sp/contracts';
import type { ScopedContext } from '../platform/operations';
import { StatementsRepository, toTransactionDetail } from './statements.repository';

/** Reading lines. Deciding them (the review queue, rules, effects) is the matching slice: `apps/api/src/matching`. */
@Injectable()
export class TransactionsService {
  constructor(@Inject(StatementsRepository) private readonly repo: StatementsRepository) {}

  list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<TransactionRow>> {
    return this.repo.listTransactions(ctx.tx, spId, input);
  }

  /** Evidence and ranked suggestions are accountant data, except for a question forwarded to the SP user (business 12.5.1). */
  async get(ctx: ScopedContext, spId: string, id: string): Promise<TransactionDetail> {
    const raw = await this.repo.findTransactionRaw(ctx.tx, spId, id);
    if (!raw) throw new AppError('NOT_FOUND');
    return toTransactionDetail(raw, can(ctx.role, 'review:read') || Boolean(raw['ask_sp']));
  }
}
