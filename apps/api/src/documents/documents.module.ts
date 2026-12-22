import { PdvModule } from '../pdv/pdv.module';
import { Module } from '@nestjs/common';
import { InvoicesModule } from '../invoices/invoices.module';
import { MatchingModule } from '../matching/matching.module';
import { StatementsModule } from '../statements/statements.module';
import { FakeOcrProvider } from './adapters/fake-ocr';
import { UnconfiguredOcrProvider } from './adapters/unconfigured-ocr';
import { VorxosOcrProvider } from './adapters/vorxos-ocr';
import { VORXOS_CLIENT, type VorxosClient } from '../statements/adapters/vorxos/client';
import { ENV } from '../platform/tokens';
import type { Env } from '../env';
import { CreditsService } from './credits.service';
import { DocumentsOperations } from './documents.operations';
import { DocumentProcessor } from './documents.processor';
import { DocumentsRepository } from './documents.repository';
import { DocumentsService } from './documents.service';
import { OCR_PROVIDER } from './ports';

/**
 * Document upload, OCR and credits (business 09). Adapters bound here: the fake VorxOS OCR (no network, no credits);
 * there is no pack purchase until billing sells packs through Stripe (business 9.2). Storage, the upload scanner and the event hub are the statements slice's. Each is
 * replaced by binding another class to its token.
 */
@Module({
  imports: [StatementsModule, InvoicesModule, PdvModule, MatchingModule],
  providers: [
    DocumentsRepository, CreditsService, DocumentsService, DocumentProcessor, DocumentsOperations,
    { provide: OCR_PROVIDER, inject: [ENV, VORXOS_CLIENT], useFactory: (e: Env, c: VorxosClient | null) => {
        if (c) return new VorxosOcrProvider(c);
        // The fake invents document fields whatever the file holds: never in production.
        return e.NODE_ENV === 'production' ? new UnconfiguredOcrProvider() : new FakeOcrProvider();
      },
    },
    // The concrete fake is also provided by class so tests can reach it.
    { provide: FakeOcrProvider, useExisting: OCR_PROVIDER },
  ],
})
export class DocumentsModule {}
