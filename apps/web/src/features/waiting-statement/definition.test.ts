import { OVERVIEW_LIST_FIELDS, type ListFieldSpec } from '@sp/contracts';
import { ba, en } from '@sp/messages/catalogs';
import { describe, expect, it } from 'vitest';
import { WAITING_STATEMENT_FILTER, waitingStatementList as list } from './definition';

const fields: Record<string, ListFieldSpec> = OVERVIEW_LIST_FIELDS;

describe('"Čeka izvod" (business R-30.13)', () => {
  it('sorts by the expected day, then the name, and has no bulk action', () => {
    expect(list.defaultSort).toEqual([{ field: 'statement_expected_until', direction: 'asc' }, { field: 'name', direction: 'asc' }]);
    expect(list.columns.map((c) => c.key)).toEqual(['statement_expected_until', 'name', 'month_label', 'statements_through']);
    expect(list.bulkActions).toBeUndefined();
  });

  it('sorts and filters only by fields the server knows', () => {
    for (const c of list.columns.filter((x) => x.sortable)) expect(fields[c.key]?.sortable, c.key).toBe(true);
    for (const f of list.filterFields) expect(fields[f.key]?.filterable, f.key).toBe(true);
    for (const cond of WAITING_STATEMENT_FILTER.and) for (const k of Object.keys(cond)) expect(fields[k]?.filterable, k).toBe(true);
  });

  it('shows the expected day as a plain date, never a pill', () => {
    expect(list.columns[0]).toMatchObject({ type: 'date' });
    expect(list.columns[0]!.render).toBeUndefined();
  });

  it('uses the names of the spec', () => {
    expect([ba['nav.open_work'], ba['nav.waiting_statement'], ba['waiting_statement.title'], ba['waiting_statement.empty_title']]).toEqual(['Otvoreno', 'Čeka izvod', 'Čeka izvod', 'Nijedan izvod nije na čekanju']);
    for (const k of Object.keys(ba).filter((x) => x.startsWith('waiting_statement.'))) expect(k in en, k).toBe(true);
  });
});
