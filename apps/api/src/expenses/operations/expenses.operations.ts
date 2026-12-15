import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  categoriesArchive, categoriesCreate, categoriesFirmList, categoriesMerge, categoriesRestore, categoriesUpdate,
  expenseCategoriesList, expensesCategorize, expensesCreate, expensesDelete, expensesGet, expensesLinkCandidates, expensesList, expensesSimilar,
  expensesSummary, expensesUpdate,
} from '@sp/contracts';
import { OperationRegistry } from '../../platform/operations';
import { CategoriesService } from '../service/categories.service';
import { ExpensesService } from '../service/expenses.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class ExpensesOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(ExpensesService) private readonly expenses: ExpensesService,
    @Inject(CategoriesService) private readonly categories: CategoriesService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.expenses;
    const c = this.categories;
    r.scoped(expensesList, (ctx, { params, body }) => s.list(ctx, params.spId, body));
    r.scoped(expensesSummary, (ctx, { params, body }) => s.summary(ctx, params.spId, body.from, body.to));
    r.scoped(expensesLinkCandidates, (ctx, { params, body }) => s.linkCandidates(ctx, params.spId, body.date, body.amount, body.currency));
    r.scoped(expensesGet, (ctx, { params }) => s.get(ctx, params.spId, params.id));
    r.scoped(expensesCreate, (ctx, { params, body }) => s.create(ctx, params.spId, body));
    r.scoped(expensesUpdate, (ctx, { params, body }) => s.update(ctx, params.spId, params.id, body));
    r.scoped(expensesCategorize, (ctx, { params, body }) => s.categorize(ctx, params.spId, body));
    r.scoped(expensesSimilar, (ctx, { params, body }) => s.similar(ctx, params.spId, params.id, body.category_id));
    r.scoped(expensesDelete, async (ctx, { params }) => ({ ok: true as const, ...(await s.delete(ctx, params.spId, params.id)) }));
    r.scoped(expenseCategoriesList, (ctx, { params }) => c.listForSp(ctx, params.spId), { provision: (ctx) => c.ensureSeeded(ctx) });
    r.scoped(categoriesFirmList, (ctx) => c.listForFirm(ctx));
    r.scoped(categoriesCreate, (ctx, { body }) => c.create(ctx, body));
    r.scoped(categoriesUpdate, (ctx, { params, body }) => c.update(ctx, params.id, body));
    r.scoped(categoriesArchive, (ctx, { params, body }) => c.archive(ctx, params.id, body.expected_version));
    r.scoped(categoriesRestore, (ctx, { params, body }) => c.restore(ctx, params.id, body.expected_version));
    r.scoped(categoriesMerge, (ctx, { params, body }) => c.merge(ctx, params.id, body.into_id, body.expected_version));
  }
}
