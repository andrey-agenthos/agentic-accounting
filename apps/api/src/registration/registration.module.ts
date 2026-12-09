import { Global, Inject, Module, type OnModuleInit } from '@nestjs/common';
import { Database } from '@sp/db';
import { JOBS, type Jobs } from '../obligations/ports';
import { DATABASE } from '../platform/tokens';
import { RegistrationOperations } from './registration.operations';
import { RegistrationService } from './registration.service';

/** Global: `auth.sign_in` and `auth.me` (in the platform module) use the same service. */
@Global()
@Module({ providers: [RegistrationService, RegistrationOperations], exports: [RegistrationService] })
export class RegistrationModule implements OnModuleInit {
  constructor(
    @Inject(JOBS) private readonly jobs: Jobs,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(RegistrationService) private readonly service: RegistrationService,
  ) {}

  onModuleInit(): void {
    // Unverified accounts older than 24 h are deleted (business 05 §5.1.2); hourly is enough.
    this.jobs.repeat('auth.cleanup_unverified', { cron: '17 * * * *', tz: 'Europe/Sarajevo' }, async () => void (await this.service.cleanupUnverified(this.db)));
  }
}
