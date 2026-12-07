import type { AggregateFn, Comparison, FilterAst, ListInput, ListOutput, Scalar } from '@sp/contracts';
import { addMoney, money } from '@sp/domain';
import Decimal from 'decimal.js';

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replaceAll('đ', 'd');

type Opts<Row> = {
  /** Text the free-text search looks at. */
  search: (row: Row) => string;
  /** Fields compared as numbers (money strings, counts). */
  numeric?: readonly string[];
  /** Money fields: aggregated as decimal sums per currency. */
  moneyKeys?: readonly string[];
};

function get(row: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((a, p) => (a && typeof a === 'object' ? (a as Record<string, unknown>)[p] : undefined), row);
}

function cmp(a: unknown, b: unknown, numeric: boolean): number {
  if (numeric) return new Decimal(String(a ?? 0)).comparedTo(String(b ?? 0));
  return String(a ?? '').localeCompare(String(b ?? ''), 'bs');
}

function matchOne(value: unknown, op: string, arg: Scalar | Scalar[] | undefined, numeric: boolean): boolean {
  const list = Array.isArray(arg) ? arg : arg === undefined ? [] : [arg];
  switch (op) {
    case 'eq': return String(value) === String(list[0]);
    case 'neq': return String(value) !== String(list[0]);
    case 'in': return list.map(String).includes(String(value));
    case 'nin': return !list.map(String).includes(String(value));
    case 'contains': return fold(String(value ?? '')).includes(fold(String(list[0] ?? '')));
    case 'starts': return fold(String(value ?? '')).startsWith(fold(String(list[0] ?? '')));
    case 'gt': return cmp(value, list[0], numeric) > 0;
    case 'gte': return cmp(value, list[0], numeric) >= 0;
    case 'lt': return cmp(value, list[0], numeric) < 0;
    case 'lte': return cmp(value, list[0], numeric) <= 0;
    case 'between': {
      const [lo, hi] = list;
      return (lo === '' || lo === undefined || cmp(value, lo, numeric) >= 0) && (hi === '' || hi === undefined || cmp(value, hi, numeric) <= 0);
    }
    case 'is_null': return value === null || value === undefined;
    case 'is_not_null': return value !== null && value !== undefined;
    default: return false;
  }
}

function evalComparison<Row>(row: Row, c: Comparison, numeric: ReadonlySet<string>): boolean {
  return Object.entries(c).every(([field, ops]) =>
    Object.entries(ops).every(([op, arg]) => matchOne(get(row, field), op, arg as Scalar | Scalar[] | undefined, numeric.has(field))),
  );
}

function evalAst<Row>(row: Row, ast: FilterAst, numeric: ReadonlySet<string>): boolean {
  return ast.and.every((node) =>
    'any' in node && Array.isArray((node as { any: Comparison[] }).any)
      ? (node as { any: Comparison[] }).any.some((c) => evalComparison(row, c, numeric))
      : evalComparison(row, node as Comparison, numeric),
  );
}

function aggregate<Row extends { id: string }>(rows: readonly Row[], key: string, fn: AggregateFn, moneyKeys: ReadonlySet<string>) {
  if (fn === 'count') return String(rows.length);
  if (moneyKeys.has(key)) {
    const byCurrency: Record<string, string[]> = {};
    for (const r of rows) {
      const cur = String((r as Record<string, unknown>)['currency'] ?? 'BAM');
      (byCurrency[cur] ??= []).push(String(get(r, key) ?? '0'));
    }
    return Object.fromEntries(
      Object.entries(byCurrency).map(([cur, vals]) => [
        cur,
        fn === 'avg' ? money(new Decimal(addMoney(...vals)).div(vals.length || 1)) : addMoney(...vals),
      ]),
    );
  }
  const nums = rows.map((r) => Number(get(r, key) ?? 0));
  const sum = nums.reduce((a, b) => a + b, 0);
  return String(fn === 'avg' ? Math.round(sum / (nums.length || 1)) : fn === 'min' ? Math.min(...nums) : fn === 'max' ? Math.max(...nums) : sum);
}

/** Implements the list contract of tech spec 02 §2.6 in memory: filter AST, search, multi-sort, cursor, total, aggregates. */
export function runList<Row extends { id: string }>(all: readonly Row[], input: ListInput, opts: Opts<Row>): ListOutput<Row> {
  const numeric = new Set(opts.numeric ?? []);
  const moneyKeys = new Set(opts.moneyKeys ?? []);
  let rows = all.slice();
  if (input.filter) rows = rows.filter((r) => evalAst(r, input.filter!, numeric));
  if (input.search) {
    const needle = fold(input.search);
    rows = rows.filter((r) => fold(opts.search(r)).includes(needle));
  }
  const sort = input.sort ?? [];
  if (sort.length > 0) {
    rows.sort((a, b) => {
      for (const s of sort) {
        const d = cmp(get(a, s.field), get(b, s.field), numeric.has(s.field));
        if (d !== 0) return s.direction === 'asc' ? d : -d;
      }
      return a.id.localeCompare(b.id);
    });
  }
  const offset = input.after ? Number(atob(input.after)) : 0;
  const items = rows.slice(offset, offset + input.first);
  const next = offset + input.first;
  const out: ListOutput<Row> = {
    items,
    page_info: { end_cursor: next < rows.length ? btoa(String(next)) : null, has_next: next < rows.length },
  };
  if (input.include_total) out.total = rows.length;
  if (input.aggregates) {
    out.aggregates = Object.fromEntries(Object.entries(input.aggregates).map(([k, fn]) => [k, aggregate(rows, k, fn, moneyKeys)])) as NonNullable<ListOutput<Row>['aggregates']>;
  }
  return out;
}
