import type { DocumentFailure, DocumentKind, ExtractedFields, ExtractedLine, FailureReason } from '@sp/contracts';
import { FAILURE_REASONS, DOCUMENT_FAILURES, ExtractedFieldsSchema, ExtractedLineSchema, WARNING_CODES } from '@sp/contracts';
import { addMoney, money as roundMoney, subMoney } from '@sp/domain';
import { z } from 'zod';
import { DUPLICATE_KINDS, type DuplicatePair } from '../../ports';
import type { EmailJob, ParsedLine, ParsedStatement, ParserJob, StatementKey } from '../../ports';

/**
 * THE ONLY PLACE THAT KNOWS VORXOS' WIRE FORMAT. Checked against the `vorxos-services` code on 2026-12-22
 * (`libs/db/src/resources.ts`, `apps/api/src/jobs`, `libs/schemas/system/*.json`, `libs/shared/src/enums.ts`).
 *
 *  - Auth: `Authorization: Bearer <VORXOS_API_KEY>`. Create: `POST /v1/jobs` as `multipart/form-data` (`document_type` and
 *    the file; the other way, a presigned upload and then `documents[].upload_id`, is not used). `Idempotency-Key` replays
 *    the original job for the same file.
 *  - `GET /v1/jobs/{id}` has the status and counts only, never the documents. They are in `GET /v1/jobs/{id}/results`:
 *    `{ data: [{ document, result }], next_cursor, has_more }`, failed ones with `include_failed=true`. Skipped ones are
 *    only in `GET /v1/jobs/{id}/documents`.
 *  - Document: `document_type` is what an email's file was classified as (null in a job of one declared type), and
 *    `failure: { code, message, retryable }`. Result: `{ schema: { id }, confidence, warnings: [{ path, code, message }], data }`.
 *  - `data` is flat; amounts are JSON numbers, debits negative; almost every field may be null.
 *  - `DELETE /v1/jobs/{id}?purge=true` (204) deletes a job with its files, documents and results, whatever its state;
 *    `DELETE /v1/documents/{id}` (204) one finished document. Unknown ids, malformed ones too, are 404.
 *  - `GET /v1/statement-duplicates?status=open` (not paged): pairs over the whole account. VorxOS compares a statement in the
 *    transaction that finishes its document, so the pairs of a job exist once the job is terminal. Deleting a document
 *    deletes its pairs; `POST /v1/statement-duplicates/{id}/dismiss` settles one as not a duplicate.
 *  - Errors: `{ error: { code, message, details? } }`; 402 = out of credits, 413 = too large, 415 = format, 429 = `Retry-After`.
 */

export const VORXOS_JOB_STATUSES = ['QUEUED', 'PROCESSING', 'COMPLETED', 'PARTIALLY_FAILED', 'FAILED', 'CANCELLED'] as const;
export type VorxosJobStatus = (typeof VORXOS_JOB_STATUSES)[number];
export const VORXOS_TERMINAL: readonly string[] = ['COMPLETED', 'PARTIALLY_FAILED', 'FAILED', 'CANCELLED'];

export type VorxosDocumentType = 'BANK_STATEMENT' | 'OUTGOING_INVOICE' | 'INCOMING_INVOICE';
export const VORXOS_TYPE_OF_KIND: Record<DocumentKind, VorxosDocumentType> = { ISSUED_INVOICE: 'OUTGOING_INVOICE', SUPPLIER_BILL: 'INCOMING_INVOICE' };

export type VorxosCreateRequest = { document_type: VorxosDocumentType; file_name: string; mime: string; bytes: Uint8Array };

const Num = z.union([z.string(), z.number()]);
const Nullish = <T extends z.ZodType>(t: T) => t.nullish();

const RawStatementSchema = z.object({
  bank_name: Nullish(z.string()), account_number: Nullish(z.string()), account_iban: Nullish(z.string()), statement_number: Nullish(z.string()),
  period_start: z.iso.date(), period_end: z.iso.date(), currency: z.string(),
  opening_balance: Nullish(Num), closing_balance: Nullish(Num), total_credits: Nullish(Num), total_debits: Nullish(Num),
  transactions: z.array(z.object({
    date: z.iso.date(), value_date: Nullish(z.iso.date()), amount: Num, description: Nullish(z.string()), counterparty_name: Nullish(z.string()),
    counterparty_iban: Nullish(z.string()), reference: Nullish(z.string()), fee: Nullish(Num), balance_after: Nullish(Num),
    // Optional payment-slip facts (business 12.3.2). VorxOS does not send them yet; when it does, the app stops reading them from the text.
    revenue_code: Nullish(z.string()), tax_period_from: Nullish(z.string()), tax_period_to: Nullish(z.string()),
  })),
});
const isoDate = (v: string | null | undefined): string | null => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

const NStr = Nullish(z.string());
const RawInvoiceSchema = z.object({
  invoice_number: NStr, issue_date: NStr, due_date: NStr, currency: NStr, payment_reference: NStr,
  seller_name: NStr, seller_address: NStr, seller_tax_id: NStr, seller_vat_id: NStr,
  buyer_name: NStr, buyer_address: NStr, buyer_tax_id: NStr, buyer_vat_id: NStr,
  total: Nullish(Num), amount_due: Nullish(Num), tax_total: Nullish(Num),
  payment_accounts: z.array(z.object({ account_number: NStr, iban: NStr })).default([]),
  line_items: z.array(z.object({ description: z.string(), quantity: Nullish(Num), unit_price: Nullish(Num), net_amount: Nullish(Num), gross_amount: Nullish(Num) })).default([]),
});

/** `GET /v1/jobs/{id}`. */
export const JobResourceSchema = z.object({ id: z.string(), status: z.string(), document_type: NStr, skipped_count: Nullish(z.number()) });

const DocumentResourceSchema = z.object({ id: z.string(), status: z.string(), document_type: NStr, failure: Nullish(z.object({ code: z.string() })) });
const WarningsSchema = z.array(z.object({ path: z.string().default(''), code: z.string() }));
export const ResultsPageSchema = z.object({
  data: z.array(z.object({
    document: DocumentResourceSchema,
    result: Nullish(z.object({ schema: Nullish(z.object({ id: z.string() })), confidence: Nullish(z.number()), warnings: WarningsSchema.nullish(), data: z.unknown() })),
  })),
  next_cursor: NStr,
});
export const DocumentsPageSchema = z.object({ data: z.array(DocumentResourceSchema), next_cursor: NStr });

export type RawDocument = {
  id: string;
  status: string;
  /** What it was read as; the job's own type when VorxOS did not classify it. */
  type: string | null;
  failure: string | null;
  confidence: number | null;
  warnings: { path: string; code: string }[];
  /** Undefined when there is no result (failed, skipped, or a type VorxOS cannot read yet). */
  data?: unknown;
};
/** A job with its documents, put together by the client from the calls above. `documents` is empty while it runs. */
export type RawJob = { id: string; status: string; documents: RawDocument[] };

const typeOfSchema = (id: string | undefined) => (id?.startsWith('sys_bank_statement') ? 'BANK_STATEMENT' : id?.startsWith('sys_incoming_invoice') ? 'INCOMING_INVOICE' : id?.startsWith('sys_outgoing_invoice') ? 'OUTGOING_INVOICE' : null);

export function toRawDocument(jobType: string | null | undefined, item: { document: z.infer<typeof DocumentResourceSchema>; result?: z.infer<typeof ResultsPageSchema>['data'][number]['result'] }): RawDocument {
  const { document: d, result } = item;
  return {
    id: d.id, status: d.status, type: d.document_type ?? jobType ?? typeOfSchema(result?.schema?.id), failure: d.failure?.code ?? null,
    confidence: result?.confidence ?? null, warnings: result?.warnings ?? [], ...(result ? { data: result.data } : {}),
  };
}

const PairSideSchema = z.object({ document_id: z.string(), job_id: z.string(), period_start: NStr, period_end: NStr, statement_number: NStr, currency: NStr });
const DuplicatesSchema = z.object({ data: z.array(z.object({ id: z.string(), kind: z.enum(DUPLICATE_KINDS), statements: z.tuple([PairSideSchema, PairSideSchema]) })) });

/** An answer that does not fit is no answer: the caller must not take it for "no duplicates". */
export function toDuplicatePairs(body: unknown): DuplicatePair[] {
  const parsed = DuplicatesSchema.safeParse(body);
  if (!parsed.success) throw new ContractMismatch(`statement duplicates: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.code}`).join(', ')}`);
  const side = (s: z.infer<typeof PairSideSchema>) => ({ documentId: s.document_id, jobId: s.job_id, periodFrom: s.period_start ?? null, periodTo: s.period_end ?? null, statementNumber: s.statement_number ?? null, currency: s.currency ?? null });
  return parsed.data.data.map((p) => ({ id: p.id, kind: p.kind, statements: [side(p.statements[0]), side(p.statements[1])] }));
}

export const CreateResponseSchema = z.object({ id: z.string(), status: Nullish(z.string()) });

/** VorxOS failure code → our reason. The ones nobody here can act on (`LLM_ERROR`, `TIMEOUT`...) are an internal failure. */
export function mapFailure(reason: string | null | undefined): FailureReason {
  const r = (reason ?? '').toUpperCase();
  if (r === 'UNSUPPORTED_MEDIA_TYPE') return 'UNSUPPORTED_FORMAT';
  return (FAILURE_REASONS as readonly string[]).includes(r) ? (r as FailureReason) : 'INTERNAL';
}
/** The documents slice has no INSUFFICIENT_CREDITS or PASSWORD_PROTECTED: those are not the user's to fix per scan. */
export function mapDocumentFailure(reason: string | null | undefined): DocumentFailure {
  const r = (reason ?? '').toUpperCase();
  if (r === 'PASSWORD_PROTECTED') return 'FILE_CORRUPTED';
  if (r === 'UNSUPPORTED_MEDIA_TYPE') return 'UNSUPPORTED_FORMAT';
  return (DOCUMENT_FAILURES as readonly string[]).includes(r) ? (r as DocumentFailure) : 'INTERNAL';
}

/** A payload that does not fit the shape above. Surfaces as an internal failure of the job, never as bad data in the ledger. */
export class ContractMismatch extends Error {}

/** A decimal with at most two significant decimals → `-123.40`. Floats from JSON numbers are rounded through toFixed(2) and refused if lossy. */
export function toMoney(v: string | number): string {
  const s = typeof v === 'number' ? v.toFixed(4).replace(/0+$/, '') : v.trim();
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(s);
  if (!m) throw new ContractMismatch(`not a decimal amount: ${String(v)}`);
  const frac = m[3] ?? '';
  if (frac.length > 2 && /[1-9]/.test(frac.slice(2))) throw new ContractMismatch(`more than two decimals: ${String(v)}`);
  const out = `${m[2]}.${frac.slice(0, 2).padEnd(2, '0')}`;
  return m[1] && /[1-9]/.test(out) ? `-${out}` : out;
}
const money = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? null : toMoney(v));

const unsigned = (m: string) => (m.startsWith('-') ? m.slice(1) : m);
/** A fee of 0 is VorxOS's "no fee". */
const feeOf = (v: string | number | null | undefined) => { const m = money(v); return m && /[1-9]/.test(m) ? unsigned(m) : null; };

/** The account as printed; a statement with only a BiH IBAN has the 16-digit number inside it. */
function accountOf(number: string | null | undefined, iban: string | null): string {
  if (number && /\d/.test(number)) return number;
  if (iban) return /^BA\d{18}$/.test(iban) ? iban.slice(4) : iban;
  throw new ContractMismatch('no account number');
}

function statementOf(doc: RawDocument): ParsedStatement {
  const parsed = RawStatementSchema.safeParse(doc.data);
  // Only where it does not fit, never the values: the message is logged.
  if (!parsed.success) throw new ContractMismatch(`statement payload: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.code}`).join(', ')}`);
  const s = parsed.data;
  if (s.currency !== 'BAM' && s.currency !== 'EUR' && s.currency !== 'USD') throw new ContractMismatch(`currency ${s.currency}`);
  const lines: ParsedLine[] = s.transactions.map((r) => ({
    posted_at: r.date, value_date: r.value_date ?? null, amount: toMoney(r.amount), description: r.description ?? '', counterparty_name: r.counterparty_name ?? '',
    counterparty_account: r.counterparty_iban ?? null, reference: r.reference ?? null, bank_reference: null,
    fee: feeOf(r.fee), balance_after: money(r.balance_after),
    revenue_code: r.revenue_code ? r.revenue_code.replace(/\D/g, '') || null : null, tax_period_from: isoDate(r.tax_period_from), tax_period_to: isoDate(r.tax_period_to),
  }));
  const totalIn = unsigned(money(s.total_credits) ?? addMoney('0.00', ...lines.filter((l) => !l.amount.startsWith('-')).map((l) => l.amount)));
  const totalOut = unsigned(money(s.total_debits) ?? addMoney('0.00', ...lines.filter((l) => l.amount.startsWith('-')).map((l) => l.amount.slice(1))));

  const warnings: ParsedStatement['warnings'] = doc.warnings.map((w) => {
    const m = /^\/transactions\/(\d+)/.exec(w.path);
    const line = m ? lines[Number(m[1])] : undefined;
    const code = (WARNING_CODES as readonly string[]).includes(w.code) ? w.code : 'LOW_CONFIDENCE';
    // VorxOS corrected a misread value itself and keeps the warning only as a record.
    return { code, row: m ? Number(m[1]) + 1 : null, detail: line ? `${line.posted_at} · ${line.amount}` : null, ...(code === 'MISREAD_FIXED' ? { resolved: true } : {}) };
  });
  // A balance that is not printed follows from the other one; a person confirms it before booking.
  let opening = money(s.opening_balance), closing = money(s.closing_balance);
  if (opening === null && closing === null) throw new ContractMismatch('no balances');
  if (opening === null || closing === null) warnings.push({ code: 'LOW_CONFIDENCE', row: null, detail: null });
  opening ??= subMoney(addMoney(closing!, totalOut), totalIn);
  closing ??= subMoney(addMoney(opening, totalIn), totalOut);

  const iban = s.account_iban ? s.account_iban.replace(/\s+/g, '').toUpperCase() : null;
  return {
    document_id: doc.id,
    bank_name: s.bank_name ?? null, account_number: accountOf(s.account_number, iban), iban, statement_number: s.statement_number ?? null,
    period_from: s.period_start, period_to: s.period_end, currency: s.currency,
    opening_balance: opening, closing_balance: closing, total_in: totalIn, total_out: totalOut, warnings, lines,
  };
}

const isRead = (d: RawDocument) => d.status === 'COMPLETED' || d.status === 'NEEDS_REVIEW';
/** Files that gave nothing for a reason: failed ones, and ones skipped with a failure (no credits left). */
const isFailed = (d: RawDocument) => d.status === 'FAILED' || (d.status === 'SKIPPED' && d.failure !== null);

type OnMismatch = (documentId: string, problem: string) => void;

/**
 * A job VorxOS made from an email (classified, R22) → its bank statements. Other kinds of documents are counted, not
 * failed: the email may carry both. A bank statement we cannot use is a failure, never "no statement".
 */
export function toEmailJob(job: RawJob, onMismatch: OnMismatch = () => {}): EmailJob {
  if (!VORXOS_TERMINAL.includes(job.status)) return { status: 'RUNNING' };
  const statements: ParsedStatement[] = [];
  const failures: FailureReason[] = job.documents.filter(isFailed).map((d) => mapFailure(d.failure));
  let otherDocuments = 0;
  for (const d of job.documents.filter(isRead)) {
    if (d.type !== 'BANK_STATEMENT') { otherDocuments++; continue; }
    try { statements.push(statementOf(d)); } catch (e) {
      if (!(e instanceof ContractMismatch)) throw e;
      onMismatch(d.id, e.message);
      failures.push('INTERNAL');
    }
  }
  if (statements.length === 0 && failures.length > 0) return { status: 'FAILED', reason: failures[0]! };
  // A job that ended without a single document (cancelled, or failed as a whole) read nothing.
  if (statements.length === 0 && otherDocuments === 0) return { status: 'FAILED', reason: job.status === 'COMPLETED' ? 'NO_CONTENT' : 'INTERNAL' };
  return { status: 'DONE', statements, otherDocuments, failedDocuments: failures.length };
}

const keyOf = (s: StatementKey) => [s.account_number, s.statement_number ?? '', s.period_from, s.period_to, s.currency].join('|');

/**
 * The documents of a job that hold the given statements, and whether anything else is left in it. A document we could not
 * read was never imported, so it is never one of them. `missing`: statements no document holds (any more).
 */
export function documentsOf(job: RawJob, keys: StatementKey[]): { ids: string[]; othersLeft: boolean; missing: number } {
  const wanted = new Set(keys.map(keyOf));
  const found = new Set<string>();
  const ids: string[] = [];
  for (const d of job.documents) {
    if (!isRead(d) || d.type !== 'BANK_STATEMENT') continue;
    try {
      const key = keyOf(statementOf(d));
      if (wanted.has(key)) { ids.push(d.id); found.add(key); }
    } catch (e) {
      if (!(e instanceof ContractMismatch)) throw e;
    }
  }
  return { ids, othersLeft: ids.length < job.documents.length, missing: wanted.size - found.size };
}

/** A finished (or running) statement job → the port's `ParserJob`. */
export function toParserJob(job: RawJob, onMismatch: OnMismatch = () => {}): ParserJob {
  if (job.status === 'QUEUED') return { status: 'QUEUED' };
  if (!VORXOS_TERMINAL.includes(job.status)) return { status: 'PROCESSING' };
  if (job.status === 'CANCELLED') return { status: 'CANCELLED', reason: 'INTERNAL' };
  const good = job.documents.filter(isRead);
  if (good.length === 0) {
    const failed = job.documents.find(isFailed);
    // A completed job with no statement at all is "no content"; a failed one carries the provider's reason.
    return job.status === 'COMPLETED' && !failed ? { status: 'COMPLETED', statements: [] } : { status: 'FAILED', reason: mapFailure(failed?.failure) };
  }
  const statements: ParsedStatement[] = [];
  for (const d of good) {
    try { statements.push(statementOf(d)); } catch (e) {
      if (!(e instanceof ContractMismatch)) throw e;
      onMismatch(d.id, e.message);
      return { status: 'FAILED', reason: 'INTERNAL' };
    }
  }
  return { status: 'COMPLETED', statements };
}

export type OcrOutcome =
  | { status: 'PENDING' }
  | { status: 'FAILED'; reason: DocumentFailure }
  | { status: 'COMPLETED'; fields: ExtractedFields; confidence: Record<string, number>; lines: ExtractedLine[] };

/** Unit prices may have more decimals than money has; a scan only prefills the form, so they are rounded. */
const rounded = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? null : roundMoney(v));

/** An invoice/bill job → our extracted fields: the other party is the seller of a bill and the buyer of an issued invoice. */
export function toOcrOutcome(job: RawJob, kind: DocumentKind, onMismatch: OnMismatch = () => {}): OcrOutcome {
  if (!VORXOS_TERMINAL.includes(job.status)) return { status: 'PENDING' };
  const doc = job.documents.find(isRead);
  if (!doc) return { status: 'FAILED', reason: mapDocumentFailure(job.documents.find(isFailed)?.failure) };
  if (doc.warnings.some((w) => w.code === 'WRONG_DOCUMENT_TYPE')) return { status: 'FAILED', reason: 'WRONG_DOCUMENT_TYPE' };
  const parsed = RawInvoiceSchema.safeParse(doc.data);
  if (!parsed.success) {
    onMismatch(doc.id, `invoice payload: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.code}`).join(', ')}`);
    return { status: 'FAILED', reason: 'INTERNAL' };
  }
  const d = parsed.data;
  const bill = kind === 'SUPPLIER_BILL';
  const account = bill ? d.payment_accounts[0] : undefined;
  const fields = ExtractedFieldsSchema.safeParse({
    number: d.invoice_number ?? null, issued_at: isoDate(d.issue_date), due_at: isoDate(d.due_date),
    counterparty_name: (bill ? d.seller_name : d.buyer_name) ?? null,
    counterparty_tax_id: (bill ? d.seller_tax_id ?? d.seller_vat_id : d.buyer_tax_id ?? d.buyer_vat_id) ?? null,
    counterparty_address: (bill ? d.seller_address : d.buyer_address) ?? null,
    counterparty_country: null, counterparty_account: account?.iban ?? account?.account_number ?? null,
    currency: d.currency ?? null, total: rounded(d.total ?? d.amount_due), vat_amount: rounded(d.tax_total), payment_reference: d.payment_reference ?? null,
    suggested_category: null, notes: null,
  });
  if (!fields.success) {
    onMismatch(doc.id, `invoice fields: ${fields.error.issues.map((i) => `${i.path.join('.')} ${i.code}`).join(', ')}`);
    return { status: 'FAILED', reason: 'INTERNAL' };
  }
  // A line without a price, or a negative one (a discount), has no place in the form: the total wins and the form warns.
  const lines = d.line_items.flatMap((i) => {
    const line = ExtractedLineSchema.safeParse({ description: i.description, quantity: String(i.quantity ?? 1), unit_price: rounded(i.unit_price ?? i.net_amount), amount: rounded(i.gross_amount ?? i.net_amount) });
    return line.success ? [line.data] : [];
  });
  // VorxOS rates the document as a whole, not field by field.
  return { status: 'COMPLETED', fields: fields.data, confidence: doc.confidence === null ? {} : { total: Math.min(1, Math.max(0, doc.confidence)) }, lines };
}
