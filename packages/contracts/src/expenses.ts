import { z } from 'zod';
import type { MessageKey } from '@sp/messages';
import { CurrencySchema, IdSchema, MoneyStringSchema, SpParamsSchema } from './common';
import { ListInputSchema, listOutputSchema, type ListFieldSpec } from './list';
import { defineOperation } from './operation';

const msg = (k: MessageKey) => ({ message: k });
const OkSchema = z.object({ ok: z.literal(true) });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg('common.required'));
const positiveMoney = z.string().regex(/^\d{1,12}\.\d{2}$/, msg('invoice_form.err_price')).refine((v) => Number(v) > 0, msg('invoice_form.err_price'));

export const EXPENSE_CLASSES = ['EXPENSE', 'BANK_FEE', 'CONTRIBUTION_PAYMENT', 'INCOME_TAX_PAYMENT', 'OTHER_PUBLIC_REVENUE', 'SERVICE_FEE_PAYMENT'] as const;
export type ExpenseClass = (typeof EXPENSE_CLASSES)[number];
export const EXPENSE_SOURCES = ['STATEMENT', 'MANUAL', 'DOCUMENT'] as const;
export const EXPENSE_STATUSES = ['ACTIVE', 'STORNO'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];
/** Expense book columns 5-12 (business 26.6); the same list as `KR_COLUMNS` in business-books. */
const BOOK_COLUMNS = ['GOODS', 'MATERIAL', 'PERSONAL', 'PRODUCTION_SERVICES', 'OTHER', 'FINANCIAL', 'DEPRECIATION', 'INVENTORY_SHORTAGE'] as const;
const ShareSchema = z.string().regex(/^(0(\.\d{1,4})?|1(\.0{1,4})?)$/, msg('expense_form.err_share'));
const vatMoney = z.string().regex(/^\d{1,12}\.\d{2}$/, msg('invoice_form.err_price'));
export type ExpenseSource = (typeof EXPENSE_SOURCES)[number];

/** Fixed categories (business 14.2): never renamed or deleted. Their names are message keys, not data. */
export const SYSTEM_CATEGORIES = ['SYS_TAXES', 'SYS_FEES_PUBLIC', 'SYS_BANK', 'SYS_ACCOUNTING'] as const;
export type SystemCategory = (typeof SYSTEM_CATEGORIES)[number];
export const isSystemCategory = (id: string): id is SystemCategory => (SYSTEM_CATEGORIES as readonly string[]).includes(id);

export const CATEGORY_COLORS = ['slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'violet', 'pink'] as const;
export type CategoryColor = (typeof CATEGORY_COLORS)[number];

/**
 * The seed of business categories, created for a firm on first use (business 14.2). `seedKey` is the stable key;
 * `OTHER` always sorts last in pickers.
 */
export const SEED_CATEGORIES: readonly { seedKey: string; name_ba: string; name_en: string; description: string; color: CategoryColor }[] = [
  { seedKey: 'DIRECT', name_ba: 'Direktni operativni troškovi', name_en: 'Direct operating costs', description: 'Materijal, roba i usluge neposredno vezani za prihod.', color: 'blue' },
  { seedKey: 'MARKETING', name_ba: 'Marketing i prodaja', name_en: 'Marketing and sales', description: 'Reklame, oglasi, promocije, sajmovi.', color: 'pink' },
  { seedKey: 'EDUCATION', name_ba: 'Edukacija i razvoj', name_en: 'Education and development', description: 'Kursevi, obuke, stručna literatura.', color: 'violet' },
  { seedKey: 'UTILITIES', name_ba: 'Režijski troškovi', name_en: 'Utilities', description: 'Struja, voda, grijanje, internet, telefon.', color: 'amber' },
  { seedKey: 'TRAVEL', name_ba: 'Putni troškovi i osiguranja', name_en: 'Travel and insurance', description: 'Gorivo, putovanja, smještaj, osiguranja.', color: 'teal' },
  { seedKey: 'EQUIPMENT', name_ba: 'Oprema i alati', name_en: 'Equipment and tools', description: 'Računari, mašine, alati, softver.', color: 'slate' },
  { seedKey: 'RENT', name_ba: 'Zakup prostora', name_en: 'Rent', description: 'Zakup poslovnog prostora i skladišta.', color: 'orange' },
  { seedKey: 'OTHER', name_ba: 'Ostali troškovi', name_en: 'Other costs', description: 'Sve što ne spada u druge kategorije.', color: 'green' },
];

/** Categories of the pickers: a system category (id = its code, `code` set) or a business category (a uuid). */
export const ExpenseCategorySchema = z.object({
  id: z.string(),
  code: z.enum(SYSTEM_CATEGORIES).nullable(),
  name_ba: z.string(),
  name_en: z.string(),
  description: z.string(),
  color: z.enum(CATEGORY_COLORS),
  parent_id: IdSchema.nullable(),
  /** Null = shared by all SPs of the firm. */
  sp_id: IdSchema.nullable(),
  sort_order: z.number().int(),
  archived: z.boolean(),
  /** Set for the seed's "other" category: it sorts last. */
  is_other: z.boolean(),
  expense_count: z.number().int(),
  /** Expense book defaults of the category (business 26.6); null = "Ostali rashodi" (9) and 100 %. */
  book_column: z.enum(BOOK_COLUMNS).nullable(),
  deductible_share: z.string().nullable(),
  version: z.number().int(),
});
export type ExpenseCategory = z.infer<typeof ExpenseCategorySchema>;

export const CategoryFieldsSchema = z.object({
  name_ba: z.string().trim().min(1, msg('common.required')).max(80),
  name_en: z.string().trim().min(1, msg('common.required')).max(80),
  description: z.string().trim().max(300).default(''),
  color: z.enum(CATEGORY_COLORS).default('slate'),
  parent_id: IdSchema.nullable().optional(),
  /** Set for a per-SP extra. */
  sp_id: IdSchema.nullable().optional(),
  book_column: z.enum(BOOK_COLUMNS).nullable().optional(),
  deductible_share: ShareSchema.nullable().optional(),
});
export const CategoryUpdateSchema = z.object({
  expected_version: z.number().int().min(1),
  name_ba: z.string().trim().min(1, msg('common.required')).max(80).optional(),
  name_en: z.string().trim().min(1, msg('common.required')).max(80).optional(),
  description: z.string().trim().max(300).optional(),
  color: z.enum(CATEGORY_COLORS).optional(),
  sort_order: z.number().int().min(0).max(10000).optional(),
  book_column: z.enum(BOOK_COLUMNS).nullable().optional(),
  deductible_share: ShareSchema.nullable().optional(),
});
const VersionBody = z.object({ expected_version: z.number().int().min(1) });
const CategoryParams = z.object({ id: IdSchema });

export const ExpenseRowSchema = z.object({
  id: IdSchema,
  date: z.string(),
  title: z.string(),
  supplier: z.string().nullable(),
  amount: MoneyStringSchema,
  currency: CurrencySchema,
  amount_bam: MoneyStringSchema.nullable(),
  /** A business category uuid, a system code, or null (uncategorised). */
  category_id: z.string().nullable(),
  class: z.enum(EXPENSE_CLASSES),
  source: z.enum(EXPENSE_SOURCES),
  /** A foreign-currency expense with no rate: excluded from totals, never counted as BAM (R-14.3). */
  rate_missing: z.boolean(),
  statement_line_id: IdSchema.nullable(),
  /** `STORNO`: a deleted manual expense of a `STANDARD` SP, kept for the expense book (business 26.6). */
  status: z.enum(EXPENSE_STATUSES),
  version: z.number().int(),
});
export type ExpenseRow = z.infer<typeof ExpenseRowSchema>;

export const ExpenseDetailSchema = ExpenseRowSchema.extend({
  notes: z.string().nullable(),
  supplier_document_id: IdSchema.nullable(),
  obligation_ids: z.array(IdSchema),
  created_at: z.string(),
  /** Book fields (business 26.6): the expense's own column (null = its category's default) and the one the book uses. */
  book_column: z.enum(BOOK_COLUMNS).nullable(),
  effective_book_column: z.enum(BOOK_COLUMNS),
  /** Deductible input PDV inside the BAM amount (PDV payers). */
  vat_amount: MoneyStringSchema,
  /** The expense's own recognised share (null = its category's default) and the one the book uses. */
  deductible_share: z.string().nullable(),
  effective_deductible_share: z.string(),
  book_year: z.number().int().nullable(),
  book_number: z.number().int().nullable(),
  supplier_invoice_id: IdSchema.nullable(),
  supplier_invoice_label: z.string().nullable(),
  /** The fixed asset this purchase became (then it is not in the expense book, its depreciation is). */
  fixed_asset_id: IdSchema.nullable(),
  storno_at: z.string().nullable(),
});
export type ExpenseDetail = z.infer<typeof ExpenseDetailSchema>;

export const ExpenseCreateSchema = z.object({
  date,
  title: z.string().trim().min(1, msg('expense_form.err_title')).max(200),
  amount: positiveMoney,
  currency: CurrencySchema.default('BAM'),
  category_id: z.string().nullable().optional(),
  supplier: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(2000).optional(),
  /** Link the new expense to this bank line instead of creating a second record of the payment (business 14.3). */
  statement_line_id: IdSchema.optional(),
});
export type ExpenseInput = z.input<typeof ExpenseCreateSchema>;

/** `date`, `amount` and `currency` apply to manual expenses only; a statement expense takes them from the bank. */
export const ExpenseUpdateSchema = z.object({
  expected_version: z.number().int().min(1),
  title: z.string().trim().min(1, msg('expense_form.err_title')).max(200),
  category_id: z.string().nullable(),
  supplier: z.string().trim().max(200).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  date: date.optional(),
  amount: positiveMoney.optional(),
  currency: CurrencySchema.optional(),
  /** Book fields of a `STANDARD` SP (business 26.6); null clears the override back to the category default. */
  book_column: z.enum(BOOK_COLUMNS).nullable().optional(),
  deductible_share: ShareSchema.nullable().optional(),
  vat_amount: vatMoney.optional(),
  supplier_invoice_id: IdSchema.nullable().optional(),
});

export const ExpenseCategorizeSchema = z.object({
  ids: z.array(IdSchema).min(1).max(500),
  category_id: z.string().nullable(),
  /** Also move other expenses of the same supplier (business 14.3, AC-14.4). */
  apply_to_similar: z.boolean().default(false),
});

export const ExpenseSummarySchema = z.object({
  from: z.string(),
  to: z.string(),
  count: z.number().int(),
  /** BAM total of the expenses that have a BAM amount. */
  total: MoneyStringSchema,
  missing_rate_count: z.number().int(),
  uncategorized_count: z.number().int(),
  uncategorized_total: MoneyStringSchema,
  by_category: z.array(z.object({ category_id: z.string().nullable(), total: MoneyStringSchema, count: z.number().int() })),
});
export type ExpenseSummary = z.infer<typeof ExpenseSummarySchema>;

export const LinkCandidateSchema = z.object({ line_id: IdSchema, posted_at: z.string(), amount: MoneyStringSchema, description: z.string(), counterparty: z.string() });
export type LinkCandidate = z.infer<typeof LinkCandidateSchema>;

/** The bank lines that may be the payment of a manual expense: same amount, within ±42 days, not yet an expense (business 14.3). */
export const LINK_WINDOW_DAYS = 42;

const ExpenseParams = SpParamsSchema.extend({ id: IdSchema });

/** Allowlist for sort and filter; the web list definition declares the same keys. */
export const EXPENSE_LIST_FIELDS = {
  date: { type: 'date', sortable: true, filterable: true },
  title: { type: 'text', sortable: true, filterable: true },
  supplier: { type: 'text', sortable: true, filterable: true },
  amount: { type: 'money', sortable: true, filterable: true },
  amount_bam: { type: 'money', sortable: true, filterable: true },
  currency: { type: 'enum', filterable: true },
  category_id: { type: 'enum', filterable: true },
  uncategorized: { type: 'boolean', filterable: true },
  class: { type: 'enum', filterable: true },
  source: { type: 'enum', filterable: true },
  rate_missing: { type: 'boolean', filterable: true },
} as const satisfies Record<string, ListFieldSpec>;

export const expensesList = defineOperation({
  name: 'expenses.list', method: 'POST', path: '/sp/:spId/expenses/query', scope: 'sp', permission: 'expenses:read',
  params: SpParamsSchema, body: ListInputSchema, output: listOutputSchema(ExpenseRowSchema), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const expensesSummary = defineOperation({
  name: 'expenses.summary', method: 'POST', path: '/sp/:spId/expenses/summary', scope: 'sp', permission: 'expenses:read',
  params: SpParamsSchema, body: z.object({ from: date, to: date }), output: ExpenseSummarySchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const expensesLinkCandidates = defineOperation({
  name: 'expenses.link_candidates', method: 'POST', path: '/sp/:spId/expenses/link-candidates', scope: 'sp', permission: 'expenses:read',
  params: SpParamsSchema, body: z.object({ date, amount: positiveMoney, currency: CurrencySchema.default('BAM') }),
  output: z.object({ items: z.array(LinkCandidateSchema) }), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'],
});
export const expensesGet = defineOperation({
  name: 'expenses.get', method: 'GET', path: '/sp/:spId/expenses/:id', scope: 'sp', permission: 'expenses:read',
  params: ExpenseParams, output: ExpenseDetailSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const expensesCreate = defineOperation({
  name: 'expenses.create', method: 'POST', path: '/sp/:spId/expenses', scope: 'sp', permission: 'expenses:write',
  params: SpParamsSchema, body: ExpenseCreateSchema, output: ExpenseDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['expense.created'],
});
export const expensesUpdate = defineOperation({
  name: 'expenses.update', method: 'PUT', path: '/sp/:spId/expenses/:id', scope: 'sp', permission: 'expenses:write',
  params: ExpenseParams, body: ExpenseUpdateSchema, output: ExpenseDetailSchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['expense.updated'],
});
/** Sets one category on many expenses; with `apply_to_similar` also on other expenses of the same supplier. */
export const expensesCategorize = defineOperation({
  name: 'expenses.categorize', method: 'POST', path: '/sp/:spId/expenses/categorize', scope: 'sp', permission: 'expenses:write',
  params: SpParamsSchema, body: ExpenseCategorizeSchema, output: z.object({ updated: z.number().int() }), read: false,
  errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'], events: ['expense.categorized'],
});
/** How many other expenses share this expense's supplier and are not yet in the target category ("Primijeniti i na N sličnih?"). */
export const expensesSimilar = defineOperation({
  name: 'expenses.similar', method: 'POST', path: '/sp/:spId/expenses/:id/similar', scope: 'sp', permission: 'expenses:read',
  params: ExpenseParams, body: z.object({ category_id: z.string().nullable() }), output: z.object({ count: z.number().int() }), read: true,
  errors: ['NOT_FOUND', 'FORBIDDEN'],
});
/**
 * Only a manual expense is deleted: a statement expense follows its line decision (R-14.1). For an SP that keeps
 * business books on the expense date it becomes a storno row instead (`storno: true`, business 26.6).
 */
export const expensesDelete = defineOperation({
  name: 'expenses.delete', method: 'DELETE', path: '/sp/:spId/expenses/:id', scope: 'sp', permission: 'expenses:delete',
  params: ExpenseParams, output: OkSchema.extend({ storno: z.boolean() }), read: false, errors: ['INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['expense.deleted'],
});

// ── Categories ────────────────────────────────────────────────────────────────────────────────
export const expenseCategoriesList = defineOperation({
  name: 'expense_categories.list', method: 'GET', path: '/sp/:spId/expense-categories', scope: 'sp', permission: 'expenses:read',
  params: SpParamsSchema, output: z.object({ items: z.array(ExpenseCategorySchema) }), read: true, errors: ['NOT_FOUND', 'FORBIDDEN'], mcp: { expose: true },
});
export const categoriesFirmList = defineOperation({
  name: 'categories.list', method: 'GET', path: '/firm/expense-categories', scope: 'firm', permission: 'categories:manage',
  output: z.object({ items: z.array(ExpenseCategorySchema) }), read: true, errors: ['FORBIDDEN'],
});
export const categoriesCreate = defineOperation({
  name: 'categories.create', method: 'POST', path: '/firm/expense-categories', scope: 'firm', permission: 'categories:manage',
  body: CategoryFieldsSchema, output: ExpenseCategorySchema, read: false, errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'FORBIDDEN'], events: ['category.created'],
});
export const categoriesUpdate = defineOperation({
  name: 'categories.update', method: 'PATCH', path: '/firm/expense-categories/:id', scope: 'firm', permission: 'categories:manage',
  params: CategoryParams, body: CategoryUpdateSchema, output: ExpenseCategorySchema, read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['category.updated'],
});
export const categoriesArchive = defineOperation({
  name: 'categories.archive', method: 'POST', path: '/firm/expense-categories/:id/archive', scope: 'firm', permission: 'categories:manage',
  params: CategoryParams, body: VersionBody, output: ExpenseCategorySchema, read: false,
  errors: ['VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['category.archived'],
});
export const categoriesRestore = defineOperation({
  name: 'categories.restore', method: 'POST', path: '/firm/expense-categories/:id/restore', scope: 'firm', permission: 'categories:manage',
  params: CategoryParams, body: VersionBody, output: ExpenseCategorySchema, read: false,
  errors: ['VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['category.restored'],
});
/** Moves every expense of A to B, then archives A (business 14.2, AC-14.1). */
export const categoriesMerge = defineOperation({
  name: 'categories.merge', method: 'POST', path: '/firm/expense-categories/:id/merge', scope: 'firm', permission: 'categories:manage',
  params: CategoryParams, body: VersionBody.extend({ into_id: IdSchema }), output: z.object({ moved_expenses: z.number().int(), into: ExpenseCategorySchema }), read: false,
  errors: ['VALIDATION_FAILED', 'VERSION_CONFLICT', 'INVALID_STATE', 'NOT_FOUND', 'FORBIDDEN'], events: ['category.merged'],
});
