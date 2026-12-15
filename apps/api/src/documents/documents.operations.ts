import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  creditsBuyPack, creditsGet, creditsLedger, documentsConfirm, documentsDiscard, documentsGet, documentsList, documentsManual, documentsQuote,
  documentsRegister, documentsScan, documentsUploadUrls,
} from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { CreditsService } from './credits.service';
import { DocumentsService } from './documents.service';

/** Handlers hold no business logic: validate (done by the registrar) → authorize → call the service (tech spec 02 §2.1). */
@Injectable()
export class DocumentsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(DocumentsService) private readonly documents: DocumentsService,
    @Inject(CreditsService) private readonly credits: CreditsService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const d = this.documents;
    const c = this.credits;
    r.scoped(documentsUploadUrls, (ctx, { params, body }) => d.uploadUrls(ctx, params.spId, body.kind, body.files));
    r.scoped(documentsRegister, (ctx, { params, body }) => d.register(ctx, params.spId, body.document_ids));
    r.scoped(documentsQuote, (ctx, { params, body }) => d.quote(ctx, params.spId, body.document_ids));
    r.scoped(documentsScan, (ctx, { params, body }) => d.scan(ctx, params.spId, body.document_ids, body.partial));
    r.scoped(documentsManual, (ctx, { params, body }) => d.manual(ctx, params.spId, body.document_ids));
    r.scoped(documentsList, (ctx, { params, body }) => d.list(ctx, params.spId, body));
    r.scoped(documentsGet, (ctx, { params }) => d.get(ctx, params.spId, params.id));
    r.scoped(documentsConfirm, (ctx, { params, body }) => d.confirm(ctx, params.spId, params.id, body));
    r.scoped(documentsDiscard, async (ctx, { params }) => {
      await d.discard(ctx, params.spId, params.id);
      return { ok: true as const };
    });
    r.scoped(creditsGet, (ctx) => c.summary(ctx.tx, ctx.firmId), { provision: (ctx) => c.ensureGrant(ctx.tx, ctx.firmId) });
    r.scoped(creditsLedger, (ctx, { body }) => c.list(ctx.tx, body));
    r.scoped(creditsBuyPack, (ctx, { body }) => c.buyPack(ctx, body.pack));
  }
}
