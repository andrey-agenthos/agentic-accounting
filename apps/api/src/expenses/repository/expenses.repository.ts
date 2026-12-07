import { Injectable } from '@nestjs/common';
import { and, eq, sql, queryList, schema, type FieldDef, type ListSpec, type Tx } from '@sp/db';
import {
  LINK_WINDOW_DAYS, SEED_CATEGORIES, SYSTEM_CATEGORIES,
  type CategoryColor, type Currency, type ExpenseCategory, type ExpenseClass, type ExpenseDetail, type ExpenseRow, type ExpenseSource, type ExpenseSummary,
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
  expense.notes, expense.supplier_document_id, expense.obligation_ids, expense.created_at`;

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
    version: Number(r['version']),
  };
}
const toDetail = (r: Raw): ExpenseDetail => ({
  ...toRow(r),
  notes: str(r['notes']),
  supplier_document_id: str(r['supplier_document_id']),
  obligation_ids: (r['obligation_ids'] as string[] | null) ?? [],
  created_at: r['created_at'] instanceof Date ? r['created_at'].toISOString() : String(r['created_at']),
});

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
  notes: string | null;
};
export type ExpenseUpdate = Partial<Pick<ExpenseInsert, 'date' | 'title' | 'amount' | 'currency' | 'amountBam' | 'categoryId' | 'systemCategory' | 'supplier' | 'notes'>>;
type Scope = { firmId: string; spId: string; actorId: string | null };

export type CategoryInsert = {
  nameBa: string; nameEn: string; description: string; color: CategoryColor; parentId: string | null; spId: string | null; sortOrder: number;
};
type CategoryRow = typeof cat.$inferSelect;

/** The only place that touches the expense tables (tech spec 02 §2.1). Tenant isolation is RLS; the SP is explicit. */
@Injectable()
export class ExpensesRepository {
  list(tx: Tx, spId: string, input: ListInput): Promise<ListOutput<ExpenseRow>> {
    return queryList(tx, EXPENSE_LIST, input, { select: COLUMNS, from: FROM, where: sql`expense.sp_id = ${spId}`, mapRow: toRow });
  }

  async find(tx: Tx, spId: string, id: string): Promise<ExpenseDetail | undefined> {
    const r = await tx.execute(sql`SELECT ${COLUMNS} ${FROM} WHERE expense.id = ${id} AND expense.sp_id = ${spId}`);
    const raw = r.rows[0] as Raw | undefined;
    return raw ? toDetail(raw) : undefined;
  }

  async findByLine(tx: Tx, spId: string, lineId: string): Promise<ExpenseDetail | undefined> {
    const r = await tx.execute(sql`SELECT ${COLUMNS} ${FROM} WHERE expense.statement_line_id = ${lineId} AND expense.sp_id = ${spId}`);
    const raw = r.rows[0] as Raw | undefined;
    return raw ? toDetail(raw) : undefined;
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

  async remove(tx: Tx, spId: string, id: string): Promise<void> {
    await tx.delete(x).where(and(eq(x.id, id), eq(x.spId, spId)));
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
    const where = sql`expense.sp_id = ${spId} AND expense.date BETWEEN ${from}::date AND ${to}::date`;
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
      expense_count: sys.find((s) => s.code === code)?.n ?? 0, version: 1,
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
      archived: Boolean(r['archived']), is_other: r['seed_key'] === 'OTHER', expense_count: count, version: Number(r['version']),
    };
  }
}

/** Same supplier = same text without accents, case and surrounding space. */
const SUPPLIER_KEY_OF = (alias: string) => sql.raw(`f_unaccent(lower(trim(coalesce(${alias}.supplier, ''))))`);
const SUPPLIER_KEY = SUPPLIER_KEY_OF('expense');
