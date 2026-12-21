import type { DocumentFailure, DocumentKind, ExtractedFields, ExtractedLine, FailureReason } from '@sp/contracts';
import { FAILURE_REASONS, DOCUMENT_FAILURES, ExtractedFieldsSchema, ExtractedLineSchema } from '@sp/contracts';
import { addMoney } from '@sp/domain';
import { z } from 'zod';
import type { EmailJob, ParsedLine, ParsedStatement, ParserJob } from '../../ports';

/**
 * THE ONLY PLACE THAT KNOWS VORXOS' WIRE FORMAT.
 *
 * ASSUMPTIONS: the real VorxOS API reference is not in this repository (spec 05 §5.4 and business 09/11 describe the
 * flow and the status vocabulary, not the JSON). Everything below that is not stated in those specs is an assumption
 * to verify against the VorxOS documentation. If VorxOS differs, change this file and `vorxos.contract.test.ts`
 * only; the client, the parser and the OCR provider do not look inside payloads.
 *
 * From the specs (kept): job statuses QUEUED, PROCESSING, COMPLETED, PARTIALLY_FAILED, FAILED, CANCELLED; document
 * statuses PENDING, PROCESSING, TRIAGING, COMPLETED, NEEDS_REVIEW, FAILED, SKIPPED, SPLIT (SPLIT containers are not
 * imported); failure reasons PAGE_LIMIT_EXCEEDED, FILE_TOO_LARGE, PASSWORD_PROTECTED, FILE_CORRUPTED,
 * UNSUPPORTED_FORMAT, NO_CONTENT, INSUFFICIENT_CREDITS; warning codes of business 11.4.
 *
 * Assumed (ours to confirm):
 *  - Auth: `Authorization: Bearer <VORXOS_API_KEY>`; create is `POST {base}/v1/jobs` and read is `GET {base}/v1/jobs/{id}`.
 *  - Create body (JSON): `{ document_type, file_name, source_url | file_base64, webhook_url, language }`; response `{ id, status }`.
 *    `Idempotency-Key` header makes a repeated create return the same job.
 *  - Job: `{ id, status, document_type, queue_position?, eta_seconds?, failure_reason?, documents: [{ id, status, failure_reason?, data }] }`.
 *  - Statement `data`: `{ header: {...}, warnings: [...], rows: [...] }`; amounts are decimal strings (numbers tolerated), dates `YYYY-MM-DD`,
 *    `rows[].amount` is signed (debits negative).
 *  - Invoice/bill `data`: `{ document_kind, number, issue_date, due_date, counterparty: {...}, currency, total, vat_amount, payment_reference,
 *    category, notes, items: [...], confidence: { <vorxos field>: 0..1 } }`.
 *  - Webhook: `POST` with header `X-Vorxos-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with VORXOS_WEBHOOK_SECRET>`,
 *    body `{ event: 'job.completed' | 'job.failed' | ..., job_id }`. We never trust the body: we re-read the job with the API key.
 *  - Errors: 402 = out of credits, 413 = file too large, 429 = rate limited (with `Retry-After` seconds), 5xx = retry.
 */

export const VORXOS_JOB_STATUSES = ['QUEUED', 'PROCESSING', 'COMPLETED', 'PARTIALLY_FAILED', 'FAILED', 'CANCELLED'] as const;
export type VorxosJobStatus = (typeof VORXOS_JOB_STATUSES)[number];
export const VORXOS_TERMINAL: readonly string[] = ['COMPLETED', 'PARTIALLY_FAILED', 'FAILED', 'CANCELLED'];

export type VorxosDocumentType = 'BANK_STATEMENT' | 'INVOICE_ISSUED' | 'INVOICE_RECEIVED';
export const VORXOS_TYPE_OF_KIND: Record<DocumentKind, VorxosDocumentType> = { ISSUED_INVOICE: 'INVOICE_ISSUED', SUPPLIER_BILL: 'INVOICE_RECEIVED' };

export type VorxosCreateRequest = {
  document_type: VorxosDocumentType;
  file_name: string;
  source_url?: string;
  file_base64?: string;
  webhook_url?: string;
  language: 'bs';
};

const Num = z.union([z.string(), z.number()]);
const Nullish = <T extends z.ZodType>(t: T) => t.nullish();

const RawStatementSchema = z.object({
  header: z.object({
    bank_name: Nullish(z.string()), account_number: z.string(), iban: Nullish(z.string()), statement_number: Nullish(z.string()),
    period_from: z.string(), period_to: z.string(), currency: z.string(),
    opening_balance: Num, closing_balance: Num, total_in: Nullish(Num), total_out: Nullish(Num),
  }),
  warnings: z.array(z.object({ code: z.string(), row: Nullish(z.number()), detail: Nullish(z.string()) })).default([]),
  rows: z.array(z.object({
    date: z.string(), value_date: Nullish(z.string()), amount: Num, description: z.string().default(''), counterparty_name: z.string().default(''),
    counterparty_account: Nullish(z.string()), reference: Nullish(z.string()), bank_reference: Nullish(z.string()), fee: Nullish(Num), balance: Nullish(Num),
    // Optional payment-slip facts (business 12.3.2). VorxOS does not send them yet; when it does, the app stops reading them from the text.
    revenue_code: Nullish(z.string()), tax_period_from: Nullish(z.string()), tax_period_to: Nullish(z.string()),
  })),
});
const isoDate = (v: string | null | undefined): string | null => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

const RawInvoiceSchema = z.object({
  document_kind: Nullish(z.string()),
  number: Nullish(z.string()), issue_date: Nullish(z.string()), due_date: Nullish(z.string()),
  counterparty: Nullish(z.object({ name: Nullish(z.string()), tax_id: Nullish(z.string()), address: Nullish(z.string()), country: Nullish(z.string()), account: Nullish(z.string()) })),
  currency: Nullish(z.string()), total: Nullish(Num), vat_amount: Nullish(Num), payment_reference: Nullish(z.string()), category: Nullish(z.string()), notes: Nullish(z.string()),
  items: z.array(z.object({ description: z.string(), quantity: Num.default('1'), unit_price: Num, amount: Num })).default([]),
  confidence: z.record(z.string(), z.number()).default({}),
});

export const RawJobSchema = z.object({
  id: z.string(),
  status: z.string(),
  document_type: Nullish(z.string()),
  queue_position: Nullish(z.number()),
  eta_seconds: Nullish(z.number()),
  failure_reason: Nullish(z.string()),
  documents: z.array(z.object({ id: Nullish(z.string()), status: z.string(), failure_reason: Nullish(z.string()), data: z.unknown().optional() })).default([]),
});
export type RawJob = z.infer<typeof RawJobSchema>;

export const CreateResponseSchema = z.object({ id: z.string(), status: Nullish(z.string()) });

/** VorxOS failure reason (or error code) → our reason. Unknown values are an internal failure. */
export function mapFailure(reason: string | null | undefined): FailureReason {
  const r = (reason ?? '').toUpperCase();
  return (FAILURE_REASONS as readonly string[]).includes(r) ? (r as FailureReason) : 'INTERNAL';
}
/** The documents slice has no INSUFFICIENT_CREDITS or PASSWORD_PROTECTED: those are not the user's to fix per scan. */
export function mapDocumentFailure(reason: string | null | undefined): DocumentFailure {
  const r = (reason ?? '').toUpperCase();
  if (r === 'PASSWORD_PROTECTED') return 'FILE_CORRUPTED';
  return (DOCUMENT_FAILURES as readonly string[]).includes(r) ? (r as DocumentFailure) : 'INTERNAL';
}

/** A payload that does not fit the assumed shape. Surfaces as an internal failure of the job, never as bad data in the ledger. */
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

function statementOf(data: unknown): ParsedStatement {
  const parsed = RawStatementSchema.safeParse(data);
  if (!parsed.success) throw new ContractMismatch(`statement payload: ${parsed.error.message}`);
  const { header: h, warnings, rows } = parsed.data;
  if (h.currency !== 'BAM' && h.currency !== 'EUR' && h.currency !== 'USD') throw new ContractMismatch(`currency ${h.currency}`);
  const lines: ParsedLine[] = rows.map((r) => ({
    posted_at: r.date, value_date: r.value_date ?? null, amount: toMoney(r.amount), description: r.description, counterparty_name: r.counterparty_name,
    counterparty_account: r.counterparty_account ?? null, reference: r.reference ?? null, bank_reference: r.bank_reference ?? null,
    fee: money(r.fee), balance_after: money(r.balance),
    revenue_code: r.revenue_code ? r.revenue_code.replace(/\D/g, '') || null : null, tax_period_from: isoDate(r.tax_period_from), tax_period_to: isoDate(r.tax_period_to),
  }));
  const ins = lines.filter((l) => !l.amount.startsWith('-')).map((l) => l.amount);
  const outs = lines.filter((l) => l.amount.startsWith('-')).map((l) => l.amount.slice(1));
  return {
    bank_name: h.bank_name ?? null, account_number: h.account_number, iban: h.iban ?? null, statement_number: h.statement_number ?? null,
    period_from: h.period_from, period_to: h.period_to, currency: h.currency,
    opening_balance: toMoney(h.opening_balance), closing_balance: toMoney(h.closing_balance),
    total_in: money(h.total_in) ?? addMoney('0.00', ...ins), total_out: money(h.total_out) ?? addMoney('0.00', ...outs),
    warnings: warnings.map((w) => ({ code: w.code, row: w.row ?? null, detail: w.detail ?? null })), lines,
  };
}

/**
 * A job VorxOS made from an email (classified, R22) → its bank statements. A document whose data is not a statement (an
 * invoice, a contract) is counted, not failed: the email may carry both.
 */
export function toEmailJob(job: RawJob): EmailJob {
  if (!VORXOS_TERMINAL.includes(job.status)) return { status: 'RUNNING' };
  if (job.status === 'CANCELLED') return { status: 'FAILED', reason: 'INTERNAL' };
  const real = job.documents.filter((d) => d.status !== 'SPLIT' && d.status !== 'SKIPPED');
  const good = real.filter((d) => d.status === 'COMPLETED' || d.status === 'NEEDS_REVIEW');
  if (good.length === 0 && real.some((d) => d.status === 'FAILED')) return { status: 'FAILED', reason: mapFailure(real.find((d) => d.status === 'FAILED')?.failure_reason ?? job.failure_reason) };
  const statements: ParsedStatement[] = [];
  let otherDocuments = 0;
  for (const d of good) {
    try { statements.push(statementOf(d.data)); } catch (e) { if (e instanceof ContractMismatch) otherDocuments++; else throw e; }
  }
  return { status: 'DONE', statements, otherDocuments };
}

/** A finished (or running) statement job → the port's `ParserJob`. */
export function toParserJob(job: RawJob): ParserJob {
  if (job.status === 'QUEUED') return { status: 'QUEUED', ...(job.queue_position != null ? { queuePosition: job.queue_position } : {}), ...(job.eta_seconds != null ? { etaSeconds: job.eta_seconds } : {}) };
  if (!VORXOS_TERMINAL.includes(job.status)) return { status: 'PROCESSING' };
  if (job.status === 'CANCELLED') return { status: 'CANCELLED', reason: 'INTERNAL' };
  // SPLIT containers and skipped documents are not statements (business 11.2).
  const real = job.documents.filter((d) => d.status !== 'SPLIT' && d.status !== 'SKIPPED');
  const good = real.filter((d) => d.status === 'COMPLETED' || d.status === 'NEEDS_REVIEW');
  if (good.length === 0) {
    const failed = real.find((d) => d.status === 'FAILED');
    // A completed job with no statement at all is "no content"; a failed one carries the provider's reason.
    return job.status === 'COMPLETED' && !failed ? { status: 'COMPLETED', statements: [] } : { status: 'FAILED', reason: mapFailure(failed?.failure_reason ?? job.failure_reason) };
  }
  try {
    return { status: 'COMPLETED', statements: good.map((d) => statementOf(d.data)) };
  } catch (e) {
    if (e instanceof ContractMismatch) return { status: 'FAILED', reason: 'INTERNAL' };
    throw e;
  }
}

/** Counter-party field names differ between us and VorxOS; confidence keys are translated alongside. */
const CONFIDENCE_KEY: Record<string, keyof ExtractedFields> = {
  number: 'number', issue_date: 'issued_at', due_date: 'due_at', 'counterparty.name': 'counterparty_name', 'counterparty.tax_id': 'counterparty_tax_id',
  'counterparty.address': 'counterparty_address', 'counterparty.country': 'counterparty_country', 'counterparty.account': 'counterparty_account',
  currency: 'currency', total: 'total', vat_amount: 'vat_amount', payment_reference: 'payment_reference', category: 'suggested_category', notes: 'notes',
};

export type OcrOutcome =
  | { status: 'PENDING' }
  | { status: 'FAILED'; reason: DocumentFailure }
  | { status: 'COMPLETED'; detected: DocumentKind | null; fields: ExtractedFields; confidence: Record<string, number>; lines: ExtractedLine[] };

/** An invoice/bill job → our extracted fields. Exactly one document is expected. */
export function toOcrOutcome(job: RawJob): OcrOutcome {
  if (!VORXOS_TERMINAL.includes(job.status)) return { status: 'PENDING' };
  const doc = job.documents.find((d) => d.status === 'COMPLETED' || d.status === 'NEEDS_REVIEW');
  if (!doc) return { status: 'FAILED', reason: mapDocumentFailure(job.documents.find((d) => d.status === 'FAILED')?.failure_reason ?? job.failure_reason) };
  const parsed = RawInvoiceSchema.safeParse(doc.data);
  if (!parsed.success) return { status: 'FAILED', reason: 'INTERNAL' };
  const d = parsed.data;
  try {
    const fields = ExtractedFieldsSchema.parse({
      number: d.number ?? null, issued_at: d.issue_date ?? null, due_at: d.due_date ?? null,
      counterparty_name: d.counterparty?.name ?? null, counterparty_tax_id: d.counterparty?.tax_id ?? null, counterparty_address: d.counterparty?.address ?? null,
      counterparty_country: d.counterparty?.country ?? null, counterparty_account: d.counterparty?.account ?? null,
      currency: d.currency ?? null, total: money(d.total), vat_amount: money(d.vat_amount), payment_reference: d.payment_reference ?? null,
      suggested_category: d.category ?? null, notes: d.notes ?? null,
    });
    const lines = d.items.map((i) => ExtractedLineSchema.parse({ description: i.description, quantity: String(i.quantity), unit_price: toMoney(i.unit_price), amount: toMoney(i.amount) }));
    const confidence: Record<string, number> = {};
    for (const [k, v] of Object.entries(d.confidence)) {
      const ours = CONFIDENCE_KEY[k];
      if (ours) confidence[ours] = Math.min(1, Math.max(0, v));
    }
    const detected = d.document_kind === 'INVOICE_ISSUED' ? 'ISSUED_INVOICE' : d.document_kind === 'INVOICE_RECEIVED' ? 'SUPPLIER_BILL' : null;
    return { status: 'COMPLETED', detected, fields, confidence, lines };
  } catch {
    return { status: 'FAILED', reason: 'INTERNAL' };
  }
}
