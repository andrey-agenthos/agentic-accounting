import { OVERVIEW_LIST_FIELDS, type ActionItemsSummary, type ListFieldSpec } from '@sp/contracts';
import { ba } from '@sp/messages/catalogs';
import { describe, expect, it } from 'vitest';
import { attentionLineList, moduleTabs, OWN_LINES_FILTER } from '../attention/definition';
import { WAITING_LINES_FILTER, WAITING_PAYMENTS_FILTER, waitingLineList, waitingPaymentList as list, waitingTab } from './definition';

const fields: Record<string, ListFieldSpec> = OVERVIEW_LIST_FIELDS;

describe('"Čeka preduzetnika" (business 30.5)', () => {
  it('opens the first tab with rows, or the one in the URL', () => {
    expect(waitingTab(undefined, { payments: 2, lines: 1 })).toBe('payments');
    expect(waitingTab(undefined, { payments: 0, lines: 1 })).toBe('lines');
    expect(waitingTab(undefined, { payments: 0, lines: 0 })).toBe('payments');
    expect(waitingTab('lines', { payments: 2, lines: 0 })).toBe('lines');
    expect(waitingTab('month', { payments: 0, lines: 3 })).toBe('lines');
  });

  it('lists the payments with plain dates and without an action (R-30.14)', () => {
    expect(list.columns.map((c) => [c.key, c.type])).toEqual([['pay_due', 'date'], ['total_due', 'money'], ['name', 'text'], ['email_sent_at', 'date']]);
    expect(list.bulkActions).toBeUndefined();
    for (const c of list.columns) expect(fields[c.key]?.sortable, c.key).toBe(true);
    for (const f of list.filterFields) expect(fields[f.key]?.filterable, f.key).toBe(true);
    for (const cond of WAITING_PAYMENTS_FILTER.and) for (const k of Object.keys(cond)) expect(fields[k]?.filterable, k).toBe(true);
  });

  it('splits the open lines between the two pages by queue (R-30.15)', () => {
    expect(OWN_LINES_FILTER).toEqual({ and: [{ queue: { in: ['NEEDS_REVIEW'] } }] });
    expect(WAITING_LINES_FILTER).toEqual({ and: [{ queue: { in: ['WAITING_SP'] } }] });
    for (const l of [attentionLineList, waitingLineList]) {
      expect(l.builtinViews).toEqual([]);
      expect(l.statusTabs).toBeUndefined();
      expect(l.filterFields.map((f) => f.key)).not.toContain('queue');
    }
    expect(attentionLineList.tableKey).not.toBe(waitingLineList.tableKey);
  });

  it('does not keep the tabs of "Čeka vas" open for forwarded lines alone (R-30.15)', () => {
    const summary: ActionItemsSummary = { groups: [], total: 0, waiting_others: 3, month: null };
    expect(moduleTabs(summary)).toEqual([]);
  });

  it('has the final name', () => {
    expect([ba['nav.waiting_entrepreneur'], ba['waiting_entrepreneur.title']]).toEqual(['Čeka preduzetnika', 'Čeka preduzetnika']);
  });
});
