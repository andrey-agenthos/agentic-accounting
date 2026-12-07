import { Global, Inject, Injectable, Module, type DynamicModule, type OnModuleDestroy } from '@nestjs/common';
import { Database } from '@sp/db';
import type { Env } from '../env';
import { createAuth } from './auth';
import { AuthOperations } from './auth.operations';
import { OperationRegistrar } from './operation-registrar';
import { OperationRegistry } from './operations';
import { AUTH, DATABASE, ENV } from './tokens';

/** Closes the connection pools when the application shuts down. */
@Injectable()
class PlatformShutdown implements OnModuleDestroy {
  constructor(@Inject(DATABASE) private readonly db: Database) {}
  onModuleDestroy(): Promise<void> {
    return this.db.close();
  }
}

@Global()
@Module({})
export class PlatformModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: PlatformModule,
      providers: [
        { provide: ENV, useValue: env },
        { provide: DATABASE, inject: [ENV], useFactory: (e: Env) => new Database({ url: e.DATABASE_URL, systemUrl: e.DATABASE_SYSTEM_URL }) },
        { provide: AUTH, inject: [DATABASE, ENV], useFactory: (db: Database, e: Env) => createAuth(db, e) },
        OperationRegistry,
        OperationRegistrar,
        AuthOperations,
        PlatformShutdown,
      ],
      exports: [ENV, DATABASE, AUTH, OperationRegistry],
    };
  }
}
