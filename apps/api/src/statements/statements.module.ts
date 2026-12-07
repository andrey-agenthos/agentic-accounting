import { Module, forwardRef } from '@nestjs/common';
import { MatchingModule } from '../matching/matching.module';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import { InProcessEventHub } from './adapters/event-hub';
import { RedisEventHub } from './adapters/redis-event-hub';
import { createRedis } from '../platform/redis';
import { FakeDocumentParser } from './adapters/fake-parser';
import { LocalStorage, MemoryStorage } from './adapters/storage';
import { NoopUploadScanner } from './adapters/stubs';
import { DOCUMENT_PARSER, EVENT_HUB, STORAGE, UPLOAD_SCANNER } from './ports';
import { StatementProcessor } from './processing/statement-processor';
import { StatementsHttp } from './statements.http';
import { StatementsOperations } from './statements.operations';
import { StatementsRepository } from './statements.repository';
import { StatementsService } from './statements.service';
import { TransactionsService } from './transactions.service';

/**
 * Bank statements, transactions and the review queue. Adapters bound here: local or in-memory storage (R2 later), the
 * fake VorxOS parser (no network), an in-process event hub and an in-process queue worker. The matching engine and
 * the statement hooks come from the matching module. Each is replaced by binding another class to its token.
 */
@Module({
  imports: [forwardRef(() => MatchingModule)],
  providers: [
    StatementsRepository, StatementsService, TransactionsService, StatementsOperations, StatementsHttp, StatementProcessor,
    {
      provide: STORAGE,
      inject: [ENV],
      useFactory: (e: Env) => (e.STORAGE_DRIVER === 'memory' || e.NODE_ENV === 'test' ? new MemoryStorage(e.AUTH_SECRET, '') : new LocalStorage(e.AUTH_SECRET, '', e.STORAGE_DIR)),
    },
    { provide: DOCUMENT_PARSER, useClass: FakeDocumentParser },
    { provide: UPLOAD_SCANNER, useClass: NoopUploadScanner },
    // Redis pub/sub when REDIS_URL is set (the worker publishes, every API instance streams), in-process otherwise.
    { provide: EVENT_HUB, inject: [ENV], useFactory: (e: Env) => (e.REDIS_URL ? new RedisEventHub(createRedis(e.REDIS_URL, { name: 'sp-hub-pub' }), createRedis(e.REDIS_URL, { name: 'sp-hub-sub' }), `${e.QUEUE_PREFIX}:`) : new InProcessEventHub()) },
    // The concrete fake is also provided by class so tests can reach and program it.
    { provide: FakeDocumentParser, useExisting: DOCUMENT_PARSER },
    { provide: MemoryStorage, useExisting: STORAGE },
  ],
  // Shared with the documents and notifications slices (same storage, scanner and live stream).
  exports: [STORAGE, UPLOAD_SCANNER, EVENT_HUB, StatementsRepository],
})
export class StatementsModule {}
