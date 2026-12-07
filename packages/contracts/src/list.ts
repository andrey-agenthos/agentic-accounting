import { z } from 'zod';
import { FilterAstSchema, type FilterAst } from './filter';

export const SortKeySchema = z.object({ field: z.string(), direction: z.enum(['asc', 'desc']) });
export type SortKey = z.infer<typeof SortKeySchema>;

export type AggregateFn = 'sum' | 'count' | 'avg' | 'min' | 'max';

/** Input shared by every list operation (tech spec 02 §2.6). */
export type ListInput = {
  first: number;
  after?: string;
  sort?: SortKey[];
  filter?: FilterAst;
  search?: string;
  include_total?: boolean;
  /** Aggregates over ALL rows matching filter and search, by column key. */
  aggregates?: Record<string, AggregateFn>;
};

export type ListOutput<Row> = {
  items: Row[];
  page_info: { end_cursor: string | null; has_next: boolean };
  total?: number;
  /** Per column key; money aggregates are per currency. */
  aggregates?: Record<string, string | Record<string, string>>;
};

export const SORT_MAX_KEYS = 3;

export const AggregateFnSchema = z.enum(['sum', 'count', 'avg', 'min', 'max']);

export const ListInputSchema = z.object({
  first: z.number().int().min(1).max(200).default(50),
  after: z.string().max(2000).optional(),
  sort: z.array(SortKeySchema).max(SORT_MAX_KEYS).optional(),
  filter: FilterAstSchema.optional(),
  search: z.string().trim().max(200).optional(),
  include_total: z.boolean().optional(),
  aggregates: z.record(z.string(), AggregateFnSchema).optional(),
});

export const listOutputSchema = <Row extends z.ZodType>(row: Row) =>
  z.object({
    items: z.array(row),
    page_info: z.object({ end_cursor: z.string().nullable(), has_next: z.boolean() }),
    total: z.number().int().optional(),
    aggregates: z.record(z.string(), z.union([z.string(), z.record(z.string(), z.string())])).optional(),
  });

/** What a list exposes to the compiler and to the grid: the allowlist of fields (tech spec 02 §2.6). */
export type ListFieldType = 'text' | 'number' | 'money' | 'date' | 'enum' | 'boolean';
export type ListFieldSpec = { type: ListFieldType; sortable?: boolean; filterable?: boolean };
