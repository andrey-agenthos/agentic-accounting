import { Injectable } from '@nestjs/common';
import { rsConfigStore } from '../../taxes/config/rs-config';
import { and, eq, inArray, or, sql, queryList, schema, type FieldDef, type ListSpec, type Tx } from '@sp/db';
import { ruleKeysOf } from '@sp/domain';
import {
  LINK_WINDOW_DAYS, SEED_CATEGORIES, SYSTEM_CATEGORIES, effectiveBookColumn,
  type CategoryColor, type ExpenseStatus, type KrColumn, type Currency, type ExpenseCategory, type ExpenseClass, type ExpenseDetail, type ExpenseRow, type ExpenseSource, type ExpenseSummary,
  type LinkCandidate, type ListInput, type ListOutput, type SystemCategory,
} from '@sp/contracts';

const x = schema.expense;
const cat = schema.expenseCategory;

const CATEGORY_ID = sql`coalesce(expense.category_id::text, expense.system_category)`;
const UNCATEGORIZED = sql`(expense.category_id IS NULL AND expense.system_category IS NULL)`;

const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });

export const EXPENSE_LIST: ListSpec = {
  idExpr: sql`expense.id`,
  searchExpr: sql`f_unaccent(lower(expense.title || ' ' || coalesce(expense.notes, '') || ' ' || coalesce(expense.supplier, '')))`,
  defaultSort: [{ field: 'date', direction: 'desc' }],
  fields: {
    date: f({ type: 'date', pgType: 'date', expr: sql`expense.date`, sortable: true }),
    title: f({ type: 'text', pgType: 'text', expr: sql`expense.title`, sortExpr: sql`lower(expense.title) COLLATE sp_text`, sortable: true }),
    supplier: f({ type: 'text', pgType: 'text', expr: sql`expense.supplier`, sortExpr: sql`lower(coalesce(expense.supplier, '')) COLLATE sp_text`, sortable: true }),
    amount: f({ type: 'money', pgType: 'numeric', expr: sql`expense.amount`, currency: sql`expense.currency`, sortable: true }),
    amount_bam: f({ type: 'money', pgType: 'numeric', expr: sql`expense.amount_bam`, currency: sql`'BAM'::text`, sortExpr: sql`coalesce(expense.amount_bam, 0::numeric)`, sortable: true }),
    currency: f({ type: 'enum', pgType: 'text', expr: sql`expense.currency` }),
    category_id: f({ type: 'enum', pgType: 'text', expr: CATEGORY_ID }),
    uncategorized: f({ type: 'boolean', pgType: 'boolean', expr: UNCATEGORIZED }),
    class: f({ type: 'enum', pgType: 'text', expr: sql`expense.class` }),
    source: f({ type: 'enum', pgType: 'text', expr: sql`expense.source` }),
    rate_missing: f({ type: 'boolean', pgType: 'boolean', expr: sql`(expense.amount_bam IS NULL)` }),
  },
};

const FROM = sql`FROM expense`;
const COLUMNS = sql`
  expense.id, expense.date::text AS date, expense.title, expense.supplier, expense.amount, expense.currency, expense.amount_bam,
  ${CATEGORY_ID} AS category_id, expense.class, expense.source, (expense.amount_bam IS NULL) AS rate_missing, expense.statement_line_id, expense.version,
  expense.notes, expense.supplier_document_id, expense.obligation_ids, expense.created_at, expense.status, expense.storno_at,
  expense.system_category, expense.book_column, expense.vat_amount, expense.deductible_share, expense.book_year, expense.book_number, expense.supplier_invoice_id,
  (SELECT c.book_column FROM expense_category c WHERE c.id = expense.category_id) AS category_book_column,
  (SELECT c.deductible_share FROM expense_category c WHERE c.id = expense.category_id) AS category_share,
  (SELECT si.supplier_name || ' · ' || si.number FROM supplier_invoice si WHERE si.id = expense.supplier_invoice_id) AS supplier_invoice_label,
  (SELECT a.id FROM fixed_asset a WHERE a.expense_id = expense.id LIMIT 1) AS fixed_asset_id`;

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export function toRow(r: Raw): ExpenseRow {
  return {
    id: String(r['id']),
    date: String(r['date']),
    title: String(r['title']),
    supplier: str(r['supplier']),
    amount: String(r['amount']),
    currency: String(r['currency']).trim() as Currency,
    amount_bam: str(r['amount_bam']),
    category_id: str(r['category_id']),
    class: r['class'] as ExpenseClass,
    source: r['source'] as ExpenseSource,
    rate_missing: Boolean(r['rate_missing']),
    statement_line_id: str(r['statement_line_id']),
    status: (r['status'] ?? 'ACTIVE') as ExpenseStatus,
    version: Number(r['version']),
  };
}
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));
const share = (v: unknown): string | null => (v === null || v === undefined ? null : Number(v).toFixed(4));
const toDetail = (r: Raw, defaults: Record<string, string>): ExpenseDetail => ({
  ...toRow(r),
  notes: str(r['notes']),
  supplier_document_id: str(r['supplier_document_id']),
  obligation_ids: (r['obligation_ids'] as string[] | null) ?? [],
  created_at: iso(r['created_at'])!,
  book_column: (str(r['book_column']) as KrColumn | null),
  effective_book_column: effectiveBookColumn({
    own: str(r['book_column']), category: str(r['category_book_column']), systemCategory: str(r['system_category']), klass: String(r['class']),
  }, defaults),
  vat_amount: Number(r['vat_amount'] ?? 0).toFixed(2),
  deductible_share: share(r['deductible_share']),
  effective_deductible_share: share(r['deductible_share']) ?? share(r['category_share']) ?? '1.0000',
  book_year: r['book_year'] === null || r['book_year'] === undefined ? null : Number(r['book_year']),
  book_number: r['book_number'] === null || r['book_number'] === undefined ? null : Number(r['book_number']),
  supplier_invoice_id: str(r['supplier_invoice_id']),
  supplier_invoice_label: str(r['supplier_invoice_label']),
  fixed_asset_id: str(r['fixed_asset_id']),
  storno_at: iso(r['storno_at']),
});
/** `books.kr.system_defaults` of today: book column per system category or class (business 26.6). */
const krDefaults = (): Record<string, string> => rsConfigStore.asOf(new Date().toISOString().slice(0, 10)).get<Record<string, string>>('books.kr.system_defaults');

export type ExpenseInsert = {
  date: string;
  title: string;
  amount: string;
  currency: Currency;
  amountBam: string | null;
  categoryId: string | null;
  systemCategory: SystemCategory | null;
  supplier: string | null;
  class: ExpenseClass;
  source: ExpenseSource;
  statementLineId?: string | null;
  supplierDocumentId?: string | null;
  /** The obligations a tax or contribution payment pays (business 14.1). */
  obligationIds?: string[];
  notes: string | null;
};
export type ExpenseUpdate = Partial<Pick<ExpenseInsert, 'date' | 'title' | 'amount' | 'currency' | 'amountBam' | 'categoryId' | 'systemCategory' | 'supplier' | 'notes'>> & {
  bookColumn?: KrColumn | null;
  deductibleShare?: string | null;
  vatAmount?: string;
  supplierInvoiceId?: string | null;
};
type Scope = { firmId: string; spId: string; actorId: string | null };

export type CategoryInsert = {
  nameBa: string; nameEn: string; description: string; color: CategoryColor; parentId: string | null; spId: string | null; sortOrder: number;
  bookColumn?: KrColumn | null; deductibleShare?: string | null;
};
type CategoryRow = typeof cat.$inferSelect;

/** The only place that touches the expense tables (tech spec 02 §2.1). Tenant isolation is RLS; the SP is explicit. */
@Injectable()
export class ExpensesRepository {
  list(tx: Tx, spId: string, input: ListInput): Promise<ListOutput<ExpenseRow>> {
    // A storno expense (business 26.6) is only in the expense book; the working list and its totals leave it out.
    return queryList(tx, EXPENSE_LIST, input, { select: COLUMNS, from: FROM, where: sql`expense.sp_id = ${spId} AND expense.status = 'ACTIVE'`, mapRow: toRow });
  }

  async find(tx: Tx, spId: string, id: string): Promise<ExpenseDetail | undefined> {
    const r = await tx.execute(sql`SELECT ${COLUMNS} ${FROM} WHERE expense.id = ${id} AND expense.sp_id = ${spId}`);
    const raw = r.rows[0] as Raw | undefined;
    return raw ? toDetail(raw, krDefaults()) : undefined;
  }

  /**
   * Open supplier invoices of the SP with what is left to pay (business 26.7): total minus the live expenses that pay
   * them. Used to link a bank outflow to its supplier invoice (business 12.3.3).
   */
  async openSupplierInvoices(tx: Tx, spId: string): Promise<{ id: string; supplierName: string; number: string; open: string }[]> {
    const r = await tx.execute(sql`
      SELECT si.id, si.supplier_name, si.number, (si.total - coalesce(sum(e.amount_bam) FILTER (WHERE e.status = 'ACTIVE'), 0))::numeric(14,2)::text AS open
      FROM supplier_invoice si LEFT JOIN expense e ON e.supplier_invoice_id = si.id
      WHERE si.sp_id = ${spId}
      GROUP BY si.id
      HAVING si.total - coalesce(sum(e.amount_bam) FILTER (WHERE e.status = 'ACTIVE'), 0) > 0`);
    return (r.rows as { id: string; supplier_name: string; number: string; open: string }[]).map((x) => ({ id: x.id, supplierName: x.supplier_name, number: x.number, open: x.open }));
  }

  async lineText(tx: Tx, lineId: string): Promise<string> {
    const r = await tx.execute(sql`SELECT concat_ws(' ', description, reference, counterparty_name) AS t FROM statement_line WHERE id = ${lineId}`);
    return String((r.rows[0] as { t?: string } | undefined)?.t ?? '');
  }

  async counterpartyOf(tx: Tx, lineId: string): Promise<string | null> {
    const r = await tx.execute(sql`SELECT counterparty_name FROM statement_line WHERE id = ${lineId}`);
    return (r.rows[0] as { counterparty_name?: string | null } | undefined)?.counterparty_name ?? null;
  }

  async findByLine(tx: Tx, spId: string, lineId: string): Promise<ExpenseDetail | undefined> {
    const r = await tx.execute(sql`SELECT ${COLUMNS} ${FROM} WHERE expense.statement_line_id = ${lineId} AND expense.sp_id = ${spId}`);
    const raw = r.rows[0] as Raw | undefined;
    return raw ? toDetail(raw, krDefaults()) : undefined;
  }

  async insert(tx: Tx, scope: Scope, v: ExpenseInsert): Promise<string> {
    const [row] = await tx
      .insert(x)
      .values({ ...v, firmId: scope.firmId, spId: scope.spId, createdBy: scope.actorId, updatedBy: scope.actorId })
      .returning({ id: x.id });
    return row!.id;
  }

  /** Optimistic concurrency (tech spec 02 §2.5): false when the version no longer matches. */
  async update(tx: Tx, scope: Scope, id: string, expectedVersion: number, v: ExpenseUpdate): Promise<boolean> {
    const rows = await tx
      .update(x)
      .set({ ...v, version: sql`${x.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(x.id, id), eq(x.spId, scope.spId), eq(x.version, expectedVersion)))
      .returning({ id: x.id });
    return rows.length === 1;
  }

  /** Links the expense to a bank line, or frees it again (business 12.3.4). */
  async setLine(tx: Tx, scope: Scope, id: string, v: { statementLineId: string | null; source: ExpenseSource; date: string }): Promise<void> {
    await tx.update(x).set({ ...v, version: sql`${x.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId }).where(and(eq(x.id, id), eq(x.spId, scope.spId)));
  }

  async linesWithExpense(tx: Tx, spId: string, statementId: string): Promise<string[]> {
    const r = await tx.execute(sql`SELECT l.id FROM expense e JOIN statement_line l ON l.id = e.statement_line_id WHERE l.statement_id = ${statementId} AND e.sp_id = ${spId}`);
    return (r.rows as { id: string }[]).map((row) => row.id);
  }

  async remove(tx: Tx, spId: string, id: string): Promise<void> {
    await tx.delete(x).where(and(eq(x.id, id), eq(x.spId, spId)));
  }

  /** Storno of a manual expense of a `STANDARD` SP (business 26.6): it keeps its book number and counts nowhere. */
  async storno(tx: Tx, scope: Scope, id: string): Promise<void> {
    await tx
      .update(x)
      .set({ status: 'STORNO', stornoAt: new Date(), supplierInvoiceId: null, version: sql`${x.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(x.id, id), eq(x.spId, scope.spId)));
  }

  /** Tax regime of the SP on a day (the open `sp_regime_period` row that covers it, else the SP's current one). */
  async regimeOn(tx: Tx, spId: string, day: string): Promise<string> {
    const r = await tx.execute(sql`
      SELECT coalesce(
        (SELECT p.tax_regime FROM sp_regime_period p WHERE p.sp_id = ${spId} AND p.valid_from <= ${day}::date AND (p.valid_to IS NULL OR p.valid_to >= ${day}::date)
          ORDER BY p.valid_from DESC LIMIT 1),
        (SELECT s.tax_regime FROM sp s WHERE s.id = ${spId})) AS regime`);
    return String((r.rows[0] as { regime: string | null }).regime ?? 'SMALL_LUMP_SUM');
  }

  /** A supplier invoice of this SP. */
  async supplierInvoiceExists(tx: Tx, spId: string, id: string): Promise<boolean> {
    const r = await tx.execute(sql`SELECT 1 FROM supplier_invoice WHERE id = ${id} AND sp_id = ${spId}`);
    return r.rows.length === 1;
  }

  /** Sets the category of the given expenses, plus (optionally) other EXPENSE-class ones of the same suppliers. Returns ids changed. */
  async categorize(
    tx: Tx, scope: Scope, ids: string[], target: { categoryId: string | null; systemCategory: SystemCategory | null }, similar: boolean,
  ): Promise<string[]> {
    const same = sql`expense.category_id IS NOT DISTINCT FROM ${target.categoryId}::uuid`;
    const sameSys = sql`expense.system_category IS NOT DISTINCT FROM ${target.systemCategory}::text`;
    const similarClause = similar
      ? sql`OR (expense.class = 'EXPENSE' AND ${SUPPLIER_KEY} <> '' AND ${SUPPLIER_KEY} IN (SELECT ${SUPPLIER_KEY_OF('s')} FROM expense s WHERE s.id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})))`
      : sql``;
    const r = await tx.execute(sql`
      UPDATE expense SET category_id = ${target.categoryId}, system_category = ${target.systemCategory}, version = version + 1, updated_at = now(), updated_by = ${scope.actorId}
      WHERE expense.sp_id = ${scope.spId}
        AND (expense.id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) ${similarClause})
        AND NOT (${same} AND ${sameSys})
      RETURNING expense.id`);
    return (r.rows as { id: string }[]).map((row) => row.id);
  }

  /**
   * A category changed on expenses that bank lines made: the EXPENSE rules of those lines remember it (business 12.4.3).
   * The rule is the one that decided the line, or the one its payee has. No rule is created here.
   */
  async teachRules(tx: Tx, scope: Scope, expenseIds: string[], target: { categoryId: string | null; systemCategory: SystemCategory | null }): Promise<void> {
    if (expenseIds.length === 0) return;
    const line = schema.statementLine;
    const rule = schema.matchRule;
    const lines = await tx.select({
      ruleId: line.appliedRuleId, counterpartyAccount: line.counterpartyAccount, counterpartyName: line.counterpartyName, description: line.description,
    }).from(line).innerJoin(x, eq(x.statementLineId, line.id)).where(and(eq(line.spId, scope.spId), eq(x.class, 'EXPENSE'), inArray(x.id, expenseIds)));
    const ids = [...new Set(lines.flatMap((l) => (l.ruleId ? [l.ruleId] : [])))];
    const keys = new Map(lines.flatMap((l) => ruleKeysOf(l).slice(0, 1)).map((k) => [`${k.keyType}|${k.key}`, k]));
    const which = [...(ids.length > 0 ? [inArray(rule.id, ids)] : []), ...[...keys.values()].map((k) => and(eq(rule.keyType, k.keyType), eq(rule.key, k.key)))];
    if (which.length === 0) return;
    await tx.update(rule).set({ ...target, version: sql`${rule.version} + 1`, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(rule.spId, scope.spId), eq(rule.direction, 'OUT'), eq(rule.outcomeClass, 'EXPENSE'), or(...which)));
  }

  /** Other EXPENSE-class expenses of the same supplier that are not yet in the target category. */
  async similarCount(tx: Tx, spId: string, id: string, target: { categoryId: string | null; systemCategory: SystemCategory | null }): Promise<number> {
    const same = sql`expense.category_id IS NOT DISTINCT FROM ${target.categoryId}::uuid`;
    const sameSys = sql`expense.system_category IS NOT DISTINCT FROM ${target.systemCategory}::text`;
    const r = await tx.execute(sql`
      SELECT count(*)::int AS n FROM expense
      WHERE expense.sp_id = ${spId} AND expense.id <> ${id} AND expense.class = 'EXPENSE' AND ${SUPPLIER_KEY} <> ''
        AND ${SUPPLIER_KEY} = (SELECT ${SUPPLIER_KEY_OF('s')} FROM expense s WHERE s.id = ${id} AND s.sp_id = ${spId})
        AND NOT (${same} AND ${sameSys})`);
    return Number((r.rows[0] as { n: number }).n);
  }

  async summary(tx: Tx, spId: string, from: string, to: string): Promise<ExpenseSummary> {
    const where = sql`expense.sp_id = ${spId} AND expense.status = 'ACTIVE' AND expense.date BETWEEN ${from}::date AND ${to}::date`;
    const head = (await tx.execute(sql`
      SELECT count(*)::int AS count, coalesce(sum(amount_bam), 0)::numeric(14,2) AS total,
        count(*) FILTER (WHERE amount_bam IS NULL)::int AS missing,
        count(*) FILTER (WHERE ${UNCATEGORIZED})::int AS unc_count,
        coalesce(sum(amount_bam) FILTER (WHERE ${UNCATEGORIZED}), 0)::numeric(14,2) AS unc_total
      FROM expense WHERE ${where}`)).rows[0] as Raw;
    const by = (await tx.execute(sql`
      SELECT ${CATEGORY_ID} AS category_id, coalesce(sum(amount_bam), 0)::numeric(14,2) AS total, count(*)::int AS count
      FROM expense WHERE ${where} GROUP BY 1 ORDER BY 2 DESC, 1`)).rows as Raw[];
    return {
      from, to, count: Number(head['count']), total: String(head['total']), missing_rate_count: Number(head['missing']),
      uncategorized_count: Number(head['unc_count']), uncategorized_total: String(head['unc_total']),
      by_category: by.map((r) => ({ category_id: str(r['category_id']), total: String(r['total']), count: Number(r['count']) })),
    };
  }

  /** Bank lines that may be this payment: OUT, same amount and currency, within the window, not yet an expense (business 14.3). */
  async linkCandidates(tx: Tx, spId: string, date: string, amount: string, currency: string): Promise<LinkCandidate[]> {
    const r = await tx.execute(sql`
      SELECT l.id, l.posted_at::text AS posted_at, abs(l.amount) AS amount, l.description, l.counterparty_name
      FROM statement_line l JOIN statement s ON s.id = l.statement_id
      WHERE l.sp_id = ${spId} AND l.direction = 'OUT' AND l.amount = -${amount}::numeric AND l.currency = ${currency}
        AND l.resolution <> 'SKIPPED_OVERLAP' AND s.status <> 'DELETED'
        AND l.posted_at BETWEEN (${date}::date - ${LINK_WINDOW_DAYS}::int) AND (${date}::date + ${LINK_WINDOW_DAYS}::int)
        AND NOT EXISTS (SELECT 1 FROM expense e WHERE e.statement_line_id = l.id)
      ORDER BY abs(l.posted_at - ${date}::date), l.id LIMIT 10`);
    return (r.rows as Raw[]).map((row) => ({
      line_id: String(row['id']), posted_at: String(row['posted_at']), amount: String(row['amount']), description: String(row['description']), counterparty: String(row['counterparty_name']),
    }));
  }

  /** An OUT line of this SP that has no expense yet. */
  async freeOutLine(tx: Tx, spId: string, lineId: string) {
    const r = await tx.execute(sql`
      SELECT l.id, l.posted_at::text AS posted_at, abs(l.amount) AS amount, trim(l.currency) AS currency
      FROM statement_line l WHERE l.id = ${lineId} AND l.sp_id = ${spId} AND l.direction = 'OUT'
        AND NOT EXISTS (SELECT 1 FROM expense e WHERE e.statement_line_id = l.id)`);
    const raw = r.rows[0] as Raw | undefined;
    return raw ? { id: String(raw['id']), postedAt: String(raw['posted_at']), amount: String(raw['amount']), currency: String(raw['currency']) as Currency } : undefined;
  }

  // ── categories ─────────────────────────────────────────────────────────────────────────

  /** Creates the firm's business categories on first use. Idempotent and race-safe through the unique seed key. */
  async ensureSeeded(tx: Tx, firmId: string, actorId: string | null): Promise<void> {
    const [seeded] = await tx.select({ id: cat.id }).from(cat).where(and(eq(cat.firmId, firmId), sql`${cat.seedKey} IS NOT NULL`)).limit(1);
    if (seeded) return;
    await tx
      .insert(cat)
      .values(SEED_CATEGORIES.map((c, k) => ({
        firmId, spId: null, nameBa: c.name_ba, nameEn: c.name_en, description: c.description, color: c.color, sortOrder: (k + 1) * 10, seedKey: c.seedKey, createdBy: actorId, updatedBy: actorId,
      })))
      .onConflictDoNothing();
  }

  /** Business categories visible to an SP (firm-wide + its own extras), or all of the firm's when `spId` is null; with usage counts. */
  async categories(tx: Tx, spId: string | null): Promise<ExpenseCategory[]> {
    const visible = spId ? sql`(c.sp_id IS NULL OR c.sp_id = ${spId})` : sql`TRUE`;
    const counts = spId ? sql`e.sp_id = ${spId}` : sql`TRUE`;
    const r = await tx.execute(sql`
      SELECT c.*, (SELECT count(*)::int FROM expense e WHERE e.category_id = c.id AND ${counts}) AS expense_count
      FROM expense_category c WHERE ${visible} ORDER BY c.sort_order, c.created_at, c.id`);
    const business = (r.rows as Raw[]).map((row) => this.toCategory(row, Number(row['expense_count'])));
    const sys = (await tx.execute(sql`
      SELECT system_category AS code, count(*)::int AS n FROM expense WHERE system_category IS NOT NULL AND ${spId ? sql`sp_id = ${spId}` : sql`TRUE`} GROUP BY 1`)).rows as { code: SystemCategory; n: number }[];
    const system = SYSTEM_CATEGORIES.map<ExpenseCategory>((code, k) => ({
      id: code, code, name_ba: '', name_en: '', description: '', color: 'slate', parent_id: null, sp_id: null, sort_order: -100 + k, archived: false, is_other: false,
      expense_count: sys.find((s) => s.code === code)?.n ?? 0, book_column: null, deductible_share: null, version: 1,
    }));
    return [...system, ...business];
  }

  async category(tx: Tx, id: string): Promise<CategoryRow | undefined> {
    const [row] = await tx.select().from(cat).where(eq(cat.id, id));
    return row;
  }

  async categoryView(tx: Tx, id: string, spId: string | null): Promise<ExpenseCategory | undefined> {
    return (await this.categories(tx, spId)).find((c) => c.id === id);
  }

  async maxSort(tx: Tx, firmId: string): Promise<number> {
    const r = await tx.execute(sql`SELECT coalesce(max(sort_order), 0)::int AS n FROM expense_category WHERE firm_id = ${firmId}`);
    return Number((r.rows[0] as { n: number }).n);
  }

  async insertCategory(tx: Tx, firmId: string, actorId: string | null, v: CategoryInsert): Promise<string> {
    const [row] = await tx.insert(cat).values({ ...v, firmId, createdBy: actorId, updatedBy: actorId }).returning({ id: cat.id });
    return row!.id;
  }

  async updateCategory(tx: Tx, actorId: string | null, id: string, expectedVersion: number, v: Partial<typeof cat.$inferInsert>): Promise<boolean> {
    const rows = await tx
      .update(cat)
      .set({ ...v, version: sql`${cat.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(and(eq(cat.id, id), eq(cat.version, expectedVersion)))
      .returning({ id: cat.id });
    return rows.length === 1;
  }

  async childCount(tx: Tx, id: string): Promise<number> {
    const r = await tx.execute(sql`SELECT count(*)::int AS n FROM expense_category WHERE parent_id = ${id} AND archived = false`);
    return Number((r.rows[0] as { n: number }).n);
  }

  /** Moves every expense of one category to another. Returns how many moved. */
  async moveExpenses(tx: Tx, actorId: string | null, from: string, to: string): Promise<number> {
    const rows = await tx
      .update(x)
      .set({ categoryId: to, version: sql`${x.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(eq(x.categoryId, from))
      .returning({ id: x.id });
    // What bank lines and rules remember moves too, the suggestions already waiting on open lines included (business 14.2).
    await tx.update(schema.matchRule).set({ categoryId: to, version: sql`${schema.matchRule.version} + 1`, updatedAt: new Date(), updatedBy: actorId }).where(eq(schema.matchRule.categoryId, from));
    await tx.update(schema.statementLine).set({ categoryId: to }).where(eq(schema.statementLine.categoryId, from));
    await tx.update(schema.statementLine).set({ suggestions: sql`replace(${schema.statementLine.suggestions}::text, ${from}, ${to})::jsonb` })
      .where(sql`${schema.statementLine.suggestions}::text LIKE ${`%${from}%`}`);
    return rows.length;
  }

  async spBelongsToFirm(tx: Tx, firmId: string, spId: string): Promise<boolean> {
    const [row] = await tx.select({ id: schema.sp.id }).from(schema.sp).where(and(eq(schema.sp.id, spId), eq(schema.sp.firmId, firmId)));
    return !!row;
  }

  private toCategory(r: Raw, count: number): ExpenseCategory {
    return {
      id: String(r['id']), code: null, name_ba: String(r['name_ba']), name_en: String(r['name_en']), description: String(r['description']),
      color: r['color'] as CategoryColor, parent_id: str(r['parent_id']), sp_id: str(r['sp_id']), sort_order: Number(r['sort_order']),
      archived: Boolean(r['archived']), is_other: r['seed_key'] === 'OTHER', expense_count: count,
      book_column: str(r['book_column']) as KrColumn | null, deductible_share: share(r['deductible_share']), version: Number(r['version']),
    };
  }
}

/** Same supplier = same text without accents, case and surrounding space. */
const SUPPLIER_KEY_OF = (alias: string) => sql.raw(`f_unaccent(lower(trim(coalesce(${alias}.supplier, ''))))`);
const SUPPLIER_KEY = SUPPLIER_KEY_OF('expense');
