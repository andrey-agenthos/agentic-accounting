import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { runsBackground, type Env } from '../env';
import { ENV } from '../platform/tokens';
import { NotificationsService } from './notifications.service';

/**
 * The 08:00 Europe/Sarajevo digest (business 18.2). Checks every minute and the dedupe key makes a repeat harmless; a
 * BullMQ repeatable job replaces this timer when the worker exists (tech spec 05 §5.1). Off in tests and without the
 * system role, like the statement worker.
 */
@Injectable()
export class DigestScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('DigestScheduler');
  private timer: NodeJS.Timeout | undefined;
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    if (this.env.STATEMENT_WORKER !== 'on' || this.env.NODE_ENV === 'test' || !this.env.DATABASE_SYSTEM_URL || !runsBackground(this.env)) return;
    this.timer = setInterval(() => void this.tick(), 60_000).unref();
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    const now = new Date();
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Sarajevo', hour: '2-digit', hour12: false }).format(now));
    if (hour !== 8) return;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sarajevo' }).format(now);
    await this.notifications.runReviewDigest(day).catch((err: unknown) => this.log.error(err instanceof Error ? err.stack : String(err)));
  }
}
