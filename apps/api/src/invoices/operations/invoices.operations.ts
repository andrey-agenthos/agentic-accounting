import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  invoicesConvert, invoicesCreate, invoicesCreateCreditNote, invoicesUpdateCreditNote, invoicesDelete, invoicesDeletePayment, invoicesDuplicate, invoicesGet, invoicesList, invoicesNextNumber, invoicesVatOptions,
  invoicesPdf, invoicesPreviewPdf, invoicesRecordPayment, invoicesSend, invoicesUpdatePayment, invoicesSendDefaults, invoicesSetStatus, invoicesUpdate,
} from '@sp/contracts';
import { OperationRegistry } from '../../platform/operations';
import { InvoiceDocumentsService } from '../service/invoice-documents.service';
import { InvoiceMailService } from '../service/invoice-mail.service';
import { InvoicesService } from '../service/invoices.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class InvoicesOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(InvoicesService) private readonly service: InvoicesService,
    @Inject(InvoiceDocumentsService) private readonly documents: InvoiceDocumentsService,
    @Inject(InvoiceMailService) private readonly mail: InvoiceMailService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(invoicesList, (ctx, { params, body }) => s.list(ctx, params.spId, body));
    r.scoped(invoicesGet, (ctx, { params }) => s.get(ctx, params.spId, params.id));
    r.scoped(invoicesCreate, (ctx, { params, body }) => s.create(ctx, params.spId, body));
    r.scoped(invoicesUpdate, (ctx, { params, body }) => s.update(ctx, params.spId, params.id, body));
    r.scoped(invoicesSetStatus, (ctx, { params, body }) => s.setStatus(ctx, params.spId, params.id, body));
    r.scoped(invoicesRecordPayment, (ctx, { params, body }) => s.recordPayment(ctx, params.spId, params.id, body));
    r.scoped(invoicesUpdatePayment, (ctx, { params, body }) => s.updatePayment(ctx, params.spId, params.id, params.paymentId, body));
    r.scoped(invoicesDeletePayment, (ctx, { params }) => s.deletePayment(ctx, params.spId, params.id, params.paymentId));
    r.scoped(invoicesNextNumber, (ctx, { params, body }) => s.nextNumber(ctx, params.spId, body));
    r.scoped(invoicesVatOptions, (ctx, { params, body }) => s.vatOptions(ctx, params.spId, body.issued_at));
    r.scoped(invoicesConvert, (ctx, { params, body }) => s.convert(ctx, params.spId, params.id, body));
    r.scoped(invoicesDuplicate, (ctx, { params }) => s.duplicate(ctx, params.spId, params.id));
    r.scoped(invoicesCreateCreditNote, (ctx, { params, body }) => s.createCreditNote(ctx, params.spId, params.id, body));
    r.scoped(invoicesUpdateCreditNote, (ctx, { params, body }) => s.updateCreditNote(ctx, params.spId, params.id, body));
    r.scoped(invoicesPdf, (ctx, { params }) => this.documents.pdf(ctx, params.spId, params.id));
    r.scoped(invoicesPreviewPdf, (ctx, { params, body }) => this.documents.preview(ctx, params.spId, body));
    r.scoped(invoicesSend, (ctx, { params, body }) => this.mail.send(ctx, params.spId, params.id, body));
    r.scoped(invoicesSendDefaults, (ctx, { params, body }) => this.mail.defaults(ctx, params.spId, params.id, body.kind));
    r.scoped(invoicesDelete, async (ctx, { params }) => {
      await s.delete(ctx, params.spId, params.id);
      return { ok: true as const };
    });
  }
}
