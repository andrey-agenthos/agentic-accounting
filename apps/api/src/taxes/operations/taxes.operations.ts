import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  formsDownload, formsList, formsMonthZip, formsSlips, taxAdvancesDelete, taxAdvancesList, taxAdvancesSet, taxesGet, taxesList, taxesMarkPaid, taxesSummary, taxesSync,
  taxesUnmarkPaid,
} from '@sp/contracts';
import { OperationRegistry } from '../../platform/operations';
import { FormsService } from '../service/forms.service';
import { TaxesService } from '../service/taxes.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class TaxesOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(TaxesService) private readonly taxes: TaxesService,
    @Inject(FormsService) private readonly forms: FormsService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    r.scoped(taxesList, (ctx, { params, body }) => this.taxes.list(ctx, params.spId, body));
    r.scoped(taxesSummary, (ctx, { params, body }) => this.taxes.summary(ctx, params.spId, body.year, body.kind));
    r.scoped(taxesGet, (ctx, { params }) => this.taxes.get(ctx, params.spId, params.id));
    r.scoped(taxesSync, (ctx, { params, body }) => this.taxes.recalculate(ctx, params.spId, body.year));
    r.scoped(taxesMarkPaid, (ctx, { params, body }) => this.taxes.markPaid(ctx, params.spId, params.id, body));
    r.scoped(taxesUnmarkPaid, (ctx, { params }) => this.taxes.unmarkPaid(ctx, params.spId, params.id, params.paymentId));
    r.scoped(taxAdvancesList, (ctx, { params }) => this.taxes.advances(ctx, params.spId));
    r.scoped(taxAdvancesSet, (ctx, { params, body }) => this.taxes.setAdvance(ctx, params.spId, body));
    r.scoped(taxAdvancesDelete, (ctx, { params }) => this.taxes.deleteAdvance(ctx, params.spId, params.id));
    r.scoped(formsList, (ctx, { params, body }) => this.forms.list(ctx, params.spId, body));
    r.scoped(formsDownload, (ctx, { params, body }) => this.forms.download(ctx, params.spId, body));
    r.scoped(formsMonthZip, (ctx, { body }) => this.forms.monthZip(ctx, body));
    r.scoped(formsSlips, (ctx, { params, body }) => this.forms.slips(ctx, params.spId, body.obligation_id));
  }
}
