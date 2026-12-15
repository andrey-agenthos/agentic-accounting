import { Global, Inject, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { Database } from '@sp/db';
import type { Env } from '../env';
import { JOBS, type Jobs } from '../obligations/ports';
import { DATABASE, ENV } from '../platform/tokens';
import { AccessRequestsOperations } from './access-requests.operations';
import { AccessRequestsService } from './access-requests.service';

/** Global: sign-up, email verification and `auth.me` (registration module) use the same service. */
@Global()
@Module({
  providers: [AccessRequestsService, AccessRequestsOperations],
  exports: [AccessRequestsService],
})
export class AccessRequestsModule implements OnModuleInit {
  private readonly log = new Logger('AccessRequests');

  constructor(
    @Inject(JOBS) private readonly jobs: Jobs,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(AccessRequestsService) private readonly service: AccessRequestsService,
  ) {}

  onModuleInit(): void {
    if (this.env.OPERATOR_EMAILS.length === 0)
      this.log.warn('OPERATOR_EMAILS is not set: access requests are only written to the log');
    // Declined and unused approved requests go after ACCESS_RETENTION_MONTHS (business R-27.26); daily is enough.
    this.jobs.repeat(
      'access.purge_old',
      { cron: '23 3 * * *', tz: 'Europe/Sarajevo' },
      async () => void (await this.service.purgeOld(this.db)),
    );
  }
}
