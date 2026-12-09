import type { FirmTransactionsSummary } from '@sp/contracts';
import { describe, expect, it } from 'vitest';
import { ATTENTION_GROUPS, attentionList, groupCount } from './definition';

const summary: FirmTransactionsSummary = {
  needs_review: 5,
  waiting_sp: 1,
  blocked_sps: 2,
  by_type: [
    { review_type: 'IN_UNKNOWN', count: 3 },
    { review_type: 'OUT_CATEGORY', count: 2 },
    { review_type: 'OUT_DUPLICATE', count: 1 },
    { review_type: 'STMT_GAP', count: 4 },
    { review_type: 'RATE_MISSING', count: 1 },
    { review_type: null, count: 2 },
  ],
};

describe('Čeka vas groups', () => {
  it('counts the review types of each group and ignores lines without a type', () => {
    const count = (key: string) => groupCount(summary, ATTENTION_GROUPS.find((g) => g.key === key)!.types);
    expect(count('confirm')).toBe(5);
    expect(count('duplicates')).toBe(1);
    expect(count('missing')).toBe(5);
  });

  it('gives every group a tab that filters on all of its review types', () => {
    const options = attentionList.statusTabs!.options;
    expect(options.map((o) => o.value)).toEqual(ATTENTION_GROUPS.map((g) => g.key));
    expect(options.find((o) => o.value === 'missing')!.values).toEqual(['STMT_GAP', 'RATE_MISSING']);
  });
});
