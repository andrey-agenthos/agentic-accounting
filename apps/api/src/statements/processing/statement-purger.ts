import { Inject, Injectable, Logger, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { sql, type Database, type Tx } from '@sp/db';
import { runsBackground, type Env } from '../../env';
import { JOBS, type Jobs } from '../../obligations/ports';
import { recordAudit } from '../../platform/audit';
import { DATABASE, ENV } from '../../platform/tokens';
import { DOCUMENT_PARSER, STORAGE, type DocumentParser, type StatementKey, type Storage } from '../ports';

type Due = { id: string; firmId: string; spId: string; storageKey: string; source: string; jobId: string | null; empty: boolean };
type Deleted = StatementKey & { id: string };

/** Repeatable BullMQ job in the `statements` queue. */
const PURGE_JOB = 'statements.purge';
const EVERY_MS = 60_000;
const BATCH = 50;

/**
 * Makes a deleted statement permanent (business 11.10): deletes VorxOS's copy, then our file, then the rows. The `DELETED`
 * rows are the durable queue, so a provider that cannot be reached is tried again on every pass and nothing is lost by a
 * restart. Every step may run twice.
 *
 * An uploaded file has one VorxOS job, which goes with its last statement. An email's job may hold statements of several
 * SPs and other documents, so there each deleted statement is removed by itself and the rest stays.
 */
@Injectable()
export class StatementPurger implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('StatementPurger');
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(DOCUMENT_PARSER) private readonly parser: DocumentParser,
    @Optional() @Inject(JOBS) private readonly jobs?: Jobs,
  ) {}

  /** Same switches as the statement queue (`StatementProcessor`); tests call `run()`. */
  private get enabled(): boolean {
    return this.env.STATEMENT_WORKER === 'on' && this.env.NODE_ENV !== 'test' && !!this.env.DATABASE_SYSTEM_URL;
  }
  private get durable(): boolean {
    return !!this.jobs?.durable && this.enabled;
  }
  private get auto(): boolean {
    return this.enabled && runsBackground(this.env);
  }
  onModuleInit(): void {
    if (this.durable) this.jobs!.repeat(PURGE_JOB, { everyMs: EVERY_MS }, async () => void (await this.run()));
    else if (this.auto) this.timer = setInterval(() => void this.run(), EVERY_MS).unref();
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
  /** After a deletion, so the file does not wait for the next pass. */
  kick(): void {
    if (this.durable) void this.jobs!.enqueue(PURGE_JOB, {}, { delayMs: 0, jobId: `${PURGE_JOB}-kick` }).catch((err: unknown) => this.log.warn(`kick failed: ${String(err)}`));
    else if (this.auto) setImmediate(() => void this.run());
  }

  /** One pass; returns how many uploads were dealt with. Never overlaps itself. */
  async run(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const due = await this.db.runCrossFirm('statement purge: list deleted statements whose file is not deleted yet', async (tx) =>
        (await tx.execute(sql`SELECT u.id, u.firm_id AS "firmId", u.sp_id AS "spId", u.storage_key AS "storageKey", u.source, u.provider_job_id AS "jobId", u.status = 'DELETED' AS empty
          FROM statement_upload u
          WHERE u.status = 'DELETED' OR (u.source = 'EMAIL' AND EXISTS (SELECT 1 FROM statement s WHERE s.upload_id = u.id AND s.status = 'DELETED'))
          ORDER BY u.updated_at, u.id LIMIT ${BATCH}`)).rows as Due[]);
      let done = 0;
      for (const u of due) {
        try {
          await this.one(u);
          done++;
        } catch (err) {
          this.log.error(`deleting the files of upload ${u.id} (VorxOS job ${u.jobId ?? 'none'}) failed, will be tried again: ${err instanceof Error ? err.message : String(err)}`);
          // To the back of the queue, so one that keeps failing never holds up the others.
          await this.scoped(u.firmId, (tx) => tx.execute(sql`UPDATE statement_upload SET updated_at = now() WHERE id = ${u.id}`));
        }
      }
      return done;
    } catch (err) {
      this.log.error(err instanceof Error ? err.stack : String(err));
      return 0;
    } finally {
      this.running = false;
    }
  }

  private async one(u: Due): Promise<void> {
    const gone = await this.scoped(u.firmId, async (tx) =>
      (await tx.execute(sql`SELECT id, account_number, statement_number, period_from::text AS period_from, period_to::text AS period_to, currency
        FROM statement WHERE upload_id = ${u.id} AND status = 'DELETED'`)).rows as Deleted[]);
    const email = u.source === 'EMAIL';
    if (u.jobId) await this.parser.deleteStatements(u.jobId, email ? gone.map(({ id: _id, ...key }) => key) : 'ALL');
    // An emailed file was never copied to our storage.
    if (u.empty && !email) await this.storage.delete(u.storageKey);
    await this.scoped(u.firmId, async (tx) => {
      for (const s of gone) await tx.execute(sql`DELETE FROM statement WHERE id = ${s.id} AND status = 'DELETED'`);
      if (u.empty) await tx.execute(sql`DELETE FROM statement_upload WHERE id = ${u.id} AND status = 'DELETED'`);
      await recordAudit(tx, { firmId: u.firmId, actor: { type: 'system', id: null }, requestId: `purge:${u.id}` }, {
        action: 'statement.purged', entity: 'statement_upload', entityId: u.id, spId: u.spId, after: { statements: gone.map((s) => s.id), provider_job_id: u.jobId },
      });
    });
  }

  private scoped<T>(firmId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.runInScope({ firmId, actor: { type: 'system', id: null } }, fn);
  }
}
