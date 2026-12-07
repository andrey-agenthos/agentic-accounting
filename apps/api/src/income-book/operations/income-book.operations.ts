import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { incomeBookCreate, incomeBookFromPayment, incomeBookGet, incomeBookList, incomeBookStorno, incomeBookSummary, incomeBookUpdate, AppError } from '@sp/contracts';
import { OperationRegistry } from '../../platform/operations';
import { IncomeBookService } from '../service/income-book.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class IncomeBookOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(IncomeBookService) private readonly service: IncomeBookService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(incomeBookList, (ctx, { params, body }) => s.list(ctx, params.spId, body));
    r.scoped(incomeBookSummary, (ctx, { params, body }) => s.summary(ctx, params.spId, body.year));
    r.scoped(incomeBookGet, (ctx, { params }) => s.get(ctx, params.spId, params.id));
    r.scoped(incomeBookCreate, (ctx, { params, body }) => s.create(ctx, params.spId, body));
    r.scoped(incomeBookFromPayment, async (ctx, { params, body }) => (await s.createFromPayment(ctx, params.spId, body.payment_id)) ?? Promise.reject(new AppError('INVALID_STATE')));
    r.scoped(incomeBookUpdate, (ctx, { params, body }) => s.update(ctx, params.spId, params.id, body));
    r.scoped(incomeBookStorno, (ctx, { params }) => s.storno(ctx, params.spId, params.id));
  }
}
