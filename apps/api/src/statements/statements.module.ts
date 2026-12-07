import { Module } from '@nestjs/common';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import { InProcessEventHub } from './adapters/event-hub';
import { FakeDocumentParser } from './adapters/fake-parser';
import { SimpleMatchingEngine } from './adapters/simple-matching-engine';
import { LocalStorage, MemoryStorage } from './adapters/storage';
import { NoopUploadScanner, StubInvoiceRead } from './adapters/stubs';
import { DOCUMENT_PARSER, EVENT_HUB, INVOICE_READ, MATCHING_ENGINE, STORAGE, UPLOAD_SCANNER } from './ports';
import { StatementProcessor } from './processing/statement-processor';
import { StatementsHttp } from './statements.http';
import { StatementsOperations } from './statements.operations';
import { StatementsRepository } from './statements.repository';
import { StatementsService } from './statements.service';
import { TransactionsService } from './transactions.service';

/**
 * Bank statements, transactions and the review queue. Adapters bound here: local or in-memory storage (R2 later), the
 * fake VorxOS parser (no network), the in-house matching engine, a stub for the invoices read port, an in-process
 * event hub and an in-process queue worker. Each is replaced by binding another class to its token.
 */
@Module({
  providers: [
    StatementsRepository, StatementsService, TransactionsService, StatementsOperations, StatementsHttp, StatementProcessor,
    {
      provide: STORAGE,
      inject: [ENV],
      useFactory: (e: Env) => (e.STORAGE_DRIVER === 'memory' || e.NODE_ENV === 'test' ? new MemoryStorage(e.AUTH_SECRET, '') : new LocalStorage(e.AUTH_SECRET, '', e.STORAGE_DIR)),
    },
    { provide: DOCUMENT_PARSER, useClass: FakeDocumentParser },
    { provide: UPLOAD_SCANNER, useClass: NoopUploadScanner },
    { provide: INVOICE_READ, useClass: StubInvoiceRead },
    { provide: MATCHING_ENGINE, useClass: SimpleMatchingEngine },
    { provide: EVENT_HUB, useClass: InProcessEventHub },
    // The concrete fake and stub are also provided by class so tests can reach and program them.
    { provide: FakeDocumentParser, useExisting: DOCUMENT_PARSER },
    { provide: StubInvoiceRead, useExisting: INVOICE_READ },
    { provide: MemoryStorage, useExisting: STORAGE },
  ],
  // Shared with the documents and notifications slices (same storage, scanner and live stream).
  exports: [STORAGE, UPLOAD_SCANNER, EVENT_HUB],
})
export class StatementsModule {}
