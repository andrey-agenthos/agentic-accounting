import { PdvModule } from '../pdv/pdv.module';
import { Module } from '@nestjs/common';
import { InvoicesModule } from '../invoices/invoices.module';
import { StatementsModule } from '../statements/statements.module';
import { FakeOcrProvider, StubCreditBilling } from './adapters/fake-ocr';
import { VorxosOcrProvider } from './adapters/vorxos-ocr';
import { VORXOS_CLIENT, type VorxosClient } from '../statements/adapters/vorxos/client';
import { STORAGE, type Storage } from '../statements/ports';
import { ENV } from '../platform/tokens';
import type { Env } from '../env';
import { CreditsService } from './credits.service';
import { DocumentsOperations } from './documents.operations';
import { DocumentProcessor } from './documents.processor';
import { DocumentsRepository } from './documents.repository';
import { DocumentsService } from './documents.service';
import { CREDIT_BILLING, OCR_PROVIDER } from './ports';

/**
 * Document upload, OCR and credits (business 09). Adapters bound here: the fake VorxOS OCR (no network, no credits) and
 * a billing stub that charges nothing; storage, the upload scanner and the event hub are the statements slice's. Each is
 * replaced by binding another class to its token.
 */
@Module({
  imports: [StatementsModule, InvoicesModule, PdvModule],
  providers: [
    DocumentsRepository, CreditsService, DocumentsService, DocumentProcessor, DocumentsOperations,
    { provide: OCR_PROVIDER, inject: [ENV, VORXOS_CLIENT, STORAGE], useFactory: (e: Env, c: VorxosClient | null, s: Storage) => (c ? new VorxosOcrProvider(c, s, e.API_BASE_URL) : new FakeOcrProvider()) },
    { provide: CREDIT_BILLING, useClass: StubCreditBilling },
    // The concrete fake is also provided by class so tests can reach it.
    { provide: FakeOcrProvider, useExisting: OCR_PROVIDER },
  ],
})
export class DocumentsModule {}
