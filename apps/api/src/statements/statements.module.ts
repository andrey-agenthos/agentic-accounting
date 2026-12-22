import { Module, forwardRef } from '@nestjs/common';
import { MatchingModule } from '../matching/matching.module';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import { InProcessEventHub } from './adapters/event-hub';
import { RedisEventHub } from './adapters/redis-event-hub';
import { createRedis } from '../platform/redis';
import { FakeDocumentParser } from './adapters/fake-parser';
import { FakeStatementDuplicates } from './adapters/fake-duplicates';
import { UnconfiguredDocumentParser } from './adapters/unconfigured-parser';
import { R2Storage } from './adapters/r2-storage';
import { VORXOS_CLIENT, VorxosClient } from './adapters/vorxos/client';
import { VorxosDuplicates } from './adapters/vorxos/duplicates';
import { VorxosParser } from './adapters/vorxos/parser';
import { VorxosEmailEventSink, VorxosWebhookHttp } from './adapters/vorxos/webhook';
import { LocalStorage, MemoryStorage } from './adapters/storage';
import { NoopUploadScanner } from './adapters/stubs';
import { DOCUMENT_PARSER, EVENT_HUB, STATEMENT_DUPLICATES, STORAGE, UPLOAD_SCANNER, type Storage } from './ports';
import { StatementProcessor } from './processing/statement-processor';
import { StatementPurger } from './processing/statement-purger';
import { StatementBooking } from './statement-booking';
import { StatementDuplicateGuard } from './statement-duplicate-guard';
import { StatementsHttp } from './statements.http';
import { StatementsOperations } from './statements.operations';
import { StatementsRepository } from './statements.repository';
import { StatementsService } from './statements.service';
import { TransactionsService } from './transactions.service';

/**
 * Bank statements, transactions and the review queue. Adapters bound here: R2, local or in-memory storage, the
 * fake VorxOS parser (no network), an in-process event hub and an in-process queue worker. The matching engine and
 * the statement hooks come from the matching module. Each is replaced by binding another class to its token.
 */
@Module({
  imports: [forwardRef(() => MatchingModule)],
  providers: [
    StatementsRepository, StatementBooking, StatementDuplicateGuard, StatementsService, TransactionsService, StatementsOperations, StatementsHttp, StatementProcessor, StatementPurger, VorxosWebhookHttp,
    {
      provide: STORAGE,
      inject: [ENV],
      useFactory: (e: Env) => {
        if (e.NODE_ENV !== 'test' && e.STORAGE_DRIVER === 'r2') {
          return new R2Storage({ accountId: e.R2_ACCOUNT_ID!, accessKeyId: e.R2_ACCESS_KEY_ID!, secretAccessKey: e.R2_SECRET_ACCESS_KEY!, bucket: e.R2_BUCKET!, endpoint: e.R2_ENDPOINT });
        }
        return e.STORAGE_DRIVER === 'memory' || e.NODE_ENV === 'test' ? new MemoryStorage(e.AUTH_SECRET, '') : new LocalStorage(e.AUTH_SECRET, '', e.STORAGE_DIR);
      },
    },
    {
      provide: VORXOS_CLIENT,
      inject: [ENV],
      useFactory: (e: Env) => e.PARSER_DRIVER === 'vorxos'
        ? new VorxosClient({ baseUrl: e.VORXOS_BASE_URL!, apiKey: e.VORXOS_API_KEY!, webhookSecret: e.VORXOS_WEBHOOK_SECRET! })
        : null,
    },
    { provide: DOCUMENT_PARSER, inject: [ENV, VORXOS_CLIENT], useFactory: (e: Env, c: VorxosClient | null) => {
        if (c) return new VorxosParser(c);
        // The fake invents statements whatever the file holds: never in production.
        return e.NODE_ENV === 'production' ? new UnconfiguredDocumentParser() : new FakeDocumentParser();
      },
    },
    {
      provide: STATEMENT_DUPLICATES,
      inject: [ENV, VORXOS_CLIENT],
      useFactory: (e: Env, c: VorxosClient | null) => {
        const fake = new FakeStatementDuplicates();
        // Production without the provider: nobody can say there is no duplicate, so nothing is booked.
        if (!c && e.NODE_ENV === 'production') fake.unreachable = true;
        return c ? new VorxosDuplicates(c) : fake;
      },
    },
    { provide: FakeStatementDuplicates, useExisting: STATEMENT_DUPLICATES },
    { provide: UPLOAD_SCANNER, useClass: NoopUploadScanner },
    VorxosEmailEventSink,
    // Redis pub/sub when REDIS_URL is set (the worker publishes, every API instance streams), in-process otherwise.
    { provide: EVENT_HUB, inject: [ENV], useFactory: (e: Env) => (e.REDIS_URL ? new RedisEventHub(createRedis(e.REDIS_URL, { name: 'sp-hub-pub' }), createRedis(e.REDIS_URL, { name: 'sp-hub-sub' }), `${e.QUEUE_PREFIX}:`) : new InProcessEventHub()) },
    // The concrete fake is also provided by class so tests can reach and program it.
    { provide: FakeDocumentParser, useExisting: DOCUMENT_PARSER },
    { provide: MemoryStorage, useExisting: STORAGE },
  ],
  // Shared with the documents and notifications slices (same storage, scanner and live stream).
  exports: [STORAGE, UPLOAD_SCANNER, EVENT_HUB, StatementsRepository, StatementBooking, StatementDuplicateGuard, TransactionsService, VORXOS_CLIENT, VorxosEmailEventSink, StatementProcessor, DOCUMENT_PARSER, FakeDocumentParser],
})
export class StatementsModule {}
