import { describe, expect, it } from 'vitest';
import { toListState, toSearchPatch, validateListSearch } from './list-search';

describe('validateListSearch', () => {
  it('drops empty and unknown values so the URL stays short', () => {
    expect(validateListSearch({ q: '', sort: '', foo: 'x' })).toEqual({
      q: undefined, sort: undefined, filter: undefined, match: undefined, tab: undefined, item: undefined, new: undefined, edit: undefined, step: undefined,
    });
  });

  it.each([true, 'true', 1, '1'])('treats ?new=%s as an open create dialog', (v) => {
    expect(validateListSearch({ new: v }).new).toBe(true);
  });

  it.each([false, 'no', 0, '0', undefined])('does not open the dialog for new=%s', (v) => {
    expect(validateListSearch({ new: v }).new).toBeUndefined();
  });

  it('keeps tab, item, edit and a 1..9 step only', () => {
    expect(validateListSearch({ tab: 'overdue', item: 'a1', edit: 'b2', step: '3' })).toMatchObject({ tab: 'overdue', item: 'a1', edit: 'b2', step: 3 });
    expect(validateListSearch({ step: 0 }).step).toBeUndefined();
    expect(validateListSearch({ step: 10 }).step).toBeUndefined();
    expect(validateListSearch({ step: 'x' }).step).toBeUndefined();
  });

  it('only accepts match=any', () => {
    expect(validateListSearch({ match: 'any' }).match).toBe('any');
    expect(validateListSearch({ match: 'all' }).match).toBeUndefined();
  });
});

describe('toListState and toSearchPatch', () => {
  it('decodes the sort string', () => {
    expect(toListState({ sort: 'issued_at:desc,number' }).sort).toEqual([
      { field: 'issued_at', direction: 'desc' },
      { field: 'number', direction: 'asc' },
    ]);
  });

  it('defaults to an empty, match-all state', () => {
    expect(toListState({})).toEqual({ q: '', sort: [], chips: [], match: 'all', tab: undefined });
  });

  it('round-trips sort, query and tab through the URL patch', () => {
    const patch = toSearchPatch({ q: 'acme', sort: [{ field: 'total', direction: 'desc' }], tab: 'paid', match: 'any' });
    expect(patch).toEqual({ q: 'acme', sort: 'total:desc', tab: 'paid', match: 'any' });
    expect(toListState(patch)).toMatchObject({ q: 'acme', sort: [{ field: 'total', direction: 'desc' }], tab: 'paid', match: 'any' });
  });

  it('clears keys with empty values and leaves untouched keys out', () => {
    expect(toSearchPatch({ q: '', sort: [], chips: [], match: 'all' })).toEqual({ q: undefined, sort: undefined, filter: undefined, match: undefined });
    expect(toSearchPatch({ q: 'x' })).toEqual({ q: 'x' });
  });
});

describe('numeric search text from the URL', () => {
  it('keeps a query the router parsed to a number', () => {
    expect(validateListSearch({ q: 19468.71 }).q).toBe('19468.71');
    expect(validateListSearch({ q: 4400000000001 }).q).toBe('4400000000001');
  });
});
