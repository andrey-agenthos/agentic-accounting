import { Global, Inject, Injectable, Logger, Module, type DynamicModule, type OnModuleDestroy } from '@nestjs/common';
import { Database } from '@sp/db';
import type { Env } from '../env';
import { runsBackground } from '../env';
import { InProcessJobs } from '../obligations/jobs';
import { JOBS, type Jobs } from '../obligations/ports';
import type { SecurityServices } from '../security/security';
import { BullJobs } from './bull-jobs';
import { createRedis } from './redis';
import { createAuth } from './auth';
import { AuthOperations } from './auth.operations';
import { OperationRegistrar } from './operation-registrar';
import { OperationRegistry } from './operations';
import { isAddressSuppressed } from '../email/suppression';
import { LogEmailTransport, ResendEmailTransport, SuppressionAwareTransport, type EmailTransport } from './email';
import { AUTH, DATABASE, EMAIL, ENV } from './tokens';
import { configureEmailBrand } from '@sp/email';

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
  static forRoot(env: Env, overrides: { email?: EmailTransport; security?: SecurityServices } = {}): DynamicModule {
    // The email logo is served by the web app (apps/web/public/brand).
    configureEmailBrand({ assetsOrigin: env.WEB_ORIGINS[0] ?? '' });
    return {
      module: PlatformModule,
      providers: [
        { provide: ENV, useValue: env },
        {
          provide: DATABASE,
          inject: [ENV],
          useFactory: (e: Env) => {
            const log = new Logger('Database');
            return new Database({
              url: e.DATABASE_URL,
              systemUrl: e.DATABASE_SYSTEM_URL,
              onPoolError: (err, pool) => log.warn(`${pool} pool: idle client error: ${err.message}`),
            });
          },
        },
        { provide: AUTH, inject: [DATABASE, ENV], useFactory: (db: Database, e: Env) => createAuth(db, e) },
        {
          provide: EMAIL,
          inject: [DATABASE],
          useFactory: (db: Database): EmailTransport => {
            if (overrides.email) return overrides.email;
            if (env.EMAIL_DRIVER !== 'resend' || !env.RESEND_API_KEY) return new LogEmailTransport();
            const resend = new ResendEmailTransport(env.RESEND_API_KEY, env.EMAIL_FROM, env.RESEND_API_URL ? { baseUrl: env.RESEND_API_URL } : {});
            return new SuppressionAwareTransport(resend, (address) => isAddressSuppressed(db, address));
          },
        },
        { provide: JOBS, inject: [ENV], useFactory: (e: Env): Jobs => createJobs(e, overrides.security) },
        OperationRegistry,
        OperationRegistrar,
        AuthOperations,
        PlatformShutdown,
      ],
      exports: [ENV, DATABASE, AUTH, EMAIL, JOBS, OperationRegistry],
    };
  }
}

/**
 * Background jobs (tech spec 05 §5.1): BullMQ on Redis when `REDIS_URL` is set, the in-process adapter otherwise.
 * The statement queue stays at concurrency 1, and `vorxos` carries the platform-wide provider rate (business 11.1).
 */
function createJobs(env: Env, security?: SecurityServices): Jobs {
  if (!env.REDIS_URL) {
    return new InProcessJobs({ immediate: env.NODE_ENV === 'test', tick: env.NODE_ENV !== 'test' && env.STATEMENT_WORKER === 'on' && !!env.DATABASE_SYSTEM_URL });
  }
  return new BullJobs({
    connection: createRedis(env.REDIS_URL, { blocking: true, name: `sp-jobs-${env.PROCESS_ROLE}` }),
    ownsConnection: true,
    runWorkers: runsBackground(env),
    prefix: env.QUEUE_PREFIX,
    concurrency: { statements: 1 },
    limiters: { vorxos: { max: env.STMT_PROVIDER_JOBS_PER_MIN, duration: 60_000 } },
    onFinalFailure: ({ name, error, data }) => security?.reporter.capture(error, { route: `job:${name}`, release: env.APP_RELEASE }),
  });
}
