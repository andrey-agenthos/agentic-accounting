import { z } from 'zod';
import { CurrencySchema, IdSchema, SpParamsSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

/** Uploading existing invoices and bills, OCR and the credit ledger (business 09; tech spec 05 §5.4, §5.8). */

/** Business config `ocr.*` (seed values): decided Q-OC-01, 1 credit = 1 page. */
export const OCR_MAX_FILE_MB = 10;
export const OCR_MAX_FILES = 20;
export const OCR_MAX_PAGES = 5;
export const OCR_CREDITS_PER_SP_MONTH = 20;
export const OCR_LOW_BALANCE = 10;
/** Top-up packs bought by the OWNER (`billing.ocr_pack.<n>`). Prices belong to billing and are not modelled here. */
export const OCR_PACKS = [{ id: 'S', credits: 50 }, { id: 'M', credits: 150 }, { id: 'L', credits: 500 }] as const;

export const DOCUMENT_KINDS = ['ISSUED_INVOICE', 'SUPPLIER_BILL'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const DOCUMENT_STATUSES = ['PENDING_UPLOAD', 'UPLOADED', 'SCANNING', 'EXTRACTED', 'MANUAL', 'CONFIRMED', 'FAILED', 'DUPLICATE', 'DISCARDED'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const DOCUMENT_FAILURES = ['FILE_TOO_LARGE', 'UNSUPPORTED_FORMAT', 'FILE_CORRUPTED', 'PAGE_LIMIT_EXCEEDED', 'NO_CONTENT', 'WRONG_DOCUMENT_TYPE', 'INTERNAL'] as const;
export type DocumentFailure = (typeof DOCUMENT_FAILURES)[number];
export const CREDIT_REASONS = ['PLAN_GRANT', 'PURCHASE', 'SCAN', 'REFUND', 'ADJUSTMENT'] as const;
export type CreditReason = (typeof CREDIT_REASONS)[number];
/** Accepted types (business 9.1), sniffed by magic bytes and never by extension. */
export const DOCUMENT_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const;
export type DocumentMime = (typeof DOCUMENT_MIMES)[number];

const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const PriceSchema = z.string().regex(/^\d{1,12}\.\d{2}$/);

/* ---------------- upload ---------------- */

export const DocumentUploadUrlsSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  files: z.array(z.object({
    file_name: z.string().trim().min(1).max(255),
    size_bytes: z.number().int().min(1).max(OCR_MAX_FILE_MB * 1024 * 1024),
  })).min(1).max(OCR_MAX_FILES),
});
export const DocumentUploadUrlsOutputSchema = z.object({
  uploads: z.array(z.object({ document_id: IdSchema, file_name: z.string(), url: z.string(), expires_at: z.string() })),
});
export const DocumentIdsSchema = z.object({ document_ids: z.array(IdSchema).min(1).max(OCR_MAX_FILES) });

/* ---------------- rows and detail ---------------- */

export const DocumentRowSchema = z.object({
  id: IdSchema,
  kind: z.enum(DOCUMENT_KINDS),
  file_name: z.string(),
  status: z.enum(DOCUMENT_STATUSES),
  failure_reason: z.enum(DOCUMENT_FAILURES).nullable(),
  mime: z.string().nullable(),
  page_count: z.number().int().nullable(),
  /** Credits this scan cost; "Skenirano: 2 kredita" in the history (business 9.5). */
  credits_charged: z.number().int(),
  source: z.enum(['SCANNED', 'MANUAL']).nullable(),
  /** Set on a DUPLICATE: "Ovaj dokument je već učitan" links here (business 9.4). */
  duplicate_of: IdSchema.nullable(),
  uploaded_by: z.string().nullable(),
  created_at: z.string(),
  scanned_at: z.string().nullable(),
  version: z.number().int(),
});
export type DocumentRow = z.infer<typeof DocumentRowSchema>;

export const DOCUMENT_LIST_FIELDS = {
  created_at: { type: 'date', sortable: true, filterable: true },
  file_name: { type: 'text', sortable: true, filterable: true },
  kind: { type: 'enum', sortable: true, filterable: true },
  status: { type: 'enum', sortable: true, filterable: true },
  credits_charged: { type: 'number', sortable: true, filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

/** Extracted fields (business 9.4) with a confidence per field; `< 0.8` is the amber outline. */
export const ExtractedFieldsSchema = z.object({
  number: z.string().nullable(),
  issued_at: DateSchema.nullable(),
  due_at: DateSchema.nullable(),
  counterparty_name: z.string().nullable(),
  counterparty_tax_id: z.string().nullable(),
  counterparty_address: z.string().nullable(),
  counterparty_country: z.string().nullable(),
  counterparty_account: z.string().nullable(),
  currency: CurrencySchema.nullable(),
  total: PriceSchema.nullable(),
  /** Informational PDV amount of a bill. */
  vat_amount: PriceSchema.nullable(),
  payment_reference: z.string().nullable(),
  suggested_category: z.string().nullable(),
  notes: z.string().nullable(),
});
export type ExtractedFields = z.infer<typeof ExtractedFieldsSchema>;
export const ExtractedLineSchema = z.object({ description: z.string(), quantity: z.string(), unit_price: PriceSchema, amount: PriceSchema });
export type ExtractedLine = z.infer<typeof ExtractedLineSchema>;
export const DOCUMENT_WARNING_CODES = ['LINES_TOTAL_MISMATCH', 'LOW_CONFIDENCE'] as const;
export const ExtractionSchema = z.object({
  fields: ExtractedFieldsSchema,
  confidence: z.record(z.string(), z.number().min(0).max(1)),
  lines: z.array(ExtractedLineSchema),
  warnings: z.array(z.object({ code: z.enum(DOCUMENT_WARNING_CODES), detail: z.string().nullable() })),
});
export type Extraction = z.infer<typeof ExtractionSchema>;

export const DocumentHistoryItemSchema = z.object({
  at: z.string(), action: z.enum(['UPLOADED', 'SCANNED', 'REFUNDED', 'MANUAL', 'CONFIRMED', 'FAILED']),
  credits: z.number().int(), member: z.string().nullable(),
});

export const DocumentDetailSchema = DocumentRowSchema.extend({
  /** A short-lived signed URL (≤ 1 h) for the side-by-side viewer; minted after the authorization check. */
  file_url: z.string(),
  extraction: ExtractionSchema.nullable(),
  /** A customer of this SP found by tax id or name (business 9.3.5); null for a bill or no match. */
  suggested_customer_id: IdSchema.nullable(),
  /** `supplier_invoice` for a bill of a `STANDARD` SP (business 26.7), `supplier_document` for a small SP's bill. */
  result: z.object({ entity: z.enum(['invoice', 'supplier_document', 'supplier_invoice']), id: IdSchema.nullable() }).nullable(),
  history: z.array(DocumentHistoryItemSchema),
});
export type DocumentDetail = z.infer<typeof DocumentDetailSchema>;

/* ---------------- confirmation dialog (business 9.3) ---------------- */

export const QuoteOutputSchema = z.object({
  items: z.array(z.object({ document_id: IdSchema, file_name: z.string(), pages: z.number().int(), cost: z.number().int() })),
  total_cost: z.number().int(),
  balance: z.number().int(),
  remaining: z.number().int(),
  sufficient: z.boolean(),
  /** How many of the files, in order, the balance covers ("skeniraj prvih N"). */
  affordable_count: z.number().int(),
});
export type Quote = z.infer<typeof QuoteOutputSchema>;

export const ScanInputSchema = DocumentIdsSchema.extend({
  /** Scan only the first files that fit when the balance is short (business 9.3.2). */
  partial: z.boolean().default(false),
});
export const ScanOutputSchema = z.object({ items: z.array(DocumentRowSchema), charged: z.number().int(), balance: z.number().int() });

/* ---------------- review and confirm ---------------- */

export const DocumentConfirmSchema = z.object({
  expected_version: z.number().int().min(1),
  number: z.string().trim().min(1).max(60),
  issued_at: DateSchema,
  due_at: DateSchema,
  currency: CurrencySchema,
  total: PriceSchema,
  counterparty_name: z.string().trim().min(1).max(200),
  counterparty_tax_id: z.string().trim().max(40).optional(),
  counterparty_account: z.string().trim().max(60).optional(),
  payment_reference: z.string().trim().max(80).optional(),
  category: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(2000).optional(),
  /** Required for an issued invoice: the matched or newly created customer (business 9.3.5). */
  customer_id: IdSchema.optional(),
  /** A bill of a `STANDARD` SP: the PDV in `total`, the input PDV of the supplier invoice (business 26.5.3). */
  vat_amount: PriceSchema.optional(),
});
export type DocumentConfirm = z.input<typeof DocumentConfirmSchema>;

/* ---------------- credits (business 9.2, 9.5) ---------------- */

export const CreditLedgerRowSchema = z.object({
  id: IdSchema,
  at: z.string(),
  delta: z.number().int(),
  reason: z.enum(CREDIT_REASONS),
  bucket: z.enum(['GRANT', 'PACK']),
  document_id: IdSchema.nullable(),
  member: z.string().nullable(),
  sp_name: z.string().nullable(),
  note: z.string().nullable(),
});
export type CreditLedgerRow = z.infer<typeof CreditLedgerRowSchema>;
export const CREDIT_LEDGER_FIELDS = {
  at: { type: 'date', sortable: true, filterable: true },
  reason: { type: 'enum', sortable: true, filterable: true },
  delta: { type: 'number', sortable: true, filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

export const CreditsSummarySchema = z.object({
  balance: z.number().int(),
  /** This month's grant and what is left of it. */
  period: z.string(),
  grant: z.number().int(),
  grant_left: z.number().int(),
  pack_left: z.number().int(),
  used_this_month: z.number().int(),
  used_by_member: z.array(z.object({ member: z.string(), credits: z.number().int() })),
  used_by_sp: z.array(z.object({ sp: z.string(), credits: z.number().int() })),
  low_threshold: z.number().int(),
  packs: z.array(z.object({ id: z.string(), credits: z.number().int() })),
});
export type CreditsSummary = z.infer<typeof CreditsSummarySchema>;

/* ---------------- operations ---------------- */

const DocParams = SpParamsSchema.extend({ id: IdSchema });
const RowsOutput = z.object({ items: z.array(DocumentRowSchema) });

export const documentsUploadUrls = defineOperation({
  name: 'documents.upload_urls', method: 'POST', path: '/sp/:spId/documents/upload-urls', scope: 'sp', permission: 'documents:write',
  params: SpParamsSchema, body: DocumentUploadUrlsSchema, output: DocumentUploadUrlsOutputSchema, read: false,
  errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'],
});
/** The browser says the files are in: sniff, size, page count and the duplicate check, all before any credit is spent. */
export const documentsRegister = defineOperation({
  name: 'documents.register', method: 'POST', path: '/sp/:spId/documents', scope: 'sp', permission: 'documents:write',
  params: SpParamsSchema, body: DocumentIdsSchema, output: RowsOutput, read: false,
  errors: ['VALIDATION_FAILED', 'UPLOAD_INVALID', 'NOT_FOUND', 'FORBIDDEN'], events: ['document.registered'],
});
export const documentsQuote = defineOperation({
  name: 'documents.quote', method: 'POST', path: '/sp/:spId/documents/quote', scope: 'sp', permission: 'documents:write',
  params: SpParamsSchema, body: DocumentIdsSchema, output: QuoteOutputSchema, read: true,
  errors: ['NOT_FOUND', 'INVALID_STATE', 'FORBIDDEN'],
});
/** Reserves the credits and queues the provider job: the only operation that spends credits (AC-9.1). */
export const documentsScan = defineOperation({
  name: 'documents.scan', method: 'POST', path: '/sp/:spId/documents/scan', scope: 'sp', permission: 'documents:write',
  params: SpParamsSchema, body: ScanInputSchema, output: ScanOutputSchema, read: false,
  errors: ['INSUFFICIENT_CREDITS', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['document.scan_started'],
});
/** "Unesi ručno bez skeniranja": keeps the file attached and opens the empty form, never blocked by credits (AC-9.3). */
export const documentsManual = defineOperation({
  name: 'documents.manual', method: 'POST', path: '/sp/:spId/documents/manual', scope: 'sp', permission: 'documents:write',
  params: SpParamsSchema, body: DocumentIdsSchema, output: RowsOutput, read: false,
  errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['document.manual'],
});
export const documentsList = defineOperation({
  name: 'documents.list', method: 'POST', path: '/sp/:spId/documents/query', scope: 'sp', permission: 'documents:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(DocumentRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const documentsGet = defineOperation({
  name: 'documents.get', method: 'GET', path: '/sp/:spId/documents/:id', scope: 'sp', permission: 'documents:read',
  params: DocParams, output: DocumentDetailSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const documentsConfirm = defineOperation({
  name: 'documents.confirm', method: 'POST', path: '/sp/:spId/documents/:id/confirm', scope: 'sp', permission: 'documents:write',
  params: DocParams, body: DocumentConfirmSchema, output: DocumentDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'DOCUMENT_DUPLICATE', 'INVOICE_NUMBER_TAKEN', 'NOT_FOUND', 'FORBIDDEN'], events: ['document.confirmed'],
});
export const documentsDiscard = defineOperation({
  name: 'documents.discard', method: 'DELETE', path: '/sp/:spId/documents/:id', scope: 'sp', permission: 'documents:write',
  params: DocParams, output: z.object({ ok: z.literal(true) }), read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['document.discarded'],
});

export const creditsGet = defineOperation({
  name: 'credits.get', method: 'GET', path: '/firm/credits', scope: 'firm', permission: 'credits:read',
  output: CreditsSummarySchema, read: true, errors: ['FORBIDDEN'], mcp: { expose: true },
});
export const creditsLedger = defineOperation({
  name: 'credits.ledger', method: 'POST', path: '/firm/credits/ledger/query', scope: 'firm', permission: 'credits:read',
  body: ListInputSchema, output: listOutputSchema(CreditLedgerRowSchema), read: true, errors: ['FORBIDDEN'], mcp: { expose: true },
});
/** OWNER only. Payment is the billing provider's job (tech spec 05 §5.9); the adapter on this branch bills nothing. */
export const creditsBuyPack = defineOperation({
  name: 'credits.buy_pack', method: 'POST', path: '/firm/credits/packs', scope: 'firm', permission: 'credits:manage',
  body: z.object({ pack: z.enum(OCR_PACKS.map((p) => p.id) as [string, ...string[]]) }), output: CreditsSummarySchema, read: false,
  errors: ['VALIDATION_FAILED', 'FORBIDDEN'], events: ['credits.purchased'],
});
