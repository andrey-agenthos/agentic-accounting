import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  statementUploadsList, statementsBook, statementsCountBoth, statementsCreate, statementsDelete, statementsGet,
  statementsList, statementsResolveWarning, statementsUploadUrls, transactionsGet, transactionsList, firmTransactionsList, firmTransactionsSummary,
} from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { StatementsService } from './statements.service';
import { TransactionsService } from './transactions.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class StatementsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(StatementsService) private readonly statements: StatementsService,
    @Inject(TransactionsService) private readonly transactions: TransactionsService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.statements;
    const t = this.transactions;
    r.scoped(statementsUploadUrls, (ctx, { params, body }) => s.uploadUrls(ctx, params.spId, body.files));
    r.scoped(statementsCreate, (ctx, { params, body }) => s.create(ctx, params.spId, body.upload_ids));
    r.scoped(statementUploadsList, (ctx, { params }) => s.uploads(ctx, params.spId));
    r.scoped(statementsList, (ctx, { params, body }) => s.list(ctx, params.spId, body));
    r.scoped(statementsGet, (ctx, { params }) => s.get(ctx, params.spId, params.id));
    r.scoped(statementsBook, (ctx, { params, body }) => s.book(ctx, params.spId, params.id, body.expected_version));
    r.scoped(statementsCountBoth, (ctx, { params }) => s.countBoth(ctx, params.spId, params.id));
    r.scoped(statementsResolveWarning, (ctx, { params }) => s.resolveWarning(ctx, params.spId, params.id, params.index));
    r.scoped(statementsDelete, async (ctx, { params }) => {
      await s.delete(ctx, params.spId, params.id);
      return { ok: true as const };
    });
    r.scoped(transactionsList, (ctx, { params, body }) => t.list(ctx, params.spId, body));
    r.scoped(transactionsGet, (ctx, { params }) => t.get(ctx, params.spId, params.id));
    r.scoped(firmTransactionsList, (ctx, { body }) => t.listFirm(ctx, body));
    r.scoped(firmTransactionsSummary, (ctx) => t.firmSummary(ctx));
  }
}
