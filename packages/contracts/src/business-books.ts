import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

/** The three books a bigger SP keeps besides the income book (business 26.6-26.8). */
const msg = (k: MessageKey) => ({ message: k });
const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg('common.required'));
const YearSchema = z.number().int().min(2000).max(2100);
const AmountInputSchema = z.string().trim().regex(/^\d{1,10}([.,]\d{1,2})?$/, msg('settings.err_money'));

/* ---------------- Knjiga rashoda (26.6) ---------------- */

export const KR_COLUMNS = ['GOODS', 'MATERIAL', 'PERSONAL', 'PRODUCTION_SERVICES', 'OTHER', 'FINANCIAL', 'DEPRECIATION', 'INVENTORY_SHORTAGE'] as const;
export type KrColumn = (typeof KR_COLUMNS)[number];
/** Row field of each book column (form columns 5-12). */
export const KR_COLUMN_FIELDS = {
  GOODS: 'goods', MATERIAL: 'material', PERSONAL: 'personal', PRODUCTION_SERVICES: 'production_services',
  OTHER: 'other', FINANCIAL: 'financial', DEPRECIATION: 'depreciation', INVENTORY_SHORTAGE: 'shortage',
} as const satisfies Record<KrColumn, string>;
type KrAmountField = (typeof KR_COLUMN_FIELDS)[KrColumn];

/**
 * The book column an expense lands in (business 26.6): its own, else its category's, else the
 * `books.kr.system_defaults` entry of its system category or class, else "Ostali rashodi" (9).
 * The SQL of the expense book applies the same order.
 */
export function effectiveBookColumn(
  e: { own: string | null; category: string | null; systemCategory: string | null; klass: string },
  defaults: Record<string, string>,
): KrColumn {
  const ok = (v: string | null | undefined): v is KrColumn => !!v && (KR_COLUMNS as readonly string[]).includes(v);
  if (ok(e.own)) return e.own;
  if (ok(e.category)) return e.category;
  const sys = e.systemCategory ? defaults[e.systemCategory] : undefined;
  if (ok(sys)) return sys;
  const byClass = defaults[e.klass];
  return ok(byClass) ? byClass : 'OTHER';
}

const krAmounts = Object.fromEntries(Object.values(KR_COLUMN_FIELDS).map((k) => [k, MoneyStringSchema])) as Record<KrAmountField, typeof MoneyStringSchema>;
export const KrRowSchema = z.object({
  id: z.string(),
  kind: z.enum(['EXPENSE', 'DEPRECIATION']),
  year: z.number().int(),
  book_number: z.number().int(),
  date: z.string(),
  description: z.string(),
  column: z.enum(KR_COLUMNS),
  ...krAmounts,
  /** Column 13: deductible input PDV. */
  vat: MoneyStringSchema,
  /** Column 14: the recognised part of 5-12; 15: the rest. */
  recognized: MoneyStringSchema,
  unrecognized: MoneyStringSchema,
  expense_id: IdSchema.nullable(),
  asset_id: IdSchema.nullable(),
  /** A deleted manual expense: kept with its number, amounts 0, printed struck through (business 26.6). */
  storno: z.boolean(),
});
export type KrRow = z.infer<typeof KrRowSchema>;
const KR_TOTAL_KEYS = [...Object.values(KR_COLUMN_FIELDS), 'vat', 'recognized', 'unrecognized'] as const;
export type KrTotalKey = (typeof KR_TOTAL_KEYS)[number];
export const KrTotalsSchema = z.object(Object.fromEntries(KR_TOTAL_KEYS.map((k) => [k, MoneyStringSchema])) as Record<KrTotalKey, typeof MoneyStringSchema>);
export type KrTotals = z.infer<typeof KrTotalsSchema>;
export const KrSummarySchema = z.object({ year: z.number().int(), months: z.array(KrTotalsSchema.extend({ month: z.number().int() })) });
export type KrSummary = z.infer<typeof KrSummarySchema>;

const money = { type: 'money', sortable: true, filterable: true } as const;
export const KR_LIST_FIELDS = {
  year: { type: 'number', filterable: true },
  book_number: { type: 'number', sortable: true, filterable: true },
  date: { type: 'date', sortable: true, filterable: true },
  description: { type: 'text', sortable: true, filterable: true },
  column: { type: 'enum', filterable: true },
  kind: { type: 'enum', filterable: true },
  storno: { type: 'boolean', filterable: true },
  ...Object.fromEntries(KR_TOTAL_KEYS.map((k) => [k, money])),
} as Record<string, ListFieldSpec>;

/* ---------------- Knjiga potraživanja i obaveza (26.7) ---------------- */

export const KPO_PARTS = ['RECEIVABLE', 'PAYABLE'] as const;
export type KpoPart = (typeof KPO_PARTS)[number];
export const KPO_ROW_KINDS = ['DOCUMENT', 'PAYMENT', 'WRITE_OFF', 'OPENING'] as const;
export const KpoRowSchema = z.object({
  id: z.string(),
  part: z.enum(KPO_PARTS),
  /**
   * A document (invoice issued / received), a payment of it, a written-off remainder (closed by a statement decision,
   * business 12.2.5) or an item of the onboarding opening state.
   */
  kind: z.enum(KPO_ROW_KINDS),
  date: z.string(),
  document_number: z.string(),
  document_date: z.string(),
  party: z.string(),
  /** Columns 5-7: the document amount. */
  amount: MoneyStringSchema,
  /** Columns 5-6 of a document: without PDV and the PDV (null on other rows and on opening items). */
  net: MoneyStringSchema.nullable(),
  vat: MoneyStringSchema.nullable(),
  /** Column 8: the bank statement number of a payment booked from a statement. */
  statement_number: z.string().nullable(),
  /** Columns 8-10: the payment amount. */
  paid: MoneyStringSchema,
  /** Column 11: what is still open on this document after the row. */
  open_after: MoneyStringSchema,
  /** Column 12: everything open after the row (running, in date order). */
  open_total: MoneyStringSchema,
  /** Column 13: the income (receivables) or expense (payables) book number of the payment. */
  book_number: z.number().int().nullable(),
  invoice_id: IdSchema.nullable(),
  supplier_invoice_id: IdSchema.nullable(),
  opening_item_id: IdSchema.nullable(),
});
export type KpoRow = z.infer<typeof KpoRowSchema>;
const KpoPartSummary = z.object({ brought: MoneyStringSchema, documents: MoneyStringSchema, payments: MoneyStringSchema, carried: MoneyStringSchema });
export const KpoSummarySchema = z.object({ year: z.number().int(), receivables: KpoPartSummary, payables: KpoPartSummary });
export type KpoSummary = z.infer<typeof KpoSummarySchema>;
export const KPO_LIST_FIELDS = {
  year: { type: 'number', filterable: true },
  part: { type: 'enum', filterable: true },
  kind: { type: 'enum', filterable: true },
  date: { type: 'date', sortable: true, filterable: true },
  document_number: { type: 'text', sortable: true, filterable: true },
  party: { type: 'text', sortable: true, filterable: true },
  amount: money, paid: money, open_after: money, open_total: money, net: money, vat: money,
  statement_number: { type: 'text', sortable: true, filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

/* ---------------- Knjiga stalnih sredstava (26.8) ---------------- */

export const ASSET_STATUSES = ['ACTIVE', 'DISPOSED'] as const;
export const KSS_ENTRY_KINDS = ['OPENING', 'ACQUISITION', 'DEPRECIATION', 'DISPOSAL'] as const;
export const FixedAssetRowSchema = z.object({
  id: IdSchema,
  name: z.string(),
  inventory_number: z.string().nullable(),
  acquired_on: z.string(),
  document_number: z.string().nullable(),
  document_date: z.string().nullable(),
  value: MoneyStringSchema,
  opening_depreciation: MoneyStringSchema,
  useful_life_years: z.number().int(),
  rate: z.string(),
  /** Accumulated depreciation and written-down value as of today's last book row. */
  accumulated: MoneyStringSchema,
  written_down: MoneyStringSchema,
  status: z.enum(ASSET_STATUSES),
  disposed_on: z.string().nullable(),
  sale_value: MoneyStringSchema.nullable(),
  note: z.string().nullable(),
  version: z.number().int(),
});
export type FixedAssetRow = z.infer<typeof FixedAssetRowSchema>;
export const FixedAssetInputSchema = z.object({
  name: z.string().trim().min(1, msg('kss.err_name')).max(200),
  inventory_number: z.string().trim().max(40).optional(),
  acquired_on: DateSchema,
  document_number: z.string().trim().max(60).optional(),
  document_date: DateSchema.or(z.literal('')).optional(),
  value: AmountInputSchema,
  opening_depreciation: AmountInputSchema.or(z.literal('')).optional(),
  useful_life_years: z.number({ message: 'kss.err_life' }).int().min(1, msg('kss.err_life')).max(100, msg('kss.err_life')),
  /** Empty = 100 / life. */
  rate: z.string().trim().regex(/^(\d{1,3}([.,]\d{1,2})?)?$/, msg('kss.err_rate')).optional(),
  note: z.string().trim().max(500).optional(),
  /** "Evidentiraj kao stalno sredstvo" from an expense: that expense leaves the expense book (business 26.8). */
  expense_id: IdSchema.optional(),
  supplier_invoice_id: IdSchema.optional(),
});
export type FixedAssetInput = z.infer<typeof FixedAssetInputSchema>;
/**
 * Editing an asset (business 26.8): every field of the dialog. Amounts and dates of a disposed asset are locked; for an active
 * asset they rewrite its first book row and redo the depreciation of the years already calculated. The purchase link stays.
 */
export const FixedAssetUpdateSchema = FixedAssetInputSchema.omit({ expense_id: true, supplier_invoice_id: true }).extend({ expected_version: z.number().int().min(1) });
export type FixedAssetUpdate = z.infer<typeof FixedAssetUpdateSchema>;
export const FixedAssetDisposeSchema = z.object({ disposed_on: DateSchema, sale_value: AmountInputSchema, expected_version: z.number().int().min(1) });

export const KssEntryRowSchema = z.object({
  id: IdSchema,
  asset_id: IdSchema,
  kind: z.enum(KSS_ENTRY_KINDS),
  year: z.number().int(),
  book_number: z.number().int(),
  entry_date: z.string(),
  name: z.string(),
  inventory_number: z.string().nullable(),
  document: z.string().nullable(),
  acquisition_value: MoneyStringSchema,
  /** Column 8: the asset's useful life in years. */
  useful_life_years: z.number().int(),
  rate: z.string().nullable(),
  depreciation: MoneyStringSchema,
  accumulated: MoneyStringSchema,
  written_down: MoneyStringSchema,
  sale_value: MoneyStringSchema.nullable(),
  gain: MoneyStringSchema.nullable(),
  kr_number: z.number().int().nullable(),
});
export type KssEntryRow = z.infer<typeof KssEntryRowSchema>;
export const KSS_ENTRY_LIST_FIELDS = {
  year: { type: 'number', filterable: true },
  book_number: { type: 'number', sortable: true, filterable: true },
  entry_date: { type: 'date', sortable: true, filterable: true },
  kind: { type: 'enum', filterable: true },
  name: { type: 'text', sortable: true, filterable: true },
  asset_id: { type: 'enum', filterable: true },
  acquisition_value: money, depreciation: money, accumulated: money, written_down: money, sale_value: money, gain: money,
} as const satisfies Record<string, ListFieldSpec>;
export const FIXED_ASSET_LIST_FIELDS = {
  name: { type: 'text', sortable: true, filterable: true },
  inventory_number: { type: 'text', sortable: true, filterable: true },
  acquired_on: { type: 'date', sortable: true, filterable: true },
  status: { type: 'enum', sortable: true, filterable: true },
  value: money, accumulated: money, written_down: money,
} as const satisfies Record<string, ListFieldSpec>;
export const KssDepreciationOutputSchema = z.object({ year: z.number().int(), rows: z.number().int(), total: MoneyStringSchema });

/* ---------------- operations ---------------- */

const AssetParams = SpParamsSchema.extend({ id: IdSchema });
export const krList = defineOperation({
  name: 'books.kr.list', method: 'POST', path: '/sp/:spId/books/kr/query', scope: 'sp', permission: 'expenses:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(KrRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const krSummary = defineOperation({
  name: 'books.kr.summary', method: 'POST', path: '/sp/:spId/books/kr/summary', scope: 'sp', permission: 'expenses:read',
  params: SpParamsSchema, body: z.object({ year: YearSchema }), output: KrSummarySchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const kpoList = defineOperation({
  name: 'books.kpo.list', method: 'POST', path: '/sp/:spId/books/kpo/query', scope: 'sp', permission: 'income_book:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(KpoRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const kpoSummary = defineOperation({
  name: 'books.kpo.summary', method: 'POST', path: '/sp/:spId/books/kpo/summary', scope: 'sp', permission: 'income_book:read',
  params: SpParamsSchema, body: z.object({ year: YearSchema }), output: KpoSummarySchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const kssEntries = defineOperation({
  name: 'books.kss.entries', method: 'POST', path: '/sp/:spId/books/kss/query', scope: 'sp', permission: 'expenses:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(KssEntryRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const kssAssets = defineOperation({
  name: 'books.kss.assets', method: 'POST', path: '/sp/:spId/books/kss/assets/query', scope: 'sp', permission: 'expenses:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(FixedAssetRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const kssAssetGet = defineOperation({
  name: 'books.kss.asset_get', method: 'GET', path: '/sp/:spId/books/kss/assets/:id', scope: 'sp', permission: 'expenses:read',
  params: AssetParams, output: FixedAssetRowSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const kssAssetCreate = defineOperation({
  name: 'books.kss.asset_create', method: 'POST', path: '/sp/:spId/books/kss/assets', scope: 'sp', permission: 'expenses:write',
  params: SpParamsSchema, body: FixedAssetInputSchema, output: FixedAssetRowSchema, read: false, errors: ['VALIDATION_FAILED', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['fixed_asset.created'],
});
export const kssAssetUpdate = defineOperation({
  name: 'books.kss.asset_update', method: 'PUT', path: '/sp/:spId/books/kss/assets/:id', scope: 'sp', permission: 'expenses:write',
  params: AssetParams, body: FixedAssetUpdateSchema, output: FixedAssetRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['fixed_asset.updated'],
});
export const kssAssetDispose = defineOperation({
  name: 'books.kss.asset_dispose', method: 'POST', path: '/sp/:spId/books/kss/assets/:id/dispose', scope: 'sp', permission: 'expenses:write',
  params: AssetParams, body: FixedAssetDisposeSchema, output: FixedAssetRowSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['fixed_asset.disposed'],
});
/** "Poništi otuđenje" (26.8): the asset is active again; its disposal row goes and its depreciation is recalculated. */
export const kssAssetUndispose = defineOperation({
  name: 'books.kss.asset_undispose', method: 'POST', path: '/sp/:spId/books/kss/assets/:id/undispose', scope: 'sp', permission: 'expenses:write',
  params: AssetParams, body: z.object({ expected_version: z.number().int().min(1) }), output: FixedAssetRowSchema, read: false,
  errors: ['VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['fixed_asset.undisposed'],
});
export const kssAssetDelete = defineOperation({
  name: 'books.kss.asset_delete', method: 'DELETE', path: '/sp/:spId/books/kss/assets/:id', scope: 'sp', permission: 'expenses:delete',
  params: AssetParams, output: z.object({ ok: z.literal(true) }), read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['fixed_asset.deleted'],
});
/** Creates (or replaces) the year's depreciation rows: one KSS row per asset and its expense-book number (26.8). */
export const kssDepreciate = defineOperation({
  name: 'books.kss.depreciate', method: 'POST', path: '/sp/:spId/books/kss/depreciate', scope: 'sp', permission: 'expenses:write',
  params: SpParamsSchema, body: z.object({ year: YearSchema }), output: KssDepreciationOutputSchema, read: false,
  errors: ['NOT_FOUND', 'FORBIDDEN'], events: ['fixed_asset.depreciated'],
});

/* ---------------- Book PDFs in the official layouts (26.2-26.8) ---------------- */

export const BOOK_PDF_KINDS = ['KPR', 'KR', 'KPO', 'KSS'] as const;
export type BookPdfKind = (typeof BOOK_PDF_KINDS)[number];
/** Latin by default, Cyrillic on request (business 26.2, Q-BK-10). */
export const BOOK_PDF_SCRIPTS = ['LATIN', 'CYRILLIC'] as const;
export type BookPdfScript = (typeof BOOK_PDF_SCRIPTS)[number];
export const BookPdfFileSchema = z.object({ filename: z.string(), content_type: z.string(), data_base64: z.string() });
export type BookPdfFile = z.infer<typeof BookPdfFileSchema>;
export const booksPdf = defineOperation({
  name: 'books.pdf', method: 'POST', path: '/sp/:spId/books/pdf', scope: 'sp', permission: 'income_book:read',
  params: SpParamsSchema, body: z.object({ book: z.enum(BOOK_PDF_KINDS), year: YearSchema, script: z.enum(BOOK_PDF_SCRIPTS).default('LATIN') }), output: BookPdfFileSchema, read: true,
  errors: ['NOT_FOUND', 'FORBIDDEN'],
});

/* ---------------- KPO opening state (26.7) ---------------- */

/** An item that was open when the SP's books started in the app: in "Doneseno stanje" until it is settled. */
export const KpoOpeningItemSchema = z.object({
  id: IdSchema,
  part: z.enum(KPO_PARTS),
  party: z.string(),
  document_number: z.string(),
  document_date: z.string(),
  amount: MoneyStringSchema,
  settled_on: z.string().nullable(),
  version: z.number().int(),
});
export type KpoOpeningItem = z.infer<typeof KpoOpeningItemSchema>;
export const KpoOpeningInputSchema = z.object({
  part: z.enum(KPO_PARTS),
  party: z.string().trim().min(1, msg('kpo.err_party')).max(200),
  document_number: z.string().trim().min(1, msg('kpo.err_document')).max(60),
  document_date: DateSchema,
  amount: AmountInputSchema,
  settled_on: DateSchema.or(z.literal('')).optional(),
});
export type KpoOpeningInput = z.infer<typeof KpoOpeningInputSchema>;
const OpeningParams = SpParamsSchema.extend({ id: IdSchema });
const OpeningList = z.object({ items: z.array(KpoOpeningItemSchema) });
export const kpoOpeningList = defineOperation({
  name: 'books.kpo.opening_list', method: 'GET', path: '/sp/:spId/books/kpo/opening', scope: 'sp', permission: 'income_book:read',
  params: SpParamsSchema, output: OpeningList, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'],
});
export const kpoOpeningCreate = defineOperation({
  name: 'books.kpo.opening_create', method: 'POST', path: '/sp/:spId/books/kpo/opening', scope: 'sp', permission: 'expenses:write',
  params: SpParamsSchema, body: KpoOpeningInputSchema, output: KpoOpeningItemSchema, read: false, errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'], events: ['kpo_opening.created'],
});
export const kpoOpeningUpdate = defineOperation({
  name: 'books.kpo.opening_update', method: 'PUT', path: '/sp/:spId/books/kpo/opening/:id', scope: 'sp', permission: 'expenses:write',
  params: OpeningParams, body: KpoOpeningInputSchema.extend({ expected_version: z.number().int().min(1) }), output: KpoOpeningItemSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['kpo_opening.updated'],
});
export const kpoOpeningDelete = defineOperation({
  name: 'books.kpo.opening_delete', method: 'DELETE', path: '/sp/:spId/books/kpo/opening/:id', scope: 'sp', permission: 'expenses:delete',
  params: OpeningParams, output: z.object({ ok: z.literal(true) }), read: false, errors: ['NOT_FOUND', 'FORBIDDEN'], events: ['kpo_opening.deleted'],
});
