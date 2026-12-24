import { Inject, Injectable, Logger, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { FailureReason } from '@sp/contracts';
import { sql, type Database, type Tx } from '@sp/db';
import { normalizeName, readLineFacts } from '@sp/domain';
import { DATABASE, ENV } from '../../platform/tokens';
import { runsBackground, type Env } from '../../env';
import { JOBS, type Jobs } from '../../obligations/ports';
import { recordAudit } from '../../platform/audit';
import {
  DOCUMENT_PARSER, EVENT_HUB, MATCHING_ENGINE, STATEMENT_HOOKS, STORAGE,
  ProviderRejectedError, type DocumentParser, type EventHub, type MatchingEngine, type ParsedStatement, type StatementHooks, type Storage,
} from '../ports';
import { NotificationsService } from '../../notifications/notifications.service';
import { StatementDuplicateGuard } from '../statement-duplicate-guard';
import { StatementsRepository, type LineInsert } from '../statements.repository';

type Claimed = { id: string; firmId: string; spId: string; fileName: string; storageKey: string };
/** What an import made. Booking follows once the provider was asked about duplicates (`StatementDuplicateGuard`). */
export type ImportedStatement = { id: string; status: 'PARSED' };
type Processing = { id: string; firmId: string; spId: string; providerJobId: string | null; startedAt: Date };

/** Repeatable BullMQ job in the `statements` queue (concurrency 1). The work itself is claimed in Postgres with SKIP LOCKED. */
const TICK_JOB = 'statements.tick';
const MAX_ATTEMPTS = 3;
const STUCK_AFTER_MS = 5 * 60_000;
const digits = (s: string) => s.replace(/\D/g, '');

/**
 * The statement pipeline (tech spec 05 §5.1 `vorxos` and `matching` queues, business 11.2): drains QUEUED uploads at
 * the provider's platform-wide rate, polls provider jobs, imports the result into statements and lines, then runs the
 * matching engine. The durable queue is the `statement_upload` table itself, so a restart loses nothing, and the same
 * class runs unchanged inside `apps/worker` once that process exists (a BullMQ adapter would only call `tick`).
 * Runs as the system role: it works across firms and sets the RLS context per upload.
 */
@Injectable()
export class StatementProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('StatementProcessor');
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private again = false;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(DOCUMENT_PARSER) private readonly parser: DocumentParser,
    @Inject(MATCHING_ENGINE) private readonly engine: MatchingEngine,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
    @Inject(StatementsRepository) private readonly repo: StatementsRepository,
    @Inject(STATEMENT_HOOKS) private readonly hooks: StatementHooks,
    @Inject(StatementDuplicateGuard) private readonly duplicates: StatementDuplicateGuard,
    @Optional() @Inject(NotificationsService) private readonly notifications?: NotificationsService,
    @Optional() @Inject(JOBS) private readonly jobs?: Jobs,
  ) {}

  /** In tests the queue is driven by calling `tick()`; elsewhere a timer runs it when this process is the worker. */
  private get auto(): boolean {
    return this.env.STATEMENT_WORKER === 'on' && this.env.NODE_ENV !== 'test' && !!this.env.DATABASE_SYSTEM_URL && runsBackground(this.env);
  }
  /** With a durable job adapter (BullMQ) the tick is a repeatable job that runs once across all workers; otherwise a local timer. */
  private get durable(): boolean {
    return !!this.jobs?.durable && this.env.STATEMENT_WORKER === 'on' && this.env.NODE_ENV !== 'test' && !!this.env.DATABASE_SYSTEM_URL;
  }
  onModuleInit(): void {
    if (this.durable) this.jobs!.repeat(TICK_JOB, { everyMs: 3000 }, async () => void (await this.tick()));
    else if (this.auto) this.timer = setInterval(() => void this.tick(), 3000).unref();
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
  /** Called after an upload is confirmed so the user does not wait for the next timer tick. */
  kick(): void {
    if (this.durable) void this.jobs!.enqueue(TICK_JOB, {}, { delayMs: 0, jobId: `${TICK_JOB}-kick` }).catch((err: unknown) => this.log.warn(`kick failed: ${String(err)}`));
    else if (this.auto) setImmediate(() => void this.tick());
  }

  /** One pass: start what the rate allows, poll running jobs, then book what no duplicate holds back. Never overlaps itself. */
  async tick(): Promise<{ started: number; finished: number }> {
    if (this.running) { this.again = true; return { started: 0, finished: 0 }; }
    this.running = true;
    try {
      const result = { started: 0, finished: 0 };
      do {
        this.again = false;
        await this.requeueStuck();
        result.started += await this.startQueued();
        result.finished += await this.pollRunning();
        await this.duplicates.run();
      } while (this.again);
      return result;
    } catch (err) {
      this.log.error(err instanceof Error ? err.stack : String(err));
      return { started: 0, finished: 0 };
    } finally {
      this.running = false;
    }
  }

  /** Claims up to the remaining budget of this minute, oldest first, and creates the provider jobs. */
  private async startQueued(): Promise<number> {
    const claimed = await this.db.runCrossFirm('statement queue: claim uploads for the provider rate limit', async (tx) => {
      const used = await tx.execute(sql`SELECT count(*)::int AS n FROM statement_upload WHERE started_at > now() - interval '60 seconds'`);
      const budget = this.env.STMT_PROVIDER_JOBS_PER_MIN - Number((used.rows[0] as { n: number }).n);
      if (budget <= 0) return [] as Claimed[];
      const r = await tx.execute(sql`
        UPDATE statement_upload SET status = 'PROCESSING', started_at = now(), attempts = attempts + 1, updated_at = now()
        WHERE id IN (SELECT id FROM statement_upload WHERE status = 'QUEUED' ORDER BY queued_at, id LIMIT ${budget} FOR UPDATE SKIP LOCKED)
        RETURNING id, firm_id AS "firmId", sp_id AS "spId", file_name AS "fileName", storage_key AS "storageKey"`);
      return r.rows as Claimed[];
    });
    for (const u of claimed) await this.createJob(u);
    return claimed.length;
  }

  private async createJob(u: Claimed): Promise<void> {
    try {
      const bytes = await this.storage.read(u.storageKey);
      if (!bytes) return await this.fail(u, 'FILE_CORRUPTED');
      const { jobId } = await this.parser.createJob({ fileName: u.fileName, bytes, idempotencyKey: `${u.spId}:${u.id}`, storageKey: u.storageKey });
      await this.scoped(u.firmId, (tx) => this.repo.setUpload(tx, u.id, { providerJobId: jobId }));
      this.publish(u, 'PROCESSING');
    } catch (err) {
      if (err instanceof ProviderRejectedError) return await this.fail(u, err.reason);
      this.log.warn(`provider job for upload ${u.id} failed: ${err instanceof Error ? err.message : String(err)}`);
      await this.retryOrFail(u);
    }
  }

  private async retryOrFail(u: Claimed): Promise<void> {
    const attempts = await this.scoped(u.firmId, async (tx) => (await this.repo.findUpload(tx, u.spId, u.id))?.attempts ?? MAX_ATTEMPTS);
    if (attempts >= MAX_ATTEMPTS) return this.fail(u, 'INTERNAL');
    await this.scoped(u.firmId, (tx) => this.repo.setUpload(tx, u.id, { status: 'QUEUED' }));
  }

  private async fail(u: { id: string; firmId: string; spId: string }, reason: FailureReason): Promise<void> {
    await this.scoped(u.firmId, (tx) => this.repo.setUpload(tx, u.id, { status: 'FAILED', failureReason: reason, finishedAt: new Date() }));
    this.publish(u, 'FAILED');
    void this.notifications?.statementUpload(u, 'FAILED', { reason });
  }

  private async requeueStuck(): Promise<void> {
    await this.db.runCrossFirm('statement queue: requeue uploads whose provider job was never created', (tx) =>
      tx.execute(sql`UPDATE statement_upload SET status = 'QUEUED', updated_at = now()
        WHERE status = 'PROCESSING' AND provider_job_id IS NULL AND started_at < now() - ${`${STUCK_AFTER_MS / 1000} seconds`}::interval AND attempts < ${MAX_ATTEMPTS}`));
  }

  private async pollRunning(): Promise<number> {
    const rows = await this.db.runCrossFirm('statement queue: list running provider jobs', async (tx) => {
      const r = await tx.execute(sql`SELECT id, firm_id AS "firmId", sp_id AS "spId", provider_job_id AS "providerJobId", started_at AS "startedAt"
        FROM statement_upload WHERE status = 'PROCESSING' AND provider_job_id IS NOT NULL ORDER BY started_at LIMIT 100`);
      return r.rows as Processing[];
    });
    let finished = 0;
    for (const u of rows) {
      const job = await this.parser.getJob(u.providerJobId!).catch(() => ({ status: 'PROCESSING' as const }));
      if (job.status === 'COMPLETED') {
        const done = await this.importResult(u, job.statements).catch(async (err: unknown) => {
          this.log.error(`import of upload ${u.id} failed: ${err instanceof Error ? err.stack : String(err)}`);
          await this.fail(u, 'INTERNAL');
          return false;
        });
        if (done) finished++;
      } else if (job.status === 'FAILED' || job.status === 'CANCELLED') {
        await this.fail(u, job.reason);
        finished++;
      }
    }
    return finished;
  }

  private async importResult(u: Processing, parsed: ParsedStatement[]): Promise<boolean> {
    if (parsed.length === 0) { await this.fail(u, 'NO_CONTENT'); return true; }
    const imported = await this.scoped(u.firmId, async (tx) => {
      const upload = await this.repo.findUpload(tx, u.spId, u.id);
      if (!upload || upload.status !== 'PROCESSING') return [];
      const created: ImportedStatement[] = [];
      for (const p of parsed) created.push(await this.importStatement(tx, { firmId: u.firmId, spId: u.spId, uploadId: u.id, fileName: upload.fileName }, p));
      await this.repo.setUpload(tx, u.id, { status: 'COMPLETED', statementCount: created.length, finishedAt: new Date() });
      return created;
    });
    this.publish(u, 'COMPLETED');
    void this.notifications?.statementUpload(u, 'COMPLETED', { statements: imported.length });
    for (const s of imported) this.hub.publish({ firmId: u.firmId, spId: u.spId }, { type: 'statement.imported', entity: 'statement', id: s.id, status: s.status });
    return true;
  }

  /**
   * One parsed statement into rows (business 11.5, 11.6, 11.7), then the matching engine over its lines. The
   * statement is left for the duplicate check, which books it (business 12.1.8). Also used for statements that came by email (tech 12.3), inside the firm's
   * scope the caller holds.
   */
  async importStatement(tx: Tx, scope: { firmId: string; spId: string; uploadId: string; fileName: string }, p: ParsedStatement): Promise<ImportedStatement> {
    const accountDigits = digits(p.account_number);
    const accountId = await this.repo.findOrCreateAccount(tx, scope, { number: accountDigits, iban: p.iban, currency: p.currency, bankName: p.bank_name });
    const id = await this.repo.insertStatement(tx, {
      firmId: scope.firmId, spId: scope.spId, uploadId: scope.uploadId, bankAccountId: accountId, fileName: scope.fileName,
      bankName: p.bank_name, accountNumber: p.account_number, iban: p.iban, statementNumber: p.statement_number,
      periodFrom: p.period_from, periodTo: p.period_to, currency: p.currency,
      openingBalance: p.opening_balance, closingBalance: p.closing_balance, totalIn: p.total_in, totalOut: p.total_out, lineCount: p.lines.length,
      providerDocumentId: p.document_id ?? null, duplicateCheck: 'PENDING',
      warnings: p.warnings.map((w) => ({ code: w.code, row: w.row ?? null, detail: w.detail ?? null, resolved: w.resolved ?? false })),
    });

    const existing = await this.repo.existingForOverlap(tx, scope.spId, p.period_from, p.period_to);
    const knownFingerprints = new Set(existing.map((e) => e.fingerprint));
    const knownKeys = new Set(existing.flatMap((e) => (e.key ? [e.key] : [])));
    const occurrences = new Map<string, number>();
    const rows: LineInsert[] = p.lines.map((l, i) => {
      const base = `${accountDigits}|${l.posted_at}|${l.amount}|${normalizeName(`${l.counterparty_name} ${l.description}`)}`;
      const n = (occurrences.get(base) ?? 0) + 1;
      occurrences.set(base, n);
      const fingerprint = `${base}#${n}`;
      const key = l.bank_reference ? `${p.account_number}|${l.posted_at}|${l.amount}|${l.bank_reference}` : null;
      const overlap = knownFingerprints.has(fingerprint) || (key !== null && knownKeys.has(key));
      // The parser's payment facts win field by field; what it did not deliver is read from the text (business 12.3.2).
      const read = readLineFacts({ description: l.description, reference: l.reference ?? null, postedAt: l.posted_at });
      return {
        firmId: scope.firmId, spId: scope.spId, statementId: id, rowIndex: i + 1,
        postedAt: l.posted_at, valueDate: l.value_date ?? null, direction: l.amount.startsWith('-') ? 'OUT' : 'IN', amount: l.amount, currency: p.currency,
        description: l.description, counterpartyName: l.counterparty_name, counterpartyAccount: l.counterparty_account ?? null,
        reference: l.reference ?? null, bankReference: l.bank_reference ?? null, fee: l.fee ?? null, balanceAfter: l.balance_after ?? null,
        fingerprint, resolution: overlap ? 'SKIPPED_OVERLAP' : 'PENDING',
        revenueCode: l.revenue_code ?? read.revenueCode, taxPeriodFrom: l.tax_period_from ?? read.periodFrom, taxPeriodTo: l.tax_period_to ?? read.periodTo,
      };
    });
    await this.repo.insertLines(tx, rows);
    // The payments the lines may settle must exist before they are matched (business 12.1.7).
    await this.hooks.beforeMatching({ tx, firmId: scope.firmId, spId: scope.spId, actorId: null }, id);
    await this.engine.match({ tx, firmId: scope.firmId, spId: scope.spId }, { statementId: id });
    await recordAudit(tx, { firmId: scope.firmId, actor: { type: 'system', id: null }, requestId: `upload:${scope.uploadId}` }, {
      action: 'statement.imported', entity: 'statement', entityId: id, spId: scope.spId, after: { lines: rows.length, file: scope.fileName },
    });
    return { id, status: 'PARSED' };
  }

  private scoped<T>(firmId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.runInScope({ firmId, actor: { type: 'system', id: null } }, fn);
  }

  private publish(u: { id: string; firmId: string; spId: string }, status: string): void {
    this.hub.publish({ firmId: u.firmId, spId: u.spId }, { type: 'statement.upload', entity: 'statement_upload', id: u.id, status });
  }
}
