import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { booksPdf, kpoList, kpoOpeningCreate, kpoOpeningDelete, kpoOpeningList, kpoOpeningUpdate, kpoSummary, krList, krSummary, kssAssetCreate, kssAssetDelete, kssAssetDispose, kssAssetGet, kssAssetUndispose, kssAssetUpdate, kssAssets, kssDepreciate, kssEntries } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { BooksService } from './books.service';
import { BookPdfService } from './pdf/book-pdf.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class BooksOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(BooksService) private readonly service: BooksService,
    @Inject(BookPdfService) private readonly pdf: BookPdfService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(booksPdf, (ctx, { params, body }) => this.pdf.render(ctx, params.spId, body.book, body.year, body.script));
    r.scoped(kpoOpeningList, (ctx, { params }) => s.openingItems(ctx, params.spId));
    r.scoped(kpoOpeningCreate, (ctx, { params, body }) => s.createOpening(ctx, params.spId, body));
    r.scoped(kpoOpeningUpdate, (ctx, { params, body }) => s.updateOpening(ctx, params.spId, params.id, body));
    r.scoped(kpoOpeningDelete, (ctx, { params }) => s.deleteOpening(ctx, params.spId, params.id));
    r.scoped(krList, (ctx, { params, body }) => s.krList(ctx, params.spId, body));
    r.scoped(krSummary, (ctx, { params, body }) => s.krSummary(ctx, params.spId, body.year));
    r.scoped(kpoList, (ctx, { params, body }) => s.kpoList(ctx, params.spId, body));
    r.scoped(kpoSummary, (ctx, { params, body }) => s.kpoSummary(ctx, params.spId, body.year));
    r.scoped(kssEntries, (ctx, { params, body }) => s.kssEntries(ctx, params.spId, body));
    r.scoped(kssAssets, (ctx, { params, body }) => s.kssAssets(ctx, params.spId, body));
    r.scoped(kssAssetGet, (ctx, { params }) => s.asset(ctx, params.spId, params.id));
    r.scoped(kssAssetCreate, (ctx, { params, body }) => s.createAsset(ctx, params.spId, body));
    r.scoped(kssAssetUpdate, (ctx, { params, body }) => s.updateAsset(ctx, params.spId, params.id, body));
    r.scoped(kssAssetDispose, (ctx, { params, body }) => s.disposeAsset(ctx, params.spId, params.id, body));
    r.scoped(kssAssetUndispose, (ctx, { params, body }) => s.undisposeAsset(ctx, params.spId, params.id, body.expected_version));
    r.scoped(kssAssetDelete, (ctx, { params }) => s.deleteAsset(ctx, params.spId, params.id));
    r.scoped(kssDepreciate, (ctx, { params, body }) => s.depreciate(ctx, params.spId, body.year));
  }
}
