import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  customersArchive, customersCreate, customersDelete, customersGet, customersList, customersUnarchive, customersUpdate,
} from '@sp/contracts';
import { OperationRegistry } from '../../platform/operations';
import { CustomersService } from '../service/customers.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class CustomersOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(CustomersService) private readonly service: CustomersService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(customersList, (ctx, { params, body }) => s.list(ctx, params.spId, body));
    r.scoped(customersGet, (ctx, { params }) => s.get(ctx, params.spId, params.id));
    r.scoped(customersCreate, (ctx, { params, body }) => s.create(ctx, params.spId, body));
    r.scoped(customersUpdate, (ctx, { params, body }) => s.update(ctx, params.spId, params.id, body));
    r.scoped(customersArchive, (ctx, { params, body }) => s.archive(ctx, params.spId, params.id, body.expected_version));
    r.scoped(customersUnarchive, (ctx, { params, body }) => s.unarchive(ctx, params.spId, params.id, body.expected_version));
    r.scoped(customersDelete, async (ctx, { params }) => {
      await s.delete(ctx, params.spId, params.id);
      return { ok: true as const };
    });
  }
}
