import type { FailureReason } from '@sp/contracts';
import type { Tx } from '@sp/db';

/**
 * Ports of the statements slice (tech spec 05 §5.11). Services depend on these only; each has a real adapter and an
 * in-memory or fake one. Vendors change by writing an adapter, not by editing services.
 */

export const STORAGE = Symbol('STORAGE');
export const STATEMENT_DUPLICATES = Symbol('STATEMENT_DUPLICATES');
export const DOCUMENT_PARSER = Symbol('DOCUMENT_PARSER');
export const MATCHING_ENGINE = Symbol('MATCHING_ENGINE');
export const UPLOAD_SCANNER = Symbol('UPLOAD_SCANNER');
export const EVENT_HUB = Symbol('EVENT_HUB');

/** Optional limits a cloud adapter signs into the upload URL; the local adapters ignore them. */
export type SignPutOptions = { contentType?: string; contentLength?: number };

/** Our private copy of record of every uploaded file (tech spec 05 §5.8). Keys: `{firm}/{sp}/statements/{yyyy-mm}/{uuid}.pdf`. */
export interface Storage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  read(key: string): Promise<Uint8Array | undefined>;
  head(key: string): Promise<{ size: number } | undefined>;
  delete(key: string): Promise<void>;
  /** A short-lived URL the browser PUTs the file to (≤ 15 min). */
  signPut(key: string, ttlSeconds: number, options?: SignPutOptions): Promise<{ url: string; expiresAt: Date }>;
  /** A short-lived URL for reading (≤ 1 h): the provider fetches from it, or the browser shows the PDF. */
  signGet(key: string, ttlSeconds: number): Promise<string>;
}

export type ParsedLine = {
  posted_at: string;
  value_date?: string | null;
  /** Signed decimal string: out is negative. */
  amount: string;
  description: string;
  counterparty_name: string;
  counterparty_account?: string | null;
  reference?: string | null;
  bank_reference?: string | null;
  fee?: string | null;
  balance_after?: string | null;
  /**
   * Payment-slip facts (business 12.3.2), for a parser that reads them: the 6-digit revenue code and the tax period
   * (`YYYY-MM-DD`). Optional: when absent the app reads them from the description and reference.
   */
  revenue_code?: string | null;
  tax_period_from?: string | null;
  tax_period_to?: string | null;
};
export type ParsedStatement = {
  /** The provider's id of the document; what its duplicate pairs name. */
  document_id?: string | null;
  bank_name: string | null;
  account_number: string;
  iban: string | null;
  statement_number: string | null;
  period_from: string;
  period_to: string;
  currency: 'BAM' | 'EUR' | 'USD';
  opening_balance: string;
  closing_balance: string;
  total_in: string;
  total_out: string;
  /** `resolved`: the provider already settled it; it is kept as a record and does not hold up booking. */
  warnings: { code: string; row?: number | null; detail?: string | null; resolved?: boolean }[];
  lines: ParsedLine[];
};
export type ParserJob =
  | { status: 'QUEUED'; queuePosition?: number; etaSeconds?: number }
  | { status: 'PROCESSING' }
  | { status: 'COMPLETED'; statements: ParsedStatement[] }
  | { status: 'FAILED' | 'CANCELLED'; reason: FailureReason };

/**
 * VorxOS (business 11.1, tech spec 05 §5.4). It only parses: it never decides matches. A job is created from the
 * stored file and polled; the response is normalized to our model and never stored raw as the model.
 */
export interface DocumentParser {
  /** `storageKey`: our copy of the file, so a real provider can fetch it from a signed URL instead of receiving the bytes. */
  createJob(input: { fileName: string; bytes: Uint8Array; idempotencyKey: string; storageKey?: string }): Promise<{ jobId: string }>;
  getJob(jobId: string): Promise<ParserJob>;
  /**
   * A job the provider made from an email (tech 12.3): the files were classified, so it may hold statements and other
   * documents. Only the bank statements are returned; the rest are counted. Undefined while it runs.
   */
  getEmailJob(jobId: string): Promise<EmailJob>;
  /**
   * Deletes what the provider holds of deleted statements: the files, what was read from them and their corrections. `ALL`
   * removes the whole job; a list removes only those statements, because an email's job may also hold other SPs' statements
   * and other documents. What is already gone counts as deleted; anything else that fails throws and is tried again.
   */
  deleteStatements(jobId: string, which: 'ALL' | StatementKey[]): Promise<void>;
}

/** What tells one statement of a job from another: the values it was imported with. */
export type StatementKey = Pick<ParsedStatement, 'account_number' | 'statement_number' | 'period_from' | 'period_to' | 'currency'>;

export type EmailJob =
  | { status: 'RUNNING' }
  | { status: 'FAILED'; reason: FailureReason }
  /** `failedDocuments`: files that could not be read or used, next to statements that could. */
  | { status: 'DONE'; statements: ParsedStatement[]; otherDocuments: number; failedDocuments?: number };

/** The provider refused the job for a reason that retrying cannot fix (no credits, file too large...): the upload fails with `reason` at once. */
export class ProviderRejectedError extends Error {
  constructor(readonly reason: FailureReason, message: string) { super(message); }
}

export const DUPLICATE_KINDS = ['SAME_FILE', 'SAME_STATEMENT', 'CONTAINED', 'OVERLAP'] as const;
export type DuplicateKind = (typeof DUPLICATE_KINDS)[number];
/** One side of a pair, as the provider names it. */
export type ProviderStatement = { documentId: string; jobId: string; periodFrom: string | null; periodTo: string | null; statementNumber: string | null; currency: string | null };
export type DuplicatePair = { id: string; kind: DuplicateKind; statements: [ProviderStatement, ProviderStatement] };
/**
 * Statements that carry the same transactions (business 11.5). VorxOS finds them; we only ask. The list covers the whole
 * provider account, so a caller uses a pair only when both sides are statements of one SP, and shows or logs nothing of the rest.
 */
export interface StatementDuplicates {
  /** Pairs nobody has settled yet. Throws when the provider cannot answer: then nothing may be booked. */
  openPairs(): Promise<DuplicatePair[]>;
  /** Both statements count: the pair is not a duplicate. */
  dismiss(pairId: string): Promise<void>;
}

/** Virus-scan hook (business 23.1); the default adapter returns CLEAN. */
export interface UploadScanner {
  scan(bytes: Uint8Array): Promise<'CLEAN' | 'INFECTED'>;
}

/** `holdAuto`: an undone decision comes back as a question with the same suggestion, never applied again by itself (business 12.2.9, AC-12.2.7). */
/** `invoiceId`: an invoice that has just appeared. Only recent open inflows it explains are touched; no AI call is made (business 12.1.7). */
export type MatchTarget =
  | { statementId: string } | { spPending: true } | { lineIds: string[]; holdAuto?: boolean } | { invoiceId: string }
  /** Obligations were created or recalculated: the open outflows they may explain (business 12.1.7), except those of a statement being deleted. */
  | { obligations: true; exceptStatementId?: string | undefined };
export type MatchSummary = {
  processed: number; auto: number; review: number; noSuggestion: number;
  /** Years whose collected income changed because lines of booked statements were applied at once. */
  incomeYears: number[];
};
/**
 * The whole engine behind one port (tech spec 05 §5.5): the in-house implementation is the default adapter and a
 * `VorxosMatchingEngine` could replace it without touching resolutions, the review queue or learning.
 */
export interface MatchingEngine {
  match(ctx: { tx: Tx; firmId: string; spId: string }, target: MatchTarget): Promise<MatchSummary>;
}

/** A message on the live stream: ids and status only, never business data (tech spec 05 §5.3). */
export type LiveMessage = { type: string; entity: string; id: string; status?: string; progress?: number };
export interface EventHub {
  publish(scope: { firmId: string; spId: string }, message: LiveMessage): void;
  /** `spId` narrows the audience to one SP (SP users); `spIds` to a set (an accountant's assigned SPs). */
  subscribe(scope: { firmId: string; spId?: string | undefined; spIds?: ReadonlySet<string> | undefined }, listener: (message: LiveMessage, seq: number) => void): () => void;
}

export const STATEMENT_HOOKS = Symbol('STATEMENT_HOOKS');
/**
 * What the matching slice does when a statement changes state (business 12.1.6, 12.1.7): before the lines are matched the
 * obligations they may pay are made sure to exist, booking writes the effects of every decided line, deleting reverses them. The statements slice calls this port and knows nothing of invoices.
 */
export interface StatementHooks {
  beforeMatching(ctx: { tx: Tx; firmId: string; spId: string; actorId: string | null }, statementId: string): Promise<void>;
  /** Repeating it changes nothing. `recheckDuplicates`: statements booked before outflows made expenses. */
  onBooked(ctx: { tx: Tx; firmId: string; spId: string; actorId: string | null }, statementId: string, opts?: { recheckDuplicates?: boolean }): Promise<{ applied: number; questions: number }>;
  onDeleting(ctx: { tx: Tx; firmId: string; spId: string; actorId: string | null }, statementId: string): Promise<void>;
}
