import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { newId } from '@sp/db';
import {
  AppError, STMT_MAX_FILE_MB, type ListInput, type ListOutput, type StatementDetail, type StatementRow, type UploadRow,
} from '@sp/contracts';
import { sql } from '@sp/db';
import { recordAudit } from '../platform/audit';
import { DATABASE } from '../platform/tokens';
import type { Database } from '@sp/db';
import type { ScopedContext } from '../platform/operations';
import { StatementProcessor } from './processing/statement-processor';
import { StatementPurger } from './processing/statement-purger';
import { EVENT_HUB, MATCHING_ENGINE, STATEMENT_HOOKS, STORAGE, UPLOAD_SCANNER, type EventHub, type MatchingEngine, type StatementHooks, type Storage, type UploadScanner } from './ports';
import { StatementBooking, bookingBlocker } from './statement-booking';
import { StatementsRepository } from './statements.repository';

type UploadRaw = Awaited<ReturnType<StatementsRepository['recentUploads']>>[number];
const PUT_TTL_SECONDS = 15 * 60;
const MAX_BYTES = STMT_MAX_FILE_MB * 1024 * 1024;

const isPdf = (b: Uint8Array) => b.byteLength >= 5 && Buffer.from(b.subarray(0, 5)).toString('latin1') === '%PDF-';

@Injectable()
export class StatementsService {
  constructor(
    @Inject(StatementsRepository) private readonly repo: StatementsRepository,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(UPLOAD_SCANNER) private readonly scanner: UploadScanner,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
    @Inject(StatementProcessor) private readonly processor: StatementProcessor,
    @Inject(StatementPurger) private readonly purger: StatementPurger,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STATEMENT_HOOKS) private readonly hooks: StatementHooks,
    @Inject(StatementBooking) private readonly booking: StatementBooking,
    @Inject(MATCHING_ENGINE) private readonly engine: MatchingEngine,
  ) {}

  /* ---------------- upload path (tech spec 05 §5.4) ---------------- */

  /** Step 1: one presigned PUT per file. The row exists from now on, so a half-finished upload is visible and cleanable. */
  async uploadUrls(ctx: ScopedContext, spId: string, files: { file_name: string; size_bytes: number }[]) {
    const month = new Date().toISOString().slice(0, 7);
    const items = files.map((f) => {
      const id = newId();
      return { id, fileName: f.file_name, sizeBytes: f.size_bytes, storageKey: `${ctx.firmId}/${spId}/statements/${month}/${id}.pdf` };
    });
    await this.repo.insertUploads(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, items);
    const uploads = await Promise.all(items.map(async (i) => {
      const signed = await this.storage.signPut(i.storageKey, PUT_TTL_SECONDS);
      return { upload_id: i.id, file_name: i.fileName, url: signed.url, expires_at: signed.expiresAt.toISOString() };
    }));
    return { uploads };
  }

  /**
   * Step 2: the browser says the files are in. Sniff the magic bytes, enforce size, scan, hash for the duplicate check
   * (business 11.2: identical content is detected before any credit is spent), then queue.
   */
  async create(ctx: ScopedContext, spId: string, uploadIds: string[]): Promise<{ items: UploadRow[] }> {
    const raws: UploadRaw[] = [];
    let queued = false;
    for (const id of [...new Set(uploadIds)]) {
      const upload = await this.repo.findUpload(ctx.tx, spId, id);
      if (!upload || upload.status === 'DELETED') throw new AppError('NOT_FOUND');
      if (upload.status !== 'PENDING_UPLOAD') { raws.push(upload); continue; }
      const head = await this.storage.head(upload.storageKey);
      if (!head) throw new AppError('UPLOAD_INVALID', { upload_id: id });
      const bytes = head.size <= MAX_BYTES ? await this.storage.read(upload.storageKey) : undefined;
      let failure: 'FILE_TOO_LARGE' | 'UNSUPPORTED_FORMAT' | 'FILE_CORRUPTED' | undefined;
      if (head.size > MAX_BYTES) failure = 'FILE_TOO_LARGE';
      else if (!bytes) failure = 'FILE_CORRUPTED';
      else if (!isPdf(bytes) || (await this.scanner.scan(bytes)) === 'INFECTED') failure = 'UNSUPPORTED_FORMAT';
      if (failure || !bytes) {
        await this.storage.delete(upload.storageKey);
        await this.repo.setUpload(ctx.tx, id, { status: 'FAILED', failureReason: failure ?? 'FILE_CORRUPTED', finishedAt: new Date(), sizeBytes: head.size });
      } else {
        const sha = createHash('sha256').update(bytes).digest('hex');
        if (await this.repo.hasLiveUploadWithHash(ctx.tx, spId, sha, id)) {
          await this.storage.delete(upload.storageKey);
          await this.repo.setUpload(ctx.tx, id, { status: 'DUPLICATE', sha256: sha, sizeBytes: head.size, finishedAt: new Date() });
        } else {
          await this.repo.setUpload(ctx.tx, id, { status: 'QUEUED', sha256: sha, sizeBytes: head.size, queuedAt: new Date() });
          queued = true;
        }
      }
      const after = (await this.repo.findUpload(ctx.tx, spId, id))!;
      await recordAudit(ctx.tx, ctx, { action: 'statement_upload.confirmed', entity: 'statement_upload', entityId: id, spId, after: { status: after.status, file: after.fileName } });
      raws.push(after);
      ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'statement.upload', entity: 'statement_upload', id, status: after.status }));
    }
    if (queued) ctx.afterCommit(async () => this.processor.kick());
    return { items: await this.withPositions(ctx, raws) };
  }

  async uploads(ctx: ScopedContext, spId: string): Promise<{ items: UploadRow[] }> {
    return { items: await this.withPositions(ctx, await this.repo.recentUploads(ctx.tx, spId)) };
  }

  /**
   * "U redu za obradu (N ispred)": jobs ahead in the platform-wide queue. The caller's own firm is counted through its
   * transaction (it may hold uncommitted rows); other firms need the system role, and without it only the own firm shows.
   */
  private async withPositions(ctx: ScopedContext, raws: UploadRaw[]): Promise<UploadRow[]> {
    const rows = raws.map((r) => this.repo.toUploadRow(r, null));
    const queued = raws.filter((r) => r.status === 'QUEUED' && r.queuedAt);
    if (queued.length === 0) return rows;
    const ahead = new Map<string, number>();
    for (const r of queued) {
      const own = await ctx.tx.execute(sql`SELECT count(*)::int AS n FROM statement_upload q
        WHERE q.status = 'QUEUED' AND (q.queued_at, q.id) < (${r.queuedAt!.toISOString()}::timestamptz, ${r.id}::uuid)`);
      let others = 0;
      try {
        others = await this.db.runCrossFirm('statement queue position (platform-wide)', async (tx) => {
          const x = await tx.execute(sql`SELECT count(*)::int AS n FROM statement_upload q
            WHERE q.status = 'QUEUED' AND q.firm_id <> ${ctx.firmId} AND q.queued_at < ${r.queuedAt!.toISOString()}::timestamptz`);
          return Number((x.rows[0] as { n: number }).n);
        });
      } catch { /* no system connection configured: the own firm's queue only */ }
      ahead.set(r.id, Number((own.rows[0] as { n: number }).n) + others);
    }
    return rows.map((r) => (r.status === 'QUEUED' ? { ...r, queue_position: ahead.get(r.id) ?? 0 } : r));
  }

  /* ---------------- statements ---------------- */

  list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<StatementRow>> {
    return this.repo.list(ctx.tx, spId, input);
  }

  async get(ctx: ScopedContext, spId: string, id: string): Promise<StatementDetail> {
    const found = await this.repo.findStatement(ctx.tx, spId, id);
    if (!found) throw new AppError('NOT_FOUND');
    const { duplicateCheck, duplicateOf, ...row } = found;
    const summary = await this.repo.summary(ctx.tx, id);
    const full = Object.fromEntries(
      (['PENDING', 'AUTO', 'CONFIRMED', 'MANUAL', 'REVIEW', 'REVIEW_NO_SUGGESTION', 'SKIPPED_OVERLAP', 'IGNORED'] as const).map((k) => [k, summary[k] ?? 0]),
    ) as StatementDetail['summary'];
    // Never asked (imported before statements booked themselves): the button asks, so it is offered.
    const blocker = row.status === 'PARSED' ? bookingBlocker(found) : undefined;
    const reason = blocker?.reason === 'DUPLICATE_CHECK' && duplicateCheck === null ? null : (blocker?.reason ?? null);
    return {
      ...row, summary: full, bookable: row.status === 'PARSED' && !reason, blocked_by: reason,
      duplicates: reason === 'DUPLICATE_STATEMENT' ? await this.repo.duplicatesOf(ctx.tx, spId, duplicateOf) : [],
    };
  }

  /** "Proknjiži" for a statement that did not book itself (business 11.4, AC-11.2): the same rule. A statement nobody checked for duplicates is checked first and then books itself. */
  async book(ctx: ScopedContext, spId: string, id: string, expectedVersion: number): Promise<StatementDetail> {
    const before = await this.get(ctx, spId, id);
    if (before.version !== expectedVersion) throw new AppError('VERSION_CONFLICT', { current: before });
    if (before.status !== 'PARSED') throw new AppError('INVALID_STATE');
    const blocker = bookingBlocker((await this.repo.findStatement(ctx.tx, spId, id))!);
    if (blocker?.reason === 'DUPLICATE_CHECK') {
      await this.askAboutDuplicates(ctx, id);
      return this.get(ctx, spId, id);
    }
    if (blocker) throw new AppError('STATEMENT_NOT_BOOKABLE', blocker);
    if (!(await this.booking.book(ctx, spId, id, { expectedVersion }))) throw new AppError('VERSION_CONFLICT');
    this.announceBooked(ctx, spId, id);
    return this.get(ctx, spId, id);
  }

  /** The provider is asked right after this transaction, never inside it. */
  private async askAboutDuplicates(ctx: ScopedContext, id: string): Promise<void> {
    await this.repo.requestDuplicateCheck(ctx.tx, id);
    ctx.afterCommit(async () => this.processor.kick());
  }

  /** "Računaj oba" (business 11.5): the statements it was held back by are different ones. The check then books it. */
  async countBoth(ctx: ScopedContext, spId: string, id: string): Promise<StatementDetail> {
    const row = await this.repo.findStatement(ctx.tx, spId, id);
    if (!row) throw new AppError('NOT_FOUND');
    if (row.status !== 'PARSED' || row.duplicateCheck !== 'OPEN') throw new AppError('INVALID_STATE');
    const others = row.duplicateOf.map((x) => x.statement_id);
    await this.repo.updateStatement(ctx.tx, spId, id, undefined, { countedWith: sql`counted_with || ${`{${others.join(',')}}`}::uuid[]` as never, updatedBy: ctx.actor.id });
    await recordAudit(ctx.tx, ctx, { action: 'statement.counted_with_duplicate', entity: 'statement', entityId: id, spId, after: { statements: others } });
    await this.askAboutDuplicates(ctx, id);
    return this.get(ctx, spId, id);
  }

  private announceBooked(ctx: ScopedContext, spId: string, id: string): void {
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'statement.booked', entity: 'statement', id, status: 'BOOKED' }));
  }

  /** "Provjereno, u redu je" on one warning (business 11.4). The last one lets the statement book itself. */
  async resolveWarning(ctx: ScopedContext, spId: string, id: string, index: number): Promise<StatementDetail> {
    const row = await this.get(ctx, spId, id);
    if (row.status !== 'PARSED') throw new AppError('INVALID_STATE');
    const w = row.warnings[index];
    if (!w) throw new AppError('NOT_FOUND');
    const warnings = row.warnings.map((x) => ({ code: x.code, row: x.row, detail: x.detail, resolved: x.index === index ? true : x.resolved }));
    await this.repo.updateStatement(ctx.tx, spId, id, undefined, { warnings, updatedBy: ctx.actor.id });
    await recordAudit(ctx.tx, ctx, { action: 'statement.warning_resolved', entity: 'statement', entityId: id, spId, after: { index, code: w.code } });
    if (await this.booking.bookIfReady(ctx, spId, id)) this.announceBooked(ctx, spId, id);
    else if (row.open_warnings === 1) await this.askAboutDuplicates(ctx, id);
    return this.get(ctx, spId, id);
  }

  /**
   * Permanent (business 11.10). The lines go now, so their fingerprints are free again, and once no statement of the file is
   * left the same file can be uploaded again. The file, VorxOS's copy and the rows are removed right after by the purger.
   */
  async delete(ctx: ScopedContext, spId: string, id: string): Promise<void> {
    const row = await this.get(ctx, spId, id);
    // Every effect of its lines is reversed first (business 12.1.6).
    await this.hooks.onDeleting({ tx: ctx.tx, firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id);
    await this.repo.deleteLines(ctx.tx, id);
    await this.repo.updateStatement(ctx.tx, spId, id, undefined, { status: 'DELETED', lineCount: 0, updatedBy: ctx.actor.id });
    await this.repo.deleteUploadIfEmpty(ctx.tx, id);
    // What other statements skipped because this one had it is theirs now; the ones it held back are checked again.
    const scope = { tx: ctx.tx, firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    for (const s of await this.repo.reviveOverlaps(ctx.tx, spId)) {
      await this.engine.match(scope, { statementId: s.id });
      if (s.status === 'BOOKED') await this.hooks.onBooked(scope, s.id);
    }
    await this.repo.recheckHeld(ctx.tx, spId);
    await recordAudit(ctx.tx, ctx, { action: 'statement.deleted', entity: 'statement', entityId: id, spId, before: { status: row.status, lines: row.line_count, file: row.file_name } });
    ctx.afterCommit(async () => this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'statement.deleted', entity: 'statement', id, status: 'DELETED' }));
    ctx.afterCommit(async () => this.purger.kick());
    ctx.afterCommit(async () => this.processor.kick());
  }
}
