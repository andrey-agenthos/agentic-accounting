import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  dashboardGet, feesCollectionList, feesCollectionSummary, feesLedger, feesMarkPaidBulk, feesRecordPayment, emailRunPreview, emailRunReadiness, emailRunRetry, emailRunStart, emailRunStatus, feeReport, feeSchedule, feeSetSchedule,
  obligationsGenerate, obligationsList, obligationsMarkPaid, obligationsUnmarkPaid, obligationsWaive, overviewGet, overviewList, overviewSetFiling,
} from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { DashboardService } from './dashboard.service';
import { EmailRunService } from './email-run.service';
import { FeesCollectionService } from './fees-collection.service';
import { ObligationsService } from './obligations.service';
import { OverviewService } from './overview.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class ObligationsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(ObligationsService) private readonly obligations: ObligationsService,
    @Inject(OverviewService) private readonly overview: OverviewService,
    @Inject(EmailRunService) private readonly run: EmailRunService,
    @Inject(DashboardService) private readonly dashboard: DashboardService,
    @Inject(FeesCollectionService) private readonly fees: FeesCollectionService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    r.scoped(overviewList, (ctx, { body }) => this.overview.list(ctx, body));
    r.scoped(overviewGet, (ctx, { params, body }) => this.overview.get(ctx, params.spId, body.month));
    r.scoped(overviewSetFiling, (ctx, { body }) => this.overview.setFiling(ctx, body));
    r.scoped(obligationsList, (ctx, { params, body }) => this.obligations.list(ctx, params.spId, body.month));
    r.scoped(obligationsMarkPaid, (ctx, { params, body }) => this.obligations.markPaid(ctx, params.spId, params.id, body));
    r.scoped(obligationsUnmarkPaid, (ctx, { params, body }) => this.obligations.unmarkPaid(ctx, params.spId, params.id, body.expected_version));
    r.scoped(obligationsWaive, (ctx, { params, body }) => this.obligations.waive(ctx, params.spId, params.id, body));
    r.scoped(obligationsGenerate, (ctx, { body }) => this.obligations.generateForRequest(ctx, body.month, body.sp_ids));
    r.scoped(feeSchedule, (ctx, { params }) => this.obligations.schedule(ctx, params.spId));
    r.scoped(feeSetSchedule, (ctx, { params, body }) => this.obligations.setSchedule(ctx, params.spId, body));
    r.scoped(feeReport, (ctx, { body }) => this.obligations.feeReport(ctx, body.month));
    r.scoped(feesCollectionSummary, (ctx, { body }) => this.fees.summary(ctx, body.month));
    r.scoped(feesCollectionList, (ctx, { body }) => this.fees.list(ctx, body));
    r.scoped(feesLedger, (ctx, { params }) => this.fees.ledger(ctx, params.spId));
    r.scoped(feesRecordPayment, (ctx, { params, body }) => this.fees.recordPayment(ctx, params.spId, body));
    r.scoped(feesMarkPaidBulk, (ctx, { body }) => this.fees.markPaidBulk(ctx, body));
    r.scoped(emailRunReadiness, (ctx, { body }) => this.run.readiness(ctx, body));
    r.scoped(emailRunPreview, (ctx, { params, body }) => this.run.preview(ctx, params.spId, body.month));
    r.scoped(emailRunStart, (ctx, { body }) => this.run.start(ctx, body));
    r.scoped(emailRunStatus, (ctx, { body }) => this.run.status(ctx, body.month));
    r.scoped(emailRunRetry, (ctx, { body }) => this.run.retryFailed(ctx, body.month));
    r.scoped(dashboardGet, (ctx, { params, body }) => this.dashboard.get(ctx, params.spId, body.month));
  }
}
