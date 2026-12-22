import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { DocumentFailure, DocumentKind, DocumentMime, Extraction } from '@sp/contracts';
import { newId, schema, sql, eq, type Database } from '@sp/db';
import { addMoney, compareMoney } from '@sp/domain';
import { runsBackground, type Env } from '../env';
import { DATABASE, ENV } from '../platform/tokens';
import { recordAudit } from '../platform/audit';
import { DOCUMENT_PARSER, EVENT_HUB, STORAGE, type DocumentParser, type EventHub, type Storage } from '../statements/ports';
import { StatementProcessor } from '../statements/processing/statement-processor';
import { StatementsRepository } from '../statements/statements.repository';
import { CreditsService } from './credits.service';
import { OCR_PROVIDER, type OcrProvider, type OcrResult } from './ports';

type Claimed = { id: string; firmId: string; spId: string; kind: DocumentKind; fileName: string; storageKey: string; mime: DocumentMime };
const STUCK_AFTER_SECONDS = 300;
/** `±0.01`: the sum of the lines must equal the total (business 9.4). */
const SUM_TOLERANCE = '0.01';
const LOW_CONFIDENCE = 0.8;
const STATEMENT_POLL_MS = 2000;
const STATEMENT_TIMEOUT_MS = 120_000;

/**
 * The scan pipeline (tech spec 05 §5.1 `vorxos` queue): picks up SCANNING documents, calls the OCR provider, stores the
 * normalized extraction or refunds the credits (business 9.3.3). The durable queue is the `document` table itself, so
 * a restart loses nothing; the same class runs in `apps/worker` later. Works across firms as the system role and sets
 * the RLS context per document.
 */
@Injectable()
export class DocumentProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('DocumentProcessor');
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private again = false;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(OCR_PROVIDER) private readonly provider: OcrProvider,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
    @Inject(CreditsService) private readonly credits: CreditsService,
    @Inject(DOCUMENT_PARSER) private readonly parser: DocumentParser,
    @Inject(StatementsRepository) private readonly statements: StatementsRepository,
    @Inject(StatementProcessor) private readonly statementQueue: StatementProcessor,
  ) {}

  /** In tests the queue is driven by calling `drain()`; elsewhere a timer runs it when this process is the worker. */
  private get auto(): boolean {
    return this.env.STATEMENT_WORKER === 'on' && this.env.NODE_ENV !== 'test' && !!this.env.DATABASE_SYSTEM_URL && runsBackground(this.env);
  }
  onModuleInit(): void {
    if (this.auto) this.timer = setInterval(() => void this.drain(), 3000).unref();
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
  kick(): void {
    if (this.auto) setImmediate(() => void this.drain());
  }

  /** Processes everything waiting; never overlaps itself. Returns how many documents finished (either way). */
  async drain(): Promise<number> {
    if (this.running) { this.again = true; return 0; }
    this.running = true;
    let done = 0;
    try {
      do {
        this.again = false;
        for (const doc of await this.claim()) { await this.process(doc); done++; }
      } while (this.again);
    } catch (err) {
      this.log.error(err instanceof Error ? err.stack : String(err));
    } finally {
      this.running = false;
    }
    return done;
  }

  private claim(): Promise<Claimed[]> {
    return this.db.runCrossFirm('document queue: claim scans for the OCR provider', async (tx) => {
      const r = await tx.execute(sql`
        UPDATE document SET provider_job_id = 'claimed:' || gen_random_uuid()::text, updated_at = now()
        WHERE id IN (
          SELECT id FROM document WHERE status = 'SCANNING'
            AND (provider_job_id IS NULL OR updated_at < now() - ${`${STUCK_AFTER_SECONDS} seconds`}::interval)
          ORDER BY scanned_at, id LIMIT 20 FOR UPDATE SKIP LOCKED)
        RETURNING id, firm_id AS "firmId", sp_id AS "spId", kind, file_name AS "fileName", storage_key AS "storageKey", mime`);
      return r.rows as Claimed[];
    });
  }

  private scoped<T>(firmId: string, fn: Parameters<Database['runInScope']>[1] extends (tx: infer Tx) => Promise<unknown> ? (tx: Tx) => Promise<T> : never): Promise<T> {
    return this.db.runInScope({ firmId, actor: { type: 'system', id: null } }, fn as never) as Promise<T>;
  }

  private async process(doc: Claimed): Promise<void> {
    try {
      const bytes = await this.storage.read(doc.storageKey);
      if (!bytes) return await this.fail(doc, 'FILE_CORRUPTED');
      const job = await this.provider.extract({ kind: doc.kind, fileName: doc.fileName, mime: doc.mime, bytes, idempotencyKey: `${doc.spId}:${doc.id}`, storageKey: doc.storageKey });
      const wrongKind = job.status === 'FAILED' ? job.reason === 'WRONG_DOCUMENT_TYPE' : job.result.detected_kind !== doc.kind;
      if (wrongKind) {
        if (!(await this.moveToStatements(doc, bytes))) await this.fail(doc, 'WRONG_DOCUMENT_TYPE');
        return;
      }
      if (job.status === 'FAILED') return await this.fail(doc, job.reason);
      // "No usable data (no amount or total)" refunds like a provider failure (business 9.3.3).
      if (!job.result.fields.total) return await this.fail(doc, 'NO_CONTENT');
      await this.succeed(doc, this.normalize(job.result));
    } catch (err) {
      this.log.warn(`scan of document ${doc.id} failed: ${err instanceof Error ? err.message : String(err)}`);
      await this.fail(doc, 'INTERNAL');
    }
  }

  /**
   * The kind is what the user picked for the whole batch, so bank statements arrive here as invoices. The OCR provider only
   * says "not an invoice"; the statement parser decides. A file it reads as a statement leaves the documents, its pages are
   * refunded, and it goes on as a statement upload that the statement queue imports from the finished job (business 9.3.3).
   * False: not a statement, or it could not be read as one.
   */
  private async moveToStatements(doc: Claimed, bytes: Uint8Array): Promise<boolean> {
    if (doc.mime !== 'application/pdf') return false; // statements are PDF only (business 11.2)
    const sha = createHash('sha256').update(bytes).digest('hex');
    const known = await this.scoped(doc.firmId, (tx) => this.statements.liveUploadWithHash(tx, doc.spId, sha));
    const jobId = known ? null : await this.statementJob(doc, bytes).catch((err: unknown) => {
      this.log.warn(`document ${doc.id} could not be read as a statement: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
    if (!known && !jobId) return false;

    await this.scoped(doc.firmId, async (tx) => {
      const [row] = await tx.select().from(schema.document).where(eq(schema.document.id, doc.id)).for('update');
      if (row?.status !== 'SCANNING') return; // another worker finished it
      let uploadId = known;
      if (!uploadId) {
        uploadId = newId();
        await this.statements.insertUploads(tx, { firmId: doc.firmId, spId: doc.spId, actorId: row.scannedBy ?? row.createdBy }, [
          { id: uploadId, fileName: doc.fileName, storageKey: doc.storageKey, sizeBytes: bytes.byteLength },
        ]);
        await this.statements.setUpload(tx, uploadId, { status: 'PROCESSING', sha256: sha, providerJobId: jobId, queuedAt: new Date(), startedAt: new Date(), attempts: 1 });
      }
      await this.credits.refund(tx, doc.firmId, doc.id);
      await tx.update(schema.document).set({
        status: 'DISCARDED', resultEntity: 'statement', resultId: uploadId, failureReason: null, providerJobId: null, version: sql`${schema.document.version} + 1`, updatedAt: new Date(),
      }).where(eq(schema.document.id, doc.id));
      await recordAudit(tx, { firmId: doc.firmId, actor: { type: 'system', id: null }, requestId: `document:${doc.id}` }, {
        action: 'document.moved_to_statements', entity: 'document', entityId: doc.id, spId: doc.spId, after: { upload_id: uploadId, already_uploaded: !!known },
      });
    });
    this.publish(doc, 'DISCARDED');
    this.statementQueue.kick();
    return true;
  }

  /** The finished provider job when the file is a bank statement, else null. */
  private async statementJob(doc: Claimed, bytes: Uint8Array): Promise<string | null> {
    const { jobId } = await this.parser.createJob({ fileName: doc.fileName, bytes, idempotencyKey: `${doc.spId}:${doc.id}:statement`, storageKey: doc.storageKey });
    const deadline = Date.now() + STATEMENT_TIMEOUT_MS;
    for (;;) {
      const job = await this.parser.getJob(jobId);
      if (job.status === 'COMPLETED') {
        return job.statements.length > 0 && !job.statements.some((s) => s.warnings.some((w) => w.code === 'WRONG_DOCUMENT_TYPE')) ? jobId : null;
      }
      if (job.status === 'FAILED' || job.status === 'CANCELLED') return null;
      if (Date.now() > deadline) throw new Error(`statement job ${jobId} did not finish in time`);
      await new Promise((r) => setTimeout(r, STATEMENT_POLL_MS));
    }
  }

  private normalize(r: OcrResult): Extraction {
    const warnings: Extraction['warnings'] = [];
    const total = r.fields.total!;
    if (r.lines.length > 0) {
      const sum = r.lines.reduce((s, l) => addMoney(s, l.amount), '0.00');
      const diff = addMoney(sum, `-${total}`.replace('--', ''));
      const abs = diff.startsWith('-') ? diff.slice(1) : diff;
      // The total wins; the review form shows the warning (business 9.4).
      if (compareMoney(abs, SUM_TOLERANCE) > 0) warnings.push({ code: 'LINES_TOTAL_MISMATCH', detail: `${sum} / ${total}` });
    }
    if ((r.confidence['total'] ?? 1) < LOW_CONFIDENCE) warnings.push({ code: 'LOW_CONFIDENCE', detail: 'total' });
    return { fields: r.fields, confidence: r.confidence, lines: r.lines, warnings };
  }

  private async succeed(doc: Claimed, extraction: Extraction): Promise<void> {
    await this.scoped(doc.firmId, async (tx) => {
      await tx.update(schema.document).set({ status: 'EXTRACTED', extraction, providerJobId: null, version: sql`${schema.document.version} + 1`, updatedAt: new Date() })
        .where(eq(schema.document.id, doc.id));
    });
    this.publish(doc, 'EXTRACTED');
  }

  /** Refund and FAILED in one transaction: AC-9.2 (SCAN −2, REFUND +2). */
  private async fail(doc: Pick<Claimed, 'id' | 'firmId' | 'spId'>, reason: DocumentFailure): Promise<void> {
    await this.scoped(doc.firmId, async (tx) => {
      await this.credits.refund(tx, doc.firmId, doc.id);
      await tx.update(schema.document).set({ status: 'FAILED', failureReason: reason, providerJobId: null, version: sql`${schema.document.version} + 1`, updatedAt: new Date() })
        .where(eq(schema.document.id, doc.id));
    });
    this.publish(doc, 'FAILED');
  }

  private publish(doc: { id: string; firmId: string; spId: string }, status: string): void {
    this.hub.publish({ firmId: doc.firmId, spId: doc.spId }, { type: 'document', entity: 'document', id: doc.id, status });
  }
}
