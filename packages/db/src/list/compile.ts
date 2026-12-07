import { sql, type SQL } from 'drizzle-orm';
import {
  AppError, SORT_MAX_KEYS,
  type AggregateFn, type Comparison, type ComparisonOp, type FilterAst, type ListFieldType, type ListInput, type ListOutput, type Scalar, type SortKey,
} from '@sp/contracts';
import type { Tx } from '../database';

/**
 * The shared list compiler (tech spec 02 §2.6, 08 §8.4): a validated filter AST, search, sort, keyset cursor, total
 * and aggregates compiled to parameterized SQL. Values are always bound parameters; field names come only from the
 * list's allowlist. No list writes its own filter code.
 */
export type PgType = 'text' | 'numeric' | 'date' | 'boolean' | 'integer';

export type FieldDef = {
  type: ListFieldType;
  pgType: PgType;
  /** Expression used by filters and aggregates. */
  expr: SQL;
  /** Never-null expression used by ORDER BY and the cursor; defaults to `expr`. */
  sortExpr?: SQL;
  /** Money fields aggregate per currency. */
  currency?: SQL;
  sortable?: boolean;
  filterable?: boolean;
};

export type ListSpec = {
  fields: Record<string, FieldDef>;
  /** Case- and accent-insensitive search over the list's searchable columns. */
  searchExpr?: SQL;
  /** Unique, stable id column: the final sort tiebreaker. */
  idExpr: SQL;
  defaultSort: SortKey[];
};

const TEXT_OPS: ComparisonOp[] = ['eq', 'neq', 'in', 'nin', 'contains', 'starts', 'is_null', 'is_not_null'];
const ORDERED_OPS: ComparisonOp[] = ['eq', 'neq', 'in', 'nin', 'gt', 'gte', 'lt', 'lte', 'between', 'is_null', 'is_not_null'];
const BOOL_OPS: ComparisonOp[] = ['eq', 'neq', 'is_null', 'is_not_null'];
const OPS_OF: Record<ListFieldType, ComparisonOp[]> = {
  text: TEXT_OPS, enum: TEXT_OPS, number: ORDERED_OPS, money: ORDERED_OPS, date: ORDERED_OPS, boolean: BOOL_OPS,
};

const invalid = (why: string): never => {
  throw new AppError('VALIDATION_FAILED', { reason: why });
};

const escapeLike = (v: string) => v.replace(/[\\%_]/g, '\\$&');

function coerce(def: FieldDef, value: Scalar): string | number | boolean {
  if (value === null) return invalid('null value');
  switch (def.pgType) {
    case 'numeric':
    case 'integer':
      if ((typeof value === 'string' && !/^-?\d+(\.\d+)?$/.test(value)) || typeof value === 'boolean') return invalid('number expected');
      return String(value);
    case 'date':
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return invalid('date expected');
      return value;
    case 'boolean':
      if (typeof value !== 'boolean') return invalid('boolean expected');
      return value;
    default:
      return String(value);
  }
}

const cast = (def: FieldDef, value: Scalar): SQL => sql`${coerce(def, value)}::${sql.raw(def.pgType)}`;

function compileComparison(spec: ListSpec, field: string, op: ComparisonOp, raw: Scalar | Scalar[]): SQL {
  const def = spec.fields[field];
  if (!def?.filterable) return invalid(`field ${field} is not filterable`);
  if (!OPS_OF[def.type].includes(op)) return invalid(`operator ${op} on ${field}`);
  const e = def.expr;
  const one = (): Scalar => (Array.isArray(raw) ? invalid('scalar expected') : raw);
  const many = (): Scalar[] => (Array.isArray(raw) && raw.length > 0 && raw.length <= 100 ? raw : invalid('list expected'));
  switch (op) {
    case 'eq': return sql`${e} = ${cast(def, one())}`;
    case 'neq': return sql`${e} IS DISTINCT FROM ${cast(def, one())}`;
    case 'in': return sql`${e} IN (${sql.join(many().map((v) => cast(def, v)), sql`, `)})`;
    case 'nin': return sql`(${e} IS NULL OR ${e} NOT IN (${sql.join(many().map((v) => cast(def, v)), sql`, `)}))`;
    case 'contains': return sql`f_unaccent(lower(${e})) LIKE '%' || f_unaccent(lower(${escapeLike(String(one()))})) || '%'`;
    case 'starts': return sql`f_unaccent(lower(${e})) LIKE f_unaccent(lower(${escapeLike(String(one()))})) || '%'`;
    case 'gt': return sql`${e} > ${cast(def, one())}`;
    case 'gte': return sql`${e} >= ${cast(def, one())}`;
    case 'lt': return sql`${e} < ${cast(def, one())}`;
    case 'lte': return sql`${e} <= ${cast(def, one())}`;
    case 'between': {
      const [a, b] = Array.isArray(raw) && raw.length === 2 ? raw : invalid('two values expected');
      return sql`${e} BETWEEN ${cast(def, a as Scalar)} AND ${cast(def, b as Scalar)}`;
    }
    case 'is_null': return sql`${e} IS NULL`;
    case 'is_not_null': return sql`${e} IS NOT NULL`;
  }
}

function compileFilter(spec: ListSpec, ast: FilterAst | undefined): SQL | undefined {
  if (!ast || ast.and.length === 0) return undefined;
  const comparison = (c: Comparison): SQL => {
    const parts: SQL[] = [];
    for (const [field, ops] of Object.entries(c)) {
      for (const [op, value] of Object.entries(ops)) parts.push(compileComparison(spec, field, op as ComparisonOp, value as Scalar | Scalar[]));
    }
    return parts.length === 0 ? sql`TRUE` : sql`(${sql.join(parts, sql` AND `)})`;
  };
  const isAnyGroup = (x: unknown): x is { any: Comparison[] } => Array.isArray((x as { any?: unknown }).any);
  const parts = ast.and.map((item) => (isAnyGroup(item) ? sql`(${sql.join(item.any.map(comparison), sql` OR `)})` : comparison(item as Comparison)));
  return sql.join(parts, sql` AND `);
}

type Cursor = { s: string[]; k: (string | null)[]; id: string };
const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');
function decodeCursor(text: string, signature: string[]): Cursor {
  try {
    const c = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as Cursor;
    if (!Array.isArray(c.k) || !Array.isArray(c.s) || typeof c.id !== 'string' || c.s.join('|') !== signature.join('|')) return invalid('cursor');
    return c;
  } catch {
    return invalid('cursor');
  }
}

export type QueryListOptions<Row> = {
  /** `SELECT` list, without the keyword. The compiler appends the cursor columns. */
  select: SQL;
  from: SQL;
  /** Always-on predicate (soft delete, tab scope). Tenant isolation is RLS, never this. */
  where?: SQL | undefined;
  mapRow: (raw: Record<string, unknown>) => Row;
};

export async function queryList<Row>(tx: Tx, spec: ListSpec, input: ListInput, opts: QueryListOptions<Row>): Promise<ListOutput<Row>> {
  const sort = (input.sort && input.sort.length > 0 ? input.sort : spec.defaultSort).slice(0, SORT_MAX_KEYS);
  const sortDefs = sort.map((s) => {
    const def = spec.fields[s.field];
    if (!def?.sortable) return invalid(`field ${s.field} is not sortable`);
    return { ...s, def: def as FieldDef, expr: def.sortExpr ?? def.expr };
  });
  const signature = sort.map((s) => `${s.field}:${s.direction}`);

  const base: SQL[] = [];
  if (opts.where) base.push(opts.where);
  const filter = compileFilter(spec, input.filter);
  if (filter) base.push(filter);
  const term = input.search?.trim();
  if (term && spec.searchExpr) base.push(sql`${spec.searchExpr} LIKE '%' || f_unaccent(lower(${escapeLike(term)})) || '%'`);
  const whereBase = base.length > 0 ? sql`WHERE ${sql.join(base, sql` AND `)}` : sql``;

  const page = [...base];
  if (input.after) {
    const cur = decodeCursor(input.after, signature);
    // Keyset: (k1,k2,...,id) is after the cursor row for mixed directions, expanded as an OR of prefixes.
    const alternatives: SQL[] = [];
    for (let i = 0; i <= sortDefs.length; i++) {
      const eq = sortDefs.slice(0, i).map((d, j) => sql`${d.expr} = ${cur.k[j] as string}::${sql.raw(d.def.pgType)}`);
      const last =
        i < sortDefs.length
          ? (() => {
              const d = sortDefs[i]!;
              return sql`${d.expr} ${sql.raw(d.direction === 'asc' ? '>' : '<')} ${cur.k[i] as string}::${sql.raw(d.def.pgType)}`;
            })()
          : sql`${spec.idExpr} > ${cur.id}::uuid`;
      alternatives.push(sql`(${sql.join([...eq, last], sql` AND `)})`);
    }
    page.push(sql`(${sql.join(alternatives, sql` OR `)})`);
  }
  const wherePage = page.length > 0 ? sql`WHERE ${sql.join(page, sql` AND `)}` : sql``;

  const cursorCols = sortDefs.map((d, i) => sql`(${d.expr})::text AS ${sql.identifier(`__s${i}`)}`);
  const orderBy = sql.join(
    [...sortDefs.map((d) => sql`${d.expr} ${sql.raw(d.direction)}`), sql`${spec.idExpr} asc`],
    sql`, `,
  );
  const limit = input.first;
  const rows = (
    await tx.execute(sql`SELECT ${opts.select}, ${sql.join(cursorCols, sql`, `)}, (${spec.idExpr})::text AS "__id"
      ${opts.from} ${wherePage} ORDER BY ${orderBy} LIMIT ${limit + 1}`)
  ).rows as Record<string, unknown>[];

  const hasNext = rows.length > limit;
  const slice = hasNext ? rows.slice(0, limit) : rows;
  const lastRow = slice.at(-1);
  const out: ListOutput<Row> = {
    items: slice.map(opts.mapRow),
    page_info: {
      has_next: hasNext,
      end_cursor:
        hasNext && lastRow
          ? encodeCursor({ s: signature, k: sortDefs.map((_, i) => (lastRow[`__s${i}`] as string | null) ?? null), id: String(lastRow['__id']) })
          : null,
    },
  };

  if (input.include_total) {
    const r = await tx.execute(sql`SELECT count(*)::int AS n ${opts.from} ${whereBase}`);
    out.total = Number((r.rows[0] as { n: number }).n);
  }
  if (input.aggregates && Object.keys(input.aggregates).length > 0) {
    out.aggregates = await compileAggregates(tx, spec, input.aggregates, opts.from, whereBase);
  }
  return out;
}

const AGG_ALLOWED: Record<AggregateFn, ListFieldType[]> = {
  sum: ['number', 'money'],
  avg: ['number', 'money'],
  count: ['text', 'enum', 'number', 'money', 'date', 'boolean'],
  min: ['number', 'money', 'date'],
  max: ['number', 'money', 'date'],
};

/** Over ALL rows matching filter and search, not the loaded page (tech spec 07 §7.8). Money aggregates are per currency. */
async function compileAggregates(
  tx: Tx, spec: ListSpec, aggregates: Record<string, AggregateFn>, from: SQL, where: SQL,
): Promise<NonNullable<ListOutput<unknown>['aggregates']>> {
  const result: NonNullable<ListOutput<unknown>['aggregates']> = {};
  for (const [key, fn] of Object.entries(aggregates)) {
    const def = spec.fields[key];
    if (!def || !AGG_ALLOWED[fn].includes(def.type)) return invalid(`aggregate ${fn} on ${key}`);
    const call = sql`${sql.raw(fn)}(${def.expr})`;
    if (def.type === 'money' && def.currency) {
      const r = await tx.execute(sql`SELECT ${def.currency} AS c, (${call})::text AS v ${from} ${where} GROUP BY 1`);
      result[key] = Object.fromEntries((r.rows as { c: string; v: string | null }[]).filter((x) => x.v !== null).map((x) => [x.c, x.v as string]));
    } else {
      const r = await tx.execute(sql`SELECT (${call})::text AS v ${from} ${where}`);
      result[key] = (r.rows[0] as { v: string | null }).v ?? '0';
    }
  }
  return result;
}
