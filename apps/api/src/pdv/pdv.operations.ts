import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { pdvSetAdjustment, pdvYear, supplierInvoicesCreate, supplierInvoicesDelete, supplierInvoicesGet, supplierInvoicesList, supplierInvoicesUpdate } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { PdvService } from './pdv.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class PdvOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(PdvService) private readonly service: PdvService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(pdvYear, (ctx, { params, body }) => s.year(ctx.tx, params.spId, body.year));
    r.scoped(pdvSetAdjustment, (ctx, { params, body }) => s.setAdjustment(ctx, params.spId, body));
    r.scoped(supplierInvoicesList, (ctx, { params, body }) => s.listSupplierInvoices(ctx, params.spId, body));
    r.scoped(supplierInvoicesGet, (ctx, { params }) => s.getSupplierInvoice(ctx, params.spId, params.id));
    r.scoped(supplierInvoicesCreate, (ctx, { params, body }) => s.createSupplierInvoice(ctx, params.spId, body));
    r.scoped(supplierInvoicesUpdate, (ctx, { params, body }) => s.updateSupplierInvoice(ctx, params.spId, params.id, body));
    r.scoped(supplierInvoicesDelete, (ctx, { params }) => s.deleteSupplierInvoice(ctx, params.spId, params.id));
  }
}
