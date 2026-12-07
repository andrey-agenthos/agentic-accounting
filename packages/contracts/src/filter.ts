import { z } from 'zod';

/** Operators shared by the web filter builder and the server compiler (tech spec 08 §8.3). */
export const COMPARISON_OPS = [
  'eq', 'neq', 'in', 'nin', 'contains', 'starts', 'gt', 'gte', 'lt', 'lte', 'between', 'is_null', 'is_not_null',
] as const;
export type ComparisonOp = (typeof COMPARISON_OPS)[number];

export const ScalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type Scalar = z.infer<typeof ScalarSchema>;

/** One filter chip (tech spec 08 §8.1). Chips are ANDed unless the list is in "match any" mode. */
export const FilterChipSchema = z.object({
  field: z.string().min(1),
  op: z.enum(COMPARISON_OPS),
  value: z.union([ScalarSchema, z.array(ScalarSchema)]),
});
export type FilterChip = z.infer<typeof FilterChipSchema>;

/** `{ field: { op: value } }` comparisons combined by `and` or one `any` group (08 §8.4). */
export type Comparison = Record<string, Partial<Record<ComparisonOp, Scalar | Scalar[]>>>;
/** `and` of comparisons and at most one `any` group (depth <= 2). */
export type FilterAst = { and: (Comparison | { any: Comparison[] })[] };

export type MatchMode = 'all' | 'any';

const ComparisonSchema = z.record(z.string(), z.partialRecord(z.enum(COMPARISON_OPS), z.union([ScalarSchema, z.array(ScalarSchema)])));
/** Server-side validation of the AST; field names and operators are checked again against the list's allowlist. */
export const FilterAstSchema = z.object({
  and: z.array(z.union([ComparisonSchema, z.object({ any: z.array(ComparisonSchema).max(20) })])).max(30),
});

const toComparison = (c: FilterChip): Comparison => ({ [c.field]: { [c.op]: c.value } });

/**
 * User chips are ANDed, or ORed as one `any` group in "match any" mode. `fixed` chips (a status tab,
 * a built-in scope) are always ANDed on top.
 */
export function chipsToAst(
  chips: readonly FilterChip[],
  match: MatchMode = 'all',
  fixed: readonly FilterChip[] = [],
): FilterAst | undefined {
  const and: FilterAst['and'] = fixed.map(toComparison);
  if (chips.length > 0) {
    if (match === 'any' && chips.length > 1) and.push({ any: chips.map(toComparison) });
    else and.push(...chips.map(toComparison));
  }
  return and.length === 0 ? undefined : { and };
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64Url(text: string): string {
  const padded = text.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  return new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)));
}

export function encodeChips(chips: readonly FilterChip[]): string | undefined {
  return chips.length === 0 ? undefined : toBase64Url(JSON.stringify(chips));
}

/** A damaged `?filter=` yields no chips, never an error (08 §8.5). */
export function decodeChips(text: string | undefined): FilterChip[] {
  if (!text) return [];
  try {
    const parsed = z.array(FilterChipSchema).safeParse(JSON.parse(fromBase64Url(text)));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}
