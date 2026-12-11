import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { kpoList, kpoSummary, krList, krSummary, kssAssetCreate, kssAssetDelete, kssAssetDispose, kssAssetGet, kssAssets, kssDepreciate, kssEntries } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { BooksService } from './books.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class BooksOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(BooksService) private readonly service: BooksService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(krList, (ctx, { params, body }) => s.krList(ctx, params.spId, body));
    r.scoped(krSummary, (ctx, { params, body }) => s.krSummary(ctx, params.spId, body.year));
    r.scoped(kpoList, (ctx, { params, body }) => s.kpoList(ctx, params.spId, body));
    r.scoped(kpoSummary, (ctx, { params, body }) => s.kpoSummary(ctx, params.spId, body.year));
    r.scoped(kssEntries, (ctx, { params, body }) => s.kssEntries(ctx, params.spId, body));
    r.scoped(kssAssets, (ctx, { params, body }) => s.kssAssets(ctx, params.spId, body));
    r.scoped(kssAssetGet, (ctx, { params }) => s.asset(ctx, params.spId, params.id));
    r.scoped(kssAssetCreate, (ctx, { params, body }) => s.createAsset(ctx, params.spId, body));
    r.scoped(kssAssetDispose, (ctx, { params, body }) => s.disposeAsset(ctx, params.spId, params.id, body));
    r.scoped(kssAssetDelete, (ctx, { params }) => s.deleteAsset(ctx, params.spId, params.id));
    r.scoped(kssDepreciate, (ctx, { params, body }) => s.depreciate(ctx, params.spId, body.year));
  }
}
