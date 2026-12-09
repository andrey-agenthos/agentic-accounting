import type { FirmTransactionRow, FirmTransactionsSummary, ReviewType } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import type { ListDefinition, StatusTone } from '@sp/ui';
import { ListChecks } from 'lucide-react';
import { firmTransactionList } from '../firm-transactions/definition';

/**
 * "Čeka vas" (waiting for you): everything that needs a person, grouped. Each group is a tab of the firm-wide line
 * list; a group covers several review types. More groups (held email, ...) are added here as their data exists.
 */
type Group = { key: string; label: MessageKey; tone: StatusTone; types: readonly ReviewType[] };

export const ATTENTION_GROUPS: readonly Group[] = [
  { key: 'confirm', label: 'attention.tab.confirm', tone: 'warning', types: ['IN_MATCH', 'IN_UNKNOWN', 'IN_DIFF', 'OUT_CATEGORY', 'OUT_OBLIGATION', 'OUT_OBLIGATION_DIFF', 'OUT_DOCUMENT'] },
  { key: 'duplicates', label: 'attention.tab.duplicates', tone: 'info', types: ['OUT_DUPLICATE'] },
  { key: 'missing', label: 'attention.tab.missing', tone: 'danger', types: ['STMT_GAP', 'RATE_MISSING'] },
];

export const groupCount = (summary: FirmTransactionsSummary, types: readonly ReviewType[]) =>
  summary.by_type.reduce((sum, x) => sum + (x.review_type && types.includes(x.review_type) ? x.count : 0), 0);

/** Every open line (the ones that keep a month from being sent), narrowed by the selected group. */
export const attentionList: ListDefinition<FirmTransactionRow> = {
  ...firmTransactionList,
  tableKey: 'attention',
  title: 'attention.title',
  icon: ListChecks,
  emptyTitle: 'attention.empty_title',
  emptyBody: 'attention.empty_body',
  statusTabs: {
    field: 'review_type',
    allLabel: 'attention.tab.all',
    options: ATTENTION_GROUPS.map((g) => ({ value: g.key, label: g.label, values: g.types })),
  },
  builtinViews: [],
};

/** Open lines only: `blocks_send` is true for lines needing review and for those waiting for the entrepreneur. */
export const OPEN_ONLY = { blocks_send: { eq: true } } as const;
