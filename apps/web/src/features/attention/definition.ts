import { ACTION_GROUPS, ACTION_SEVERITIES, LINE_GROUP_TYPES, type ActionGroup, type ActionItemRow, type ActionSeverity, type FilterAst, type FirmTransactionRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import type { ListDefinition, StatusMap, StatusTone } from '@sp/ui';
import { ListChecks } from 'lucide-react';
import { firmTransactionList } from '../firm-transactions/definition';

/**
 * "Čeka vas" (business 6.3, tech 13): everything that needs a person. A tab is a group; the groups made of statement
 * lines show the line list with the review sheet, the email group shows the held mail, every other group (and "Sve")
 * shows the list of action items.
 */
export const GROUP_LABEL: Record<ActionGroup, MessageKey> = {
  confirm: 'attention.tab.confirm', duplicates: 'attention.tab.duplicates', missing: 'attention.tab.missing', email: 'attention.tab.email',
  send: 'attention.tab.send', deadlines: 'attention.tab.deadlines', limit: 'attention.tab.limit', account: 'attention.tab.account',
};

export const SEVERITY_TONE: Record<ActionSeverity, StatusTone> = { danger: 'danger', warning: 'warning', info: 'info' };
const SEVERITY_STATUS: StatusMap = Object.fromEntries(
  ACTION_SEVERITIES.map((s) => [s, { label: `attention.severity.${s}` as MessageKey, tone: SEVERITY_TONE[s] }]),
);

/** The line groups' filter: open lines of their review types that the member has to answer (not forwarded to the SP). */
export const lineGroupFilter = (group: keyof typeof LINE_GROUP_TYPES): FilterAst =>
  ({ and: [{ review_type: { in: [...LINE_GROUP_TYPES[group]] } }, { queue: { eq: 'NEEDS_REVIEW' } }] });

const { statusTabs: _own, ...lineBase } = firmTransactionList;
/** The line list as "Čeka vas" shows it: the firm's lines without their own tabs (the page's tabs are the groups). */
export const attentionLineList: ListDefinition<FirmTransactionRow> = {
  ...lineBase,
  tableKey: 'attention-lines',
  title: 'attention.title',
  icon: ListChecks,
  emptyTitle: 'attention.empty_title',
  emptyBody: 'attention.empty_body',
  builtinViews: [],
};

export type ActionRow = ActionItemRow & { title_text: string; group_text: string; severity_rank: number };

/** One row per action item; a row opens the place where it is fixed. */
export const actionItemList: ListDefinition<ActionRow> = {
  tableKey: 'attention-items',
  title: 'attention.title',
  icon: ListChecks,
  countLabel: 'attention.count',
  searchPlaceholder: 'attention.search',
  emptyTitle: 'attention.empty_title',
  emptyBody: 'attention.empty_body',
  defaultSort: [{ field: 'severity_rank', direction: 'desc' }, { field: 'at', direction: 'asc' }],
  columns: [
    { key: 'severity', header: 'attention.col.severity', type: 'status', width: { default: 120, min: 100 }, sortable: true, pinned: 'left', statuses: SEVERITY_STATUS },
    { key: 'severity_rank', header: 'attention.col.severity', type: 'number', width: { default: 80, min: 60 }, sortable: true, hidden: true },
    { key: 'title_text', header: 'attention.col.what', type: 'text', width: { default: 320, min: 180 }, sortable: true },
    { key: 'sp_name', header: 'attention.col.sp', type: 'text', width: { default: 200, min: 120 }, sortable: true },
    { key: 'group_text', header: 'attention.col.group', type: 'text', width: { default: 140, min: 100 }, sortable: true },
    { key: 'at', header: 'attention.col.since', type: 'date', width: { default: 130, min: 100 }, sortable: true },
  ],
  filterFields: [
    { key: 'severity', label: 'attention.col.severity', editor: 'multi_select', options: ACTION_SEVERITIES.map((s) => ({ value: s, label: `attention.severity.${s}` as MessageKey })) },
    { key: 'group', label: 'attention.col.group', editor: 'multi_select', options: ACTION_GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] })) },
    { key: 'sp_name', label: 'attention.col.sp', editor: 'text' },
    { key: 'at', label: 'attention.col.since', editor: 'date_range' },
  ],
  card: { title: 'title_text', subtitle: 'sp_name', badge: 'severity', meta: ['group_text', 'at'] },
};

export const SEVERITY_RANK: Record<ActionSeverity, number> = { danger: 3, warning: 2, info: 1 };
