import { z } from 'zod';
import { CurrencySchema, IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

/** Bank statements, transactions and the review queue (business 11, 12; tech spec 05 §5.4, §5.5). */

export const STMT_MAX_FILES = 10;
export const STMT_MAX_FILE_MB = 25;

export const UPLOAD_STATUSES = ['PENDING_UPLOAD', 'QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'DUPLICATE'] as const;
export type UploadStatus = (typeof UPLOAD_STATUSES)[number];
/** Provider failure reasons (business 11.2). */
export const FAILURE_REASONS = [
  'PAGE_LIMIT_EXCEEDED', 'FILE_TOO_LARGE', 'PASSWORD_PROTECTED', 'FILE_CORRUPTED', 'UNSUPPORTED_FORMAT', 'NO_CONTENT', 'INSUFFICIENT_CREDITS', 'INTERNAL',
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export const STATEMENT_STATUSES = ['PARSED', 'BOOKED', 'SUPERSEDED', 'DELETED'] as const;
export const RESOLUTIONS = ['PENDING', 'AUTO', 'CONFIRMED', 'MANUAL', 'REVIEW', 'REVIEW_NO_SUGGESTION', 'SKIPPED_OVERLAP', 'IGNORED'] as const;
export type Resolution = (typeof RESOLUTIONS)[number];
/** Lines waiting for a human (business 12.5). */
export const REVIEW_RESOLUTIONS = ['REVIEW', 'REVIEW_NO_SUGGESTION'] as const;
export const LINE_CLASS_VALUES = [
  'CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE', 'OWN_TRANSFER_IN', 'EXPENSE', 'BANK_FEE', 'OWN_TRANSFER_OUT', 'REFUND_OUT', 'IGNORE',
  'CONTRIBUTION_PAYMENT', 'INCOME_TAX_PAYMENT',
] as const;
/** Payments of an obligation (business 12.3.2): only the deterministic engine and an accepted suggestion set them. */
export const OBLIGATION_LINE_CLASSES = ['CONTRIBUTION_PAYMENT', 'INCOME_TAX_PAYMENT'] as const;
export const ClassSchema = z.enum(LINE_CLASS_VALUES);
export const BANDS = ['CERTAIN', 'HIGH', 'MEDIUM', 'LOW', 'NONE'] as const;
export const WARNING_CODES = [
  'PASS_DISAGREEMENT', 'LOW_CONFIDENCE', 'CITATION_CONFLICT', 'MISREAD_FIXED', 'INVALID_IBAN', 'POSSIBLE_DUPLICATE_ROW', 'BALANCE_MISMATCH',
  'RUNNING_BALANCE_BREAK', 'TOTALS_MISMATCH', 'ROW_COUNT_MISMATCH', 'AMBIGUOUS_DATE_FORMAT', 'TRUNCATED_TABLE', 'DUPLICATE_ROW_MERGED',
  'FIELD_COERCED', 'WRONG_DOCUMENT_TYPE',
] as const;

const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/* ---------------- uploads ---------------- */

export const UploadFileSchema = z.object({
  file_name: z.string().trim().min(1).max(255),
  size_bytes: z.number().int().min(1).max(STMT_MAX_FILE_MB * 1024 * 1024),
});
export const UploadUrlsInputSchema = z.object({ files: z.array(UploadFileSchema).min(1).max(STMT_MAX_FILES) });
export const UploadUrlsOutputSchema = z.object({
  uploads: z.array(z.object({ upload_id: IdSchema, file_name: z.string(), url: z.string(), expires_at: z.string() })),
});

export const UploadRowSchema = z.object({
  id: IdSchema,
  file_name: z.string(),
  status: z.enum(UPLOAD_STATUSES),
  failure_reason: z.enum(FAILURE_REASONS).nullable(),
  /** Jobs ahead in the platform-wide queue ("U redu za obradu (N ispred)", business 11.2); null unless queued. */
  queue_position: z.number().int().nullable(),
  statement_count: z.number().int(),
  created_at: z.string(),
});
export type UploadRow = z.infer<typeof UploadRowSchema>;
export const UploadsOutputSchema = z.object({ items: z.array(UploadRowSchema) });

export const StatementsCreateSchema = z.object({ upload_ids: z.array(IdSchema).min(1).max(STMT_MAX_FILES) });

/* ---------------- statements ---------------- */

export const WarningSchema = z.object({
  index: z.number().int(),
  code: z.enum(WARNING_CODES),
  row: z.number().int().nullable(),
  detail: z.string().nullable(),
  resolved: z.boolean(),
});
export type StatementWarning = z.infer<typeof WarningSchema>;

export const StatementRowSchema = z.object({
  id: IdSchema,
  file_name: z.string(),
  bank_name: z.string().nullable(),
  account_number: z.string(),
  iban: z.string().nullable(),
  statement_number: z.string().nullable(),
  period_from: DateSchema,
  period_to: DateSchema,
  currency: CurrencySchema,
  opening_balance: MoneyStringSchema,
  closing_balance: MoneyStringSchema,
  total_in: MoneyStringSchema,
  total_out: MoneyStringSchema,
  line_count: z.number().int(),
  status: z.enum(STATEMENT_STATUSES),
  /** `opening + in - out - closing`; "0.00" when the balance check holds (tolerance 0.01, business 11.4). */
  balance_diff: MoneyStringSchema,
  open_warnings: z.number().int(),
  review_count: z.number().int(),
  booked_at: z.string().nullable(),
  version: z.number().int(),
});
export type StatementRow = z.infer<typeof StatementRowSchema>;

export const StatementDetailSchema = StatementRowSchema.extend({
  warnings: z.array(WarningSchema),
  /** Counts by resolution for the booking summary ("38 automatski · 4 za potvrdu", business 12.1.8). */
  summary: z.record(z.enum(RESOLUTIONS), z.number().int()),
  bookable: z.boolean(),
  /** Why a PARSED statement did not book itself (business 12.1.8); null when nothing blocks it or it is booked. */
  blocked_by: z.enum(['BALANCE_MISMATCH', 'OPEN_WARNINGS', 'DUPLICATE_STATEMENT', 'DUPLICATE_CHECK']).nullable(),
  /** For `DUPLICATE_STATEMENT`: the SP's statements that carry the same transactions (business 11.5). */
  duplicates: z.array(z.object({
    statement_id: IdSchema, file_name: z.string(), statement_number: z.string().nullable(), period_from: DateSchema, period_to: DateSchema,
    status: z.enum(STATEMENT_STATUSES), kind: z.enum(['SAME_FILE', 'SAME_STATEMENT', 'CONTAINED', 'OVERLAP']),
  })),
});
export type StatementDetail = z.infer<typeof StatementDetailSchema>;

export const STATEMENT_LIST_FIELDS = {
  period_to: { type: 'date', sortable: true, filterable: true },
  period_from: { type: 'date', sortable: true, filterable: true },
  statement_number: { type: 'text', sortable: true, filterable: true },
  account_number: { type: 'text', filterable: true },
  status: { type: 'enum', sortable: true, filterable: true },
  line_count: { type: 'number', sortable: true, filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

const StatementParamsSchema = SpParamsSchema.extend({ id: IdSchema });
const VersionSchema = z.object({ expected_version: z.number().int().min(1) });
const OkSchema = z.object({ ok: z.literal(true) });

/* ---------------- transactions and review ---------------- */

export const EvidenceSchema = z.object({ code: z.string(), params: z.record(z.string(), z.string()).optional() });
export const REVIEW_TYPES = [
  'IN_MATCH', 'IN_UNKNOWN', 'IN_DIFF', 'OUT_CATEGORY', 'OUT_DUPLICATE', 'OUT_OBLIGATION', 'OUT_OBLIGATION_DIFF', 'OUT_DOCUMENT', 'STMT_GAP', 'RATE_MISSING',
] as const;
export type ReviewType = (typeof REVIEW_TYPES)[number];
export const AllocationSchema = z.object({ invoice_id: IdSchema, amount: MoneyStringSchema, write_off: z.boolean().optional() });
export type Allocation = z.infer<typeof AllocationSchema>;
/** Where an obligation payment goes (business 12.3.2). `claim`: the line takes over a manual payment instead of adding one. */
export const ObligationAllocationSchema = z.object({
  obligation_id: IdSchema,
  kind: z.enum(['CONTRIBUTIONS', 'INCOME_TAX']),
  /** `YYYY-MM`. */
  period: z.string().regex(/^\d{4}-\d{2}$/),
  amount: MoneyStringSchema,
  claim: z.boolean().default(false),
});
export type ObligationAllocation = z.infer<typeof ObligationAllocationSchema>;

export const SuggestionSchema = z.object({
  class: ClassSchema,
  customer_id: IdSchema.nullable(),
  customer_name: z.string().nullable(),
  invoice_id: IdSchema.nullable(),
  invoice_number: z.string().nullable(),
  score: z.number().int(),
  band: z.enum(BANDS),
  evidence: z.array(EvidenceSchema),
  /** For an invoice payment: where the money goes (a split has several). Amounts are in the line currency. */
  allocations: z.array(AllocationSchema).default([]),
  /** Close the invoice although the amount is lower (bank or FX difference, business 12.2.5). */
  write_off: z.boolean().default(false),
  source: z.enum(['RULE', 'DETERMINISTIC', 'AI']).default('DETERMINISTIC'),
  /** For an obligation payment: the month(s) it pays and how much each receives. */
  obligations: z.array(ObligationAllocationSchema).default([]),
  /** For `OUT_DUPLICATE`: the manual expense this outflow seems to be (business 12.3.4). Accepting links the two. */
  expense_id: IdSchema.nullable().default(null),
  /** For an `EXPENSE` a rule suggests: the category the rule remembers (uuid or system code, business 12.4.1). */
  category_id: z.string().nullable().default(null),
});
export type Suggestion = z.infer<typeof SuggestionSchema>;

export const TransactionRowSchema = z.object({
  id: IdSchema,
  statement_id: IdSchema,
  /** Statement label for the grid: number, else the period end. */
  statement: z.string(),
  posted_at: DateSchema,
  direction: z.enum(['IN', 'OUT']),
  amount: MoneyStringSchema,
  currency: CurrencySchema,
  counterparty: z.string(),
  counterparty_account: z.string().nullable(),
  description: z.string(),
  reference: z.string(),
  resolution: z.enum(RESOLUTIONS),
  class: ClassSchema.nullable(),
  band: z.enum(BANDS).nullable(),
  /** Score 0..100 as a percentage. */
  confidence: z.number().int(),
  /** Display label of what the line is linked to (customer name, invoice number); empty when nothing. */
  matched: z.string(),
  matched_customer_id: IdSchema.nullable(),
  matched_invoice_id: IdSchema.nullable(),
  /**
   * The expense category of a decided outflow, from the same list as the Expenses screen (uuid or system code): that of
   * the expense it made, before booking the one that was decided. Null: uncategorised, not decided yet, or not an expense.
   */
  category_id: z.string().nullable(),
  decided_at: z.string().nullable(),
  /** What the question is while the line waits for a human (business 12.5.2). */
  review_type: z.enum(REVIEW_TYPES).nullable(),
  /** Forwarded to the SP user with "Pitaj preduzetnika" (business 12.5.1). */
  ask_sp: z.boolean(),
  version: z.number().int(),
});
export type TransactionRow = z.infer<typeof TransactionRowSchema>;

/** Evidence and ranked suggestions are accountant data (business 12.5.1): empty for an SP user. */
export const TransactionDetailSchema = TransactionRowSchema.extend({
  evidence: z.array(EvidenceSchema),
  suggestions: z.array(SuggestionSchema),
  bank_reference: z.string().nullable(),
  fee: MoneyStringSchema.nullable(),
  balance_after: MoneyStringSchema.nullable(),
});
export type TransactionDetail = z.infer<typeof TransactionDetailSchema>;

export const TRANSACTION_LIST_FIELDS = {
  posted_at: { type: 'date', sortable: true, filterable: true },
  counterparty: { type: 'text', sortable: true, filterable: true },
  description: { type: 'text', sortable: true, filterable: true },
  reference: { type: 'text', filterable: true },
  amount: { type: 'money', sortable: true, filterable: true },
  direction: { type: 'enum', sortable: true, filterable: true },
  resolution: { type: 'enum', sortable: true, filterable: true },
  confidence: { type: 'number', sortable: true, filterable: true },
  statement_id: { type: 'enum', filterable: true },
  review_type: { type: 'enum', sortable: true, filterable: true },
  ask_sp: { type: 'boolean', filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

/**
 * Where a line stands for the firm's work queue (business 12.5.5): open lines block the monthly send.
 * NEEDS_REVIEW: waits for the accountant; WAITING_SP: forwarded to the entrepreneur ("Pitaj preduzetnika");
 * MATCHED: decided (auto, confirmed, manual); PENDING: not yet run through matching; IGNORED: ignored or an overlap.
 */
export const LINE_QUEUES = ['NEEDS_REVIEW', 'WAITING_SP', 'PENDING', 'MATCHED', 'IGNORED'] as const;
export type LineQueue = (typeof LINE_QUEUES)[number];

/** A line of the firm-wide bank transactions screen: the SP's line plus whose it is. */
export const FirmTransactionRowSchema = TransactionRowSchema.extend({
  sp_id: IdSchema,
  sp_name: z.string(),
  queue: z.enum(LINE_QUEUES),
});
export type FirmTransactionRow = z.infer<typeof FirmTransactionRowSchema>;

export const FIRM_TRANSACTION_LIST_FIELDS = {
  ...TRANSACTION_LIST_FIELDS,
  sp_id: { type: 'enum', filterable: true },
  sp_name: { type: 'text', sortable: true, filterable: true },
  queue: { type: 'enum', sortable: true, filterable: true },
  /** Filter only: the line is open (needs review or waits for the entrepreneur), so the SP's month cannot be sent. */
  blocks_send: { type: 'boolean', filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

/** What blocks the monthly send, across the SPs the member works (business 6.2, 12.5): the strip above the list. */
export const FirmTransactionsSummarySchema = z.object({
  needs_review: z.number().int(),
  waiting_sp: z.number().int(),
  /** SPs with at least one open line: their month cannot be sent unless the firm allows an open month. */
  blocked_sps: z.number().int(),
  by_type: z.array(z.object({ review_type: z.enum(REVIEW_TYPES).nullable(), count: z.number().int(), /** Of `count`, the lines not forwarded to the entrepreneur (the member's own work). */ own: z.number().int() })),
});
export type FirmTransactionsSummary = z.infer<typeof FirmTransactionsSummarySchema>;

const TransactionParamsSchema = SpParamsSchema.extend({ id: IdSchema });

/** One human answer to a review item (business 12.5.2). `remember` teaches an SP-scope rule (12.4.3). */
export const DecisionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ACCEPT'), expected_version: z.number().int().min(1), remember: z.boolean().default(true),
    /** Which of the (up to three) suggestions is accepted; the keyboard picks 1 to 3. */
    suggestion_index: z.number().int().min(0).max(2).default(0),
  }),
  z.object({
    action: z.literal('CHOOSE'), expected_version: z.number().int().min(1), remember: z.boolean().default(true),
    class: ClassSchema, customer_id: IdSchema.optional(), invoice_id: IdSchema.optional(),
    /** A split, or a partial amount: the invoices and the share of the line each receives (must add up to at most the line). */
    allocations: z.array(AllocationSchema).min(1).max(6).optional(),
    write_off: z.boolean().default(false),
  }),
  z.object({ action: z.literal('IGNORE'), expected_version: z.number().int().min(1), remember: z.boolean().default(true) }),
  /**
   * The category picker of an outflow (business 12.5.2 `OUT_CATEGORY`). On an open or ignored line it decides "expense in
   * this category" in one step; on a line that is an expense already it changes the category. Null (uncategorised) only there.
   */
  z.object({ action: z.literal('CATEGORIZE'), expected_version: z.number().int().min(1), category_id: z.string().max(64).nullable(), remember: z.boolean().default(true) }),
  z.object({ action: z.literal('UNDO'), expected_version: z.number().int().min(1) }),
]);
export type Decision = z.input<typeof DecisionSchema>;

/* ---------------- operations ---------------- */

export const statementsUploadUrls = defineOperation({
  name: 'statements.upload_urls', method: 'POST', path: '/sp/:spId/statements/upload-urls', scope: 'sp', permission: 'statements:write',
  params: SpParamsSchema, body: UploadUrlsInputSchema, output: UploadUrlsOutputSchema, read: false,
  errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'],
});
export const statementsCreate = defineOperation({
  name: 'statements.create', method: 'POST', path: '/sp/:spId/statements', scope: 'sp', permission: 'statements:write',
  params: SpParamsSchema, body: StatementsCreateSchema, output: UploadsOutputSchema, read: false,
  errors: ['VALIDATION_FAILED', 'UPLOAD_INVALID', 'NOT_FOUND', 'FORBIDDEN'], events: ['statement.upload_queued'],
});
export const statementUploadsList = defineOperation({
  name: 'statements.uploads', method: 'GET', path: '/sp/:spId/statement-uploads', scope: 'sp', permission: 'statements:read',
  params: SpParamsSchema, output: UploadsOutputSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const statementsList = defineOperation({
  name: 'statements.list', method: 'POST', path: '/sp/:spId/statements/query', scope: 'sp', permission: 'statements:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(StatementRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const statementsGet = defineOperation({
  name: 'statements.get', method: 'GET', path: '/sp/:spId/statements/:id', scope: 'sp', permission: 'statements:read',
  params: StatementParamsSchema, output: StatementDetailSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
/** "Potvrdi i proknjiži": blocked while the balance does not add up or a warning is open (business 11.4). */
export const statementsBook = defineOperation({
  name: 'statements.book', method: 'POST', path: '/sp/:spId/statements/:id/book', scope: 'sp', permission: 'statements:manage',
  params: StatementParamsSchema, body: VersionSchema, output: StatementDetailSchema, read: false,
  errors: ['STATEMENT_NOT_BOOKABLE', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['statement.booked'],
});
export const statementsResolveWarning = defineOperation({
  name: 'statements.resolve_warning', method: 'POST', path: '/sp/:spId/statements/:id/warnings/:index/resolve', scope: 'sp', permission: 'statements:manage',
  params: StatementParamsSchema.extend({ index: z.coerce.number().int().min(0) }), output: StatementDetailSchema, read: false,
  errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['statement.warning_resolved'],
});
/** "Računaj oba": the statement is not a duplicate of the ones that hold it back (business 11.5). */
export const statementsCountBoth = defineOperation({
  name: 'statements.count_both', method: 'POST', path: '/sp/:spId/statements/:id/count-both', scope: 'sp', permission: 'statements:manage',
  params: StatementParamsSchema, output: StatementDetailSchema, read: false,
  errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['statement.counted_with_duplicate'],
});
export const statementsDelete = defineOperation({
  name: 'statements.delete', method: 'DELETE', path: '/sp/:spId/statements/:id', scope: 'sp', permission: 'statements:manage',
  params: StatementParamsSchema, output: OkSchema, read: false, errors: ['NOT_FOUND', 'FORBIDDEN'], events: ['statement.deleted'],
});
export const transactionsList = defineOperation({
  name: 'transactions.list', method: 'POST', path: '/sp/:spId/transactions/query', scope: 'sp', permission: 'statements:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(TransactionRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const transactionsGet = defineOperation({
  name: 'transactions.get', method: 'GET', path: '/sp/:spId/transactions/:id', scope: 'sp', permission: 'statements:read',
  params: TransactionParamsSchema, output: TransactionDetailSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
/** Every line of every SP the member works (an ACCOUNTANT: assigned SPs only), with the work-queue state (business 12.5.5). */
export const firmTransactionsList = defineOperation({
  name: 'firm_transactions.list', method: 'POST', path: '/firm/transactions/query', scope: 'firm', permission: 'review:read',
  body: ListInputSchema, output: listOutputSchema(FirmTransactionRowSchema), read: true, errors: ['VALIDATION_FAILED', 'FORBIDDEN'], mcp: { expose: true },
});
export const firmTransactionsSummary = defineOperation({
  name: 'firm_transactions.summary', method: 'GET', path: '/firm/transactions/summary', scope: 'firm', permission: 'review:read',
  output: FirmTransactionsSummarySchema, read: true, errors: ['FORBIDDEN'], mcp: { expose: true },
});
/** The review queue: accountants only (business 12.5.1, Q-T-01). The SP user's own questions are `review.mine`. */
export const reviewList = defineOperation({
  name: 'review.list', method: 'POST', path: '/sp/:spId/review/query', scope: 'sp', permission: 'review:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(TransactionRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const reviewDecide = defineOperation({
  name: 'review.decide', method: 'POST', path: '/sp/:spId/transactions/:id/decide', scope: 'sp', permission: 'review:answer',
  params: TransactionParamsSchema, body: DecisionSchema, output: TransactionDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['transaction.decided'],
});
/** "Ponovo upari": re-runs the engine over the SP's pending and review lines (idempotent, business 12.1.7). */
export const matchingRun = defineOperation({
  name: 'matching.run', method: 'POST', path: '/sp/:spId/matching/run', scope: 'sp', permission: 'review:decide',
  params: SpParamsSchema, output: z.object({ processed: z.number().int(), auto: z.number().int(), review: z.number().int() }), read: false,
  errors: ['NOT_FOUND', 'FORBIDDEN'], events: ['matching.run'],
});
