import { PdvService } from '../pdv/pdv.service';
import { sarajevoToday } from '../config/today';
import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  AppError, OCR_LOW_BALANCE, OCR_MAX_FILE_MB, OCR_MAX_PAGES, type DocumentConfirm, type DocumentDetail, type DocumentKind, type DocumentMime, type DocumentRow,
  type ListInput, type ListOutput, type Quote,
} from '@sp/contracts';
import { newId, sql } from '@sp/db';
import { addMoney, compareMoney, normalizeName, subMoney } from '@sp/domain';
import { InvoicesService } from '../invoices/service/invoices.service';
import { ReviewService } from '../matching/review.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { ScopedContext } from '../platform/operations';
import { recordAudit } from '../platform/audit';
import { EVENT_HUB, STORAGE, UPLOAD_SCANNER, type EventHub, type Storage, type UploadScanner } from '../statements/ports';
import { CreditsService, currentPeriod } from './credits.service';
import { DocumentsRepository, extractionOf, type DocumentFull } from './documents.repository';
import { DocumentProcessor } from './documents.processor';
import { countPages, sniffMime } from './sniff';

const PUT_TTL_SECONDS = 15 * 60;
const GET_TTL_SECONDS = 60 * 60;
const MAX_BYTES = OCR_MAX_FILE_MB * 1024 * 1024;
const SCANNABLE = ['UPLOADED', 'FAILED', 'MANUAL'];

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(DocumentsRepository) private readonly repo: DocumentsRepository,
    @Inject(CreditsService) private readonly credits: CreditsService,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(UPLOAD_SCANNER) private readonly scanner: UploadScanner,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
    @Inject(DocumentProcessor) private readonly processor: DocumentProcessor,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
    @Inject(PdvService) private readonly pdv: PdvService,
    @Inject(ReviewService) private readonly review: ReviewService,
  ) {}

  private publish(ctx: Pick<ScopedContext, 'firmId'>, spId: string, id: string, status: string): void {
    this.hub.publish({ firmId: ctx.firmId, spId }, { type: 'document', entity: 'document', id, status });
  }

  /* ---------------- upload (tech spec 05 §5.4) ---------------- */

  async uploadUrls(ctx: ScopedContext, spId: string, kind: DocumentKind, files: { file_name: string; size_bytes: number }[]) {
    const month = new Date().toISOString().slice(0, 7);
    const items = files.map((f) => {
      const id = newId();
      return { id, kind, fileName: f.file_name, sizeBytes: f.size_bytes, storageKey: `${ctx.firmId}/${spId}/documents/${month}/${id}` };
    });
    await this.repo.insert(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, items);
    const uploads = await Promise.all(items.map(async (i) => {
      const signed = await this.storage.signPut(i.storageKey, PUT_TTL_SECONDS);
      return { document_id: i.id, file_name: i.fileName, url: signed.url, expires_at: signed.expiresAt.toISOString() };
    }));
    return { uploads };
  }

  /**
   * The browser says the files are in: size, type by magic bytes, scan hook, page count and the content hash. An
   * identical live document is a DUPLICATE here, before any credit is spent (business 9.4, AC-9.5).
   */
  async register(ctx: ScopedContext, spId: string, ids: string[]): Promise<{ items: DocumentRow[] }> {
    const items: DocumentRow[] = [];
    for (const id of [...new Set(ids)]) {
      const doc = await this.repo.find(ctx.tx, spId, id);
      if (!doc) throw new AppError('NOT_FOUND');
      if (doc.status === 'PENDING_UPLOAD') await this.inspect(ctx, spId, doc);
      items.push((await this.repo.row(ctx.tx, spId, id))!);
      ctx.afterCommit(async () => this.publish(ctx, spId, id, items.at(-1)!.status));
    }
    return { items };
  }

  private async inspect(ctx: ScopedContext, spId: string, doc: DocumentFull): Promise<void> {
    const head = await this.storage.head(doc.storageKey);
    if (!head) throw new AppError('UPLOAD_INVALID', { document_id: doc.id });
    const reject = async (failureReason: 'FILE_TOO_LARGE' | 'UNSUPPORTED_FORMAT' | 'FILE_CORRUPTED') => {
      await this.storage.delete(doc.storageKey);
      await this.repo.set(ctx.tx, doc.id, { status: 'FAILED', failureReason, sizeBytes: head.size, updatedBy: ctx.actor.id });
    };
    if (head.size > MAX_BYTES) return reject('FILE_TOO_LARGE');
    const bytes = await this.storage.read(doc.storageKey);
    if (!bytes) return reject('FILE_CORRUPTED');
    const mime = sniffMime(bytes);
    if (!mime || (await this.scanner.scan(bytes)) === 'INFECTED') return reject('UNSUPPORTED_FORMAT');
    const sha = createHash('sha256').update(bytes).digest('hex');
    const original = await this.repo.liveWithHash(ctx.tx, spId, sha, doc.id);
    if (original) {
      await this.storage.delete(doc.storageKey);
      await this.repo.set(ctx.tx, doc.id, { status: 'DUPLICATE', duplicateOf: original, sha256: sha, mime, sizeBytes: head.size, updatedBy: ctx.actor.id });
    } else {
      await this.repo.set(ctx.tx, doc.id, { status: 'UPLOADED', sha256: sha, mime, sizeBytes: head.size, pageCount: countPages(bytes, mime as DocumentMime), updatedBy: ctx.actor.id });
    }
    await recordAudit(ctx.tx, ctx, { action: 'document.registered', entity: 'document', entityId: doc.id, spId, after: { file: doc.fileName, kind: doc.kind } });
  }

  /* ---------------- the confirmation dialog and the scan (business 9.3) ---------------- */

  private async loadScannable(ctx: ScopedContext, spId: string, ids: string[]): Promise<DocumentFull[]> {
    const docs: DocumentFull[] = [];
    for (const id of [...new Set(ids)]) {
      const doc = await this.repo.find(ctx.tx, spId, id);
      if (!doc) throw new AppError('NOT_FOUND');
      if (!SCANNABLE.includes(doc.status) || !doc.pageCount) throw new AppError('INVALID_STATE', { document_id: id });
      if (doc.pageCount > OCR_MAX_PAGES) throw new AppError('INVALID_STATE', { document_id: id, reason: 'PAGE_LIMIT_EXCEEDED' });
      docs.push(doc);
    }
    return docs;
  }

  private async quoteOf(ctx: ScopedContext, docs: DocumentFull[]): Promise<Quote> {
    const balance = await this.credits.balance(ctx.tx, ctx.firmId);
    const items = docs.map((x) => ({ document_id: x.id, file_name: x.fileName, pages: x.pageCount!, cost: x.pageCount! })); // 1 credit = 1 page (Q-OC-01)
    const total = items.reduce((s, i) => s + i.cost, 0);
    let run = 0;
    let affordable = 0;
    for (const i of items) { if (run + i.cost > balance) break; run += i.cost; affordable++; }
    return { items, total_cost: total, balance, remaining: balance - total, sufficient: total <= balance, affordable_count: affordable };
  }

  async quote(ctx: ScopedContext, spId: string, ids: string[]): Promise<Quote> {
    return this.quoteOf(ctx, await this.loadScannable(ctx, spId, ids));
  }

  /** The only place credits are spent: reserve (ledger `SCAN`), mark SCANNING, hand over to the processor. */
  async scan(ctx: ScopedContext, spId: string, ids: string[], partial: boolean) {
    let docs = await this.loadScannable(ctx, spId, ids);
    const q = await this.quoteOf(ctx, docs);
    if (!q.sufficient) {
      if (!partial || q.affordable_count === 0) throw new AppError('INSUFFICIENT_CREDITS', { needed: q.total_cost, balance: q.balance });
      docs = docs.slice(0, q.affordable_count);
    }
    let balance = q.balance;
    let charged = 0;
    for (const doc of docs) {
      const pages = doc.pageCount!;
      ({ balance } = await this.credits.spend(ctx.tx, { firmId: ctx.firmId, documentId: doc.id, pages, memberId: ctx.actor.id, spId }));
      charged += pages;
      await this.repo.set(ctx.tx, doc.id, {
        status: 'SCANNING', source: 'SCANNED', creditsCharged: pages, scannedBy: ctx.actor.id, scannedAt: new Date(), failureReason: null, providerJobId: null,
        extraction: null, updatedBy: ctx.actor.id,
      });
      await recordAudit(ctx.tx, ctx, { action: 'document.scan_started', entity: 'document', entityId: doc.id, spId, after: { credits: pages } });
      ctx.afterCommit(async () => this.publish(ctx, spId, doc.id, 'SCANNING'));
    }
    const period = currentPeriod();
    ctx.afterCommit(async () => {
      this.processor.kick();
      if (balance === 0) await this.notifications.emit({ firmId: ctx.firmId, type: 'ocr_credits_empty', dedupeKey: `ocr_empty:${ctx.firmId}:${period}`, actionUrl: '/settings/subscription' });
      else if (balance < OCR_LOW_BALANCE) await this.notifications.emit({ firmId: ctx.firmId, type: 'ocr_credits_low', params: { balance }, dedupeKey: `ocr_low:${ctx.firmId}:${period}`, actionUrl: '/settings/subscription' });
    });
    const items = await Promise.all(docs.map(async (x) => (await this.repo.row(ctx.tx, spId, x.id))!));
    return { items, charged, balance };
  }

  /** Never blocked by credits (AC-9.3): the file stays attached and the empty form opens. */
  async manual(ctx: ScopedContext, spId: string, ids: string[]): Promise<{ items: DocumentRow[] }> {
    const items: DocumentRow[] = [];
    for (const id of [...new Set(ids)]) {
      const doc = await this.repo.find(ctx.tx, spId, id);
      if (!doc) throw new AppError('NOT_FOUND');
      if (!SCANNABLE.includes(doc.status)) throw new AppError('INVALID_STATE', { document_id: id });
      await this.repo.set(ctx.tx, id, { status: 'MANUAL', source: 'MANUAL', failureReason: null, updatedBy: ctx.actor.id });
      await recordAudit(ctx.tx, ctx, { action: 'document.manual', entity: 'document', entityId: id, spId });
      items.push((await this.repo.row(ctx.tx, spId, id))!);
      ctx.afterCommit(async () => this.publish(ctx, spId, id, 'MANUAL'));
    }
    return { items };
  }

  /* ---------------- reading ---------------- */

  list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<DocumentRow>> {
    return this.repo.list(ctx.tx, spId, input);
  }

  async get(ctx: ScopedContext, spId: string, id: string): Promise<DocumentDetail> {
    const doc = await this.repo.find(ctx.tx, spId, id);
    // A document that turned out to be a bank statement stays readable, so an open sheet can say where it went.
    const row = doc && (doc.status !== 'DISCARDED' || doc.resultEntity === 'statement') ? await this.repo.row(ctx.tx, spId, id) : undefined;
    if (!doc || !row) throw new AppError('NOT_FOUND');
    const extraction = extractionOf(doc.extraction);
    const name = extraction?.fields.counterparty_name;
    const suggested = doc.kind === 'ISSUED_INVOICE' && extraction
      ? await this.repo.customerByTaxOrName(ctx.tx, spId, extraction.fields.counterparty_tax_id, name ? normalizeName(name) : null)
      : null;
    const history: DocumentDetail['history'] = [{ at: doc.createdAt.toISOString(), action: 'UPLOADED', credits: 0, member: row.uploaded_by }];
    for (const h of await this.repo.history(ctx.tx, id)) {
      history.push({ at: h.at, action: h.reason === 'REFUND' ? 'REFUNDED' : 'SCANNED', credits: Math.abs(h.delta), member: h.member });
    }
    if (doc.source === 'MANUAL') history.push({ at: doc.updatedAt.toISOString(), action: 'MANUAL', credits: 0, member: null });
    if (doc.confirmedAt) history.push({ at: doc.confirmedAt.toISOString(), action: 'CONFIRMED', credits: 0, member: await this.repo.userName(ctx.tx, doc.confirmedBy) });
    history.sort((a, b) => a.at.localeCompare(b.at));
    return {
      ...row,
      file_url: await this.storage.signGet(doc.storageKey, GET_TTL_SECONDS),
      extraction, suggested_customer_id: suggested,
      result: doc.resultEntity ? { entity: doc.resultEntity as NonNullable<DocumentDetail['result']>['entity'], id: doc.resultId } : null,
      history,
    };
  }

  /* ---------------- review and confirm (business 9.3.4–9.3.5) ---------------- */

  async confirm(ctx: ScopedContext, spId: string, id: string, input: DocumentConfirm & { expected_version: number }): Promise<DocumentDetail> {
    const doc = await this.repo.find(ctx.tx, spId, id);
    if (!doc || doc.status === 'DISCARDED') throw new AppError('NOT_FOUND');
    if (doc.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: await this.get(ctx, spId, id) });
    if (doc.status !== 'EXTRACTED' && doc.status !== 'MANUAL') throw new AppError('INVALID_STATE');
    const kind = doc.kind as DocumentKind;
    const dup = await this.repo.confirmedDuplicate(ctx.tx, spId, kind, input.counterparty_name, input.number, id);
    if (dup) throw new AppError('DOCUMENT_DUPLICATE', { document_id: dup });

    let result: { entity: 'invoice' | 'supplier_document' | 'supplier_invoice'; id: string | null };
    if (kind === 'ISSUED_INVOICE') {
      if (!input.customer_id) throw new AppError('VALIDATION_FAILED', undefined, { customer_id: 'common.required' });
      result = { entity: 'invoice', id: await this.createInvoice(ctx, spId, doc, input) };
    } else if (await this.isStandard(ctx, spId)) {
      result = { entity: 'supplier_invoice', id: await this.createSupplierInvoice(ctx, spId, id, input) };
    } else {
      // The supplier bill is kept as the reviewed document; the expenses slice (14) books it and the matching slice links it to an outflow.
      result = { entity: 'supplier_document', id: null };
    }
    const ok = await this.repo.setIfVersion(ctx.tx, id, input.expected_version, {
      status: 'CONFIRMED', reviewed: input, resultEntity: result.entity, resultId: result.id, confirmedAt: new Date(), confirmedBy: ctx.actor.id, updatedBy: ctx.actor.id,
    });
    if (!ok) throw new AppError('VERSION_CONFLICT');
    await recordAudit(ctx.tx, ctx, { action: 'document.confirmed', entity: 'document', entityId: id, spId, after: { kind, number: input.number, result } });
    if (result.entity === 'invoice' && result.id) await this.review.matchNewInvoice(ctx, spId, result.id, input.line_id);
    ctx.afterCommit(async () => this.publish(ctx, spId, id, 'CONFIRMED'));
    return this.get(ctx, spId, id);
  }

  /** An issued invoice uploaded from outside: `source = UPLOADED`, status ISSUED (business 9.1); the total wins over the lines (9.4). */
  private async createInvoice(ctx: ScopedContext, spId: string, doc: DocumentFull, input: DocumentConfirm): Promise<string> {
    const extracted = extractionOf(doc.extraction)?.lines ?? [];
    const sum = extracted.reduce((s, l) => addMoney(s, l.amount), '0.00');
    const useLines = extracted.length > 0 && compareMoney(sum, input.total) === 0;
    const lines = useLines
      ? extracted.map((l) => ({ description: l.description || input.number, quantity: l.quantity, unit_price: l.unit_price }))
      : [{ description: input.notes || input.number, quantity: '1', unit_price: input.total }];
    const created = await this.invoices.create(ctx, spId, {
      type: 'INVOICE', customer_id: input.customer_id!, number: input.number, issued_at: input.issued_at, due_at: input.due_at, currency: input.currency,
      ...(input.notes ? { notes: input.notes } : {}), lines, issue: true,
    } as Parameters<InvoicesService['create']>[2]);
    await ctx.tx.execute(sql`UPDATE invoice SET source = 'UPLOADED' WHERE id = ${created.id}`);
    return created.id;
  }

  private async isStandard(ctx: ScopedContext, spId: string): Promise<boolean> {
    const r = await ctx.tx.execute(sql`SELECT tax_regime FROM sp WHERE id = ${spId}`);
    return (r.rows[0] as { tax_regime?: string } | undefined)?.tax_regime === 'STANDARD';
  }

  /**
   * A bill of a `STANDARD` SP becomes a supplier invoice in Knjiga obaveza (business 26.7, 09.3): received today (or on
   * its date if later), input PDV deductible when there is any. Bills in a foreign currency are refused: supplier
   * invoices are kept in KM.
   */
  private async createSupplierInvoice(ctx: ScopedContext, spId: string, documentId: string, input: DocumentConfirm): Promise<string> {
    if (input.currency !== 'BAM') throw new AppError('VALIDATION_FAILED', undefined, { currency: 'documents.err_bill_currency' });
    const vat = input.vat_amount ?? '0.00';
    if (compareMoney(vat, input.total) > 0) throw new AppError('VALIDATION_FAILED', undefined, { vat_amount: 'documents.err_bill_vat' });
    const today = sarajevoToday();
    const created = await this.pdv.createSupplierInvoice(ctx, spId, {
      supplier_name: input.counterparty_name, ...(input.counterparty_tax_id ? { supplier_tax_id: input.counterparty_tax_id.slice(0, 20) } : {}),
      number: input.number, invoice_date: input.issued_at, received_date: today < input.issued_at ? input.issued_at : today, due_date: input.due_at,
      net_amount: subMoney(input.total, vat), vat_amount: vat, vat_deductible: compareMoney(vat, '0.00') > 0,
      ...(input.notes ? { note: input.notes.slice(0, 500) } : {}),
    });
    await ctx.tx.execute(sql`UPDATE supplier_invoice SET document_id = ${documentId} WHERE id = ${created.id}`);
    return created.id;
  }

  async discard(ctx: ScopedContext, spId: string, id: string): Promise<void> {
    const doc = await this.repo.find(ctx.tx, spId, id);
    if (!doc || doc.status === 'DISCARDED') throw new AppError('NOT_FOUND');
    if (doc.status === 'CONFIRMED' || doc.status === 'SCANNING') throw new AppError('INVALID_STATE');
    // The file stays in storage (retention); a discarded document frees its content hash for a later upload.
    await this.repo.set(ctx.tx, id, { status: 'DISCARDED', updatedBy: ctx.actor.id });
    await recordAudit(ctx.tx, ctx, { action: 'document.discarded', entity: 'document', entityId: id, spId, before: { status: doc.status } });
    ctx.afterCommit(async () => this.publish(ctx, spId, id, 'DISCARDED'));
  }
}
