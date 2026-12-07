import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  invoicesCreate, invoicesDelete, invoicesDeletePayment, invoicesGet, invoicesList, invoicesRecordPayment, invoicesSetStatus, invoicesUpdate,
} from '@sp/contracts';
import { OperationRegistry } from '../../platform/operations';
import { InvoicesService } from '../service/invoices.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class InvoicesOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(InvoicesService) private readonly service: InvoicesService,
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
    r.scoped(invoicesDeletePayment, (ctx, { params }) => s.deletePayment(ctx, params.spId, params.id, params.paymentId));
    r.scoped(invoicesDelete, async (ctx, { params }) => {
      await s.delete(ctx, params.spId, params.id);
      return { ok: true as const };
    });
  }
}
