import { Inject, Injectable } from '@nestjs/common';
import { sql, type Tx } from '@sp/db';
import { isOverLimit, projectYearIncome, reachedThresholds } from '@sp/domain';
import { sarajevoToday } from '../config/today';
import { NotificationsService } from '../notifications/notifications.service';
import { RsConfig } from '../taxes/config/rs-config';

/** What detection needs of a request: the transaction and the firm (the income book passes its ledger context). */
export type OverLimitContext = { tx: Tx; firmId: string };

export type OverLimitState = { overLimit: boolean; since: string | null; ytd: string };

/**
 * Detection of the OVER_LIMIT status (business 02.2, 22.2): recalculated every time collected income changes
 * (R-2.2.1). Idempotent: the status is derived from the book, and each notification has a dedupe key per SP, year
 * and event, so running it twice for the same book emits nothing new.
 */
@Injectable()
export class OverLimitService {
  constructor(
    @Inject(RsConfig) private readonly config: RsConfig,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  async evaluate(ctx: OverLimitContext, spId: string, year: number, today: string = sarajevoToday()): Promise<OverLimitState> {
    // The status is per calendar year (R-2.2.2): an edit in another year never changes the current status.
    const current = Number(today.slice(0, 4));
    const limit = this.config.asOf(`${year}-01-01`).get<string>('rs.small_sp.annual_limit');
    const rows = (await ctx.tx.execute(sql`
      SELECT posted_at::text AS posted_at, sum(total) OVER (ORDER BY posted_at, entry_number)::text AS running
      FROM income_entry WHERE sp_id = ${spId} AND year = ${year} AND status = 'ACTIVE' AND book_type = 'KPR' ORDER BY posted_at, entry_number`)).rows as { posted_at: string; running: string }[];
    const ytd = rows.length > 0 ? rows[rows.length - 1]!.running : '0.00';
    const over = isOverLimit(ytd, limit);
    const since = over ? rows.find((r) => isOverLimit(r.running, limit))!.posted_at : null;
    if (year !== current) return { overLimit: over, since, ytd };

    const prev = (await ctx.tx.execute(sql`SELECT over_limit_since::text AS since FROM sp WHERE id = ${spId}`)).rows[0] as { since: string | null } | undefined;
    if (prev && (prev.since ?? null) !== since) {
      await ctx.tx.execute(sql`UPDATE sp SET over_limit_since = ${since}::date, updated_at = now() WHERE id = ${spId}`);
    }

    const base = { firmId: ctx.firmId, spId, actionUrl: `/sp/${spId}/over-limit` };
    const limitText = limit.replace(/\.00$/, '');
    if (over) {
      await this.notifications.emit({ ...base, type: 'limit_exceeded', dedupeKey: `limit_exceeded:${spId}:${year}`, params: { limit: limitText, date: since! } });
    } else {
      for (const percent of reachedThresholds(ytd, limit)) {
        await this.notifications.emit({ ...base, type: 'limit_threshold', dedupeKey: `limit_threshold:${spId}:${year}:${percent}`, params: { percent, limit: limitText } });
      }
      const projected = projectYearIncome(ytd, today);
      if (projected && isOverLimit(projected, limit)) {
        await this.notifications.emit({ ...base, type: 'limit_projection_over', dedupeKey: `limit_projection:${spId}:${year}`, params: { projected, limit: limitText } });
      }
    }
    return { overLimit: over, since, ytd };
  }
}
