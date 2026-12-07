import { Inject, Injectable } from '@nestjs/common';
import { AppError, type ListOutput, type OverviewListInput, type OverviewRow } from '@sp/contracts';
import type { ScopedContext } from '../platform/operations';
import { OverviewRepository, type OverviewParams } from './overview.repository';
import { OBLIGATION_SETTINGS, type ObligationSettingsProvider } from './ports';

/** Monthly overview (business 6.2): server-side aggregation over the SPs the member can see (AC-6.1, AC-6.3). */
@Injectable()
export class OverviewService {
  constructor(
    @Inject(OverviewRepository) private readonly repo: OverviewRepository,
    @Inject(OBLIGATION_SETTINGS) private readonly settings: ObligationSettingsProvider,
  ) {}

  async params(ctx: Pick<ScopedContext, 'tx' | 'firmId' | 'role' | 'user'>, month: string, spIds?: string[]): Promise<OverviewParams> {
    const cfg = await this.settings.forFirm(ctx.tx, ctx.firmId);
    return { month, allowOpenMonth: cfg.allowOpenMonth, assignedTo: ctx.role === 'ACCOUNTANT' ? ctx.user.id : undefined, spIds };
  }

  async list(ctx: ScopedContext, input: OverviewListInput): Promise<ListOutput<OverviewRow>> {
    const { month, ...list } = input;
    return this.repo.list(ctx.tx, await this.params(ctx, month), list);
  }

  async get(ctx: ScopedContext, spId: string, month: string): Promise<OverviewRow> {
    const [row] = await this.repo.rows(ctx.tx, await this.params(ctx, month, [spId]));
    if (!row) throw new AppError('NOT_FOUND');
    const { contact_email: _a, second_email: _b, month_amount: _c, ...out } = row;
    return out;
  }
}
