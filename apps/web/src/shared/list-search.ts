import { decodeChips, encodeChips, type MatchMode, type SortKey } from '@sp/contracts';
import type { ListState } from '@sp/ui';

/** URL search params shared by every list route (tech spec 08 §8.5). All optional: the URL stays short. */
export type ListSearch = {
  q?: string | undefined;
  sort?: string | undefined;
  filter?: string | undefined;
  match?: 'any' | undefined;
  tab?: string | undefined;
  item?: string | undefined;
  new?: boolean | undefined;
  edit?: string | undefined;
  /** Wizard step of `?new` / `?edit` dialogs. */
  step?: number | undefined;
  /** Upload dialog of a list that also has a `?new` form (invoices). */
  upload?: boolean | undefined;
  /** Open uploaded document of such a list, in its review drawer. */
  document?: string | undefined;
};

const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : undefined);
/** Free text: the router turns `?q=1234.56` into a number, which is still the text the user searched for. */
const text = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : str(v));

/** The router parses `?new=1` to the number 1 and `?new=true` to a boolean; both open the dialog. */
const flag = (v: unknown) => (v === true || v === 'true' || v === 1 || v === '1' ? true : undefined);

export function validateListSearch(raw: Record<string, unknown>): ListSearch {
  return {
    q: text(raw['q']),
    sort: str(raw['sort']),
    filter: str(raw['filter']),
    match: raw['match'] === 'any' ? 'any' : undefined,
    tab: str(raw['tab']),
    item: str(raw['item']),
    new: flag(raw['new']),
    edit: str(raw['edit']),
    step: Number.isInteger(Number(raw['step'])) && Number(raw['step']) >= 1 && Number(raw['step']) <= 9 ? Number(raw['step']) : undefined,
    upload: flag(raw['upload']),
    document: str(raw['document']),
  };
}

const encodeSort = (s: readonly SortKey[]) => (s.length ? s.map((k) => `${k.field}:${k.direction}`).join(',') : undefined);
const decodeSort = (v: string | undefined): SortKey[] =>
  (v ?? '')
    .split(',')
    .filter(Boolean)
    .map((p) => {
      const [field = '', dir] = p.split(':');
      return { field, direction: dir === 'desc' ? 'desc' : 'asc' } satisfies SortKey;
    });

export function toListState(s: ListSearch): ListState {
  return {
    q: s.q ?? '',
    sort: decodeSort(s.sort),
    chips: s.filter ? decodeChips(s.filter) : [],
    match: (s.match === 'any' ? 'any' : 'all') satisfies MatchMode,
    tab: s.tab,
  };
}

export function toSearchPatch(patch: Partial<ListState>): Partial<ListSearch> {
  const out: Partial<ListSearch> = {};
  if ('q' in patch) out.q = patch.q || undefined;
  if ('sort' in patch) out.sort = encodeSort(patch.sort ?? []);
  if ('chips' in patch) out.filter = patch.chips && patch.chips.length ? encodeChips([...patch.chips]) : undefined;
  if ('match' in patch) out.match = patch.match === 'any' ? 'any' : undefined;
  if ('tab' in patch) out.tab = patch.tab;
  return out;
}
