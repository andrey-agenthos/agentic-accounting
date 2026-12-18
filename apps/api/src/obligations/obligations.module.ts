import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import { DashboardService } from './dashboard.service';
import { FeesCollectionRepository } from './fees-collection.repository';
import { FeesCollectionService } from './fees-collection.service';
import { EMAIL_JOB, EmailRunService } from './email-run.service';
import { ObligationsOperations } from './obligations.operations';
import { ObligationsRepository } from './obligations.repository';
import { ObligationsService } from './obligations.service';
import { OverviewRepository } from './overview.repository';
import { OverviewService } from './overview.service';
import { FirmObligationSettings, TaxesTaxCalculator, TaxSlipAttachments } from './adapters';
import { JOBS, OBLIGATION_ATTACHMENTS, OBLIGATION_SETTINGS, TAX_CALCULATOR, type Jobs } from './ports';
import { TaxesModule } from '../taxes/taxes.module';
import { PdvModule } from '../pdv/pdv.module';

const TZ = 'Europe/Sarajevo';

/**
 * Obligations, the monthly email run, the overview and the dashboard (business 06, 07, 08). The tax calculator and the
 * firm settings are ports, bound here to the taxes slice and `firm_settings`. `JOBS` comes from the global
 * platform module: BullMQ when `REDIS_URL` is set, in-process otherwise (tech spec 05 §5.1).
 */
@Module({
  imports: [TaxesModule, PdvModule],
  providers: [
    ObligationsRepository, ObligationsService, OverviewRepository, OverviewService, EmailRunService, DashboardService, FeesCollectionRepository, FeesCollectionService, ObligationsOperations,
    { provide: TAX_CALCULATOR, useClass: TaxesTaxCalculator },
    { provide: OBLIGATION_SETTINGS, useClass: FirmObligationSettings },
    { provide: OBLIGATION_ATTACHMENTS, useClass: TaxSlipAttachments },
  ],
  exports: [ObligationsService, EmailRunService, OverviewService, TAX_CALCULATOR, OBLIGATION_SETTINGS],
})
export class ObligationsModule implements OnModuleInit {
  constructor(
    @Inject(JOBS) private readonly jobs: Jobs,
    @Inject(EmailRunService) private readonly run: EmailRunService,
    @Inject(ObligationsService) private readonly obligations: ObligationsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.jobs.handle(EMAIL_JOB, (payload: never) => this.run.process(payload));
    // Repeatable jobs, registered idempotently at boot with an explicit time zone (tech spec 05 §5.1).
    if (!this.env.DATABASE_SYSTEM_URL) return;
    this.jobs.repeat('obligations.monthly', { cron: '0 1 1 * *', tz: TZ }, async () => void (await this.obligations.runMonthly()));
    this.jobs.repeat('obligations.reminders', { cron: '0 8 * * *', tz: TZ }, async () => void (await this.obligations.runReminders()));
    this.jobs.repeat('obligation-email.sweep', { cron: '* * * * *', tz: TZ }, async () => void (await this.run.sweep()));
    this.jobs.repeat('obligations.email_not_sent', { cron: '0 9 6 * *', tz: TZ }, async () => void (await this.run.runNotSentReminder()));
  }
}
