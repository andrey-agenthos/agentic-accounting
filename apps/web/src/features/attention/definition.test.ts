import { describe, expect, it } from 'vitest';
import { badgeCount, readyOnlyIds } from './definition';

describe('routine in one line (business 28.13.5, R-28.25)', () => {
  it('folds only entrepreneurs whose one task is "ready to send"', () => {
    const rows = [
      { id: 'a1', sp_id: 'a', code: 'ready_to_send' },
      { id: 'b1', sp_id: 'b', code: 'ready_to_send' },
      { id: 'b2', sp_id: 'b', code: 'obligations_due' },
      { id: 'c1', sp_id: 'c', code: 'missing_data' },
      { id: 'd1', sp_id: 'd', code: 'ready_to_send' },
    ];
    expect([...readyOnlyIds(rows)].sort()).toEqual(['a1', 'd1']);
  });

  it('takes the badge from the server summary, where the folded line is already one task (R-28.26)', () => {
    expect(badgeCount({ groups: [{ group: 'send', count: 1, severity: 'warning', also_listed: 0 }, { group: 'account', count: 4, severity: 'info', also_listed: 0 }], total: 5, waiting_others: 0, month: null })).toBe(1);
  });
});
