import { Global, Inject, Injectable, Logger, Module, type DynamicModule, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Database, schema, sql } from '@sp/db';
import { runsBackground, type Env } from '../env';
import { verifyAuditChain, type ChainReport } from '../platform/audit';
import { DATABASE, ENV } from '../platform/tokens';
import type { ErrorReporter } from './errors-report';
import type { SecurityServices } from './security';
import { SECURITY } from './tokens';

const VERIFY_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Walks every firm's audit hash chain on a schedule and reports a broken one (tech spec 05 §5.1 `maintenance`).
 * The logged head (seq, hash) per firm is what an operator compares across runs to notice removed tail rows.
 */
@Injectable()
export class AuditChainVerifier implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AuditChain');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(SECURITY) private readonly security: SecurityServices,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test' || this.env.MAINTENANCE === 'off' || !runsBackground(this.env)) return;
    this.timer = setInterval(() => void this.verifyAll().catch((err: unknown) => this.log.error(err)), VERIFY_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async verifyAll(reporter: ErrorReporter = this.security.reporter): Promise<Array<{ firmId: string; report: ChainReport }>> {
    return this.db.runCrossFirm('audit hash chain verification', async (tx) => {
      const firms = await tx.selectDistinct({ firmId: schema.auditEvent.firmId }).from(schema.auditEvent).where(sql`${schema.auditEvent.seq} IS NOT NULL`);
      const out: Array<{ firmId: string; report: ChainReport }> = [];
      for (const { firmId } of firms) {
        const report = await verifyAuditChain(tx, firmId);
        out.push({ firmId, report });
        if (report.ok) this.log.log(`firm ${firmId}: ${report.checked} events, head ${report.head?.seq ?? 0}`);
        else {
          this.log.error(`firm ${firmId}: audit chain broken at seq ${report.brokenAtSeq} (${report.reason})`);
          reporter.capture(new Error(`audit chain broken: firm ${firmId} seq ${report.brokenAtSeq} ${report.reason}`));
        }
      }
      return out;
    });
  }
}

@Global()
@Module({})
export class SecurityModule {
  static forRoot(security: SecurityServices): DynamicModule {
    return {
      module: SecurityModule,
      providers: [{ provide: SECURITY, useValue: security }, AuditChainVerifier],
      exports: [SECURITY, AuditChainVerifier],
    };
  }
}
