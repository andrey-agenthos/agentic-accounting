import { ACTION_GROUPS, ACTION_SEVERITIES, LINE_QUEUES, type ActionGroup, type ActionItemRow, type ActionItemsSummary, type ActionSeverity, type FilterAst, type FirmTransactionRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import type { ListDefinition, StatusMap, StatusTone } from '@sp/ui';
import { ListChecks } from 'lucide-react';
import { firmTransactionList } from '../firm-transactions/definition';

/**
 * "Čeka vas" (business 6.3, tech 13): everything that needs a person. A tab is a module (Izvodi, Pošta, ...); the module
 * shows its own list, whose rows say what has to be done. Izvodi shows the open lines with the review sheet, Pošta the
 * held mail, every other module the list of action items.
 */
export const MODULES = ['statements', 'email', 'send', 'deadlines', 'limit', 'account'] as const;
export type Module = (typeof MODULES)[number];
export const MODULE_OF: Record<ActionGroup, Module> = {
  confirm: 'statements', duplicates: 'statements', missing: 'statements', email: 'email', send: 'send', deadlines: 'deadlines', limit: 'limit', account: 'account',
};
export const MODULE_LABEL: Record<Module, MessageKey> = {
  statements: 'attention.tab.statements', email: 'attention.tab.email', send: 'attention.tab.send', deadlines: 'attention.tab.deadlines', limit: 'attention.tab.limit', account: 'attention.tab.account',
};

/** One tab per module that has something open: its units summed and its worst severity. Lines forwarded to the SP open the Izvodi tab too, but are not counted (they are not the member's work). */
export function moduleTabs(summary: ActionItemsSummary): { module: Module; count: number; severity: ActionSeverity }[] {
  const out = new Map<Module, { module: Module; count: number; severity: ActionSeverity }>();
  for (const g of summary.groups) {
    const m = MODULE_OF[g.group];
    const prev = out.get(m);
    out.set(m, { module: m, count: (prev?.count ?? 0) + g.count, severity: prev && SEVERITY_RANK[prev.severity] > SEVERITY_RANK[g.severity] ? prev.severity : g.severity });
  }
  if (summary.waiting_others > 0 && !out.has('statements')) out.set('statements', { module: 'statements', count: 0, severity: 'info' });
  return MODULES.flatMap((m) => out.get(m) ?? []);
}

/** A `?tab=` from a link: a module, or one of the old group values (`confirm`, ...) that now live inside a module. */
export const toModule = (tab: string | undefined): Module | undefined =>
  !tab ? undefined : (MODULES as readonly string[]).includes(tab) ? (tab as Module) : (ACTION_GROUPS as readonly string[]).includes(tab) ? MODULE_OF[tab as ActionGroup] : undefined;
export const GROUP_LABEL: Record<ActionGroup, MessageKey> = {
  confirm: 'attention.tab.confirm', duplicates: 'attention.tab.duplicates', missing: 'attention.tab.missing', email: 'attention.tab.email',
  send: 'attention.tab.send', deadlines: 'attention.tab.deadlines', limit: 'attention.tab.limit', account: 'attention.tab.account',
};

export const SEVERITY_TONE: Record<ActionSeverity, StatusTone> = { danger: 'danger', warning: 'warning', info: 'info' };
const SEVERITY_STATUS: StatusMap = Object.fromEntries(
  ACTION_SEVERITIES.map((s) => [s, { label: `attention.severity.${s}` as MessageKey, tone: SEVERITY_TONE[s] }]),
);

/** The Izvodi module's filter: every open line, the member's own and those forwarded to the SP. */
export const OPEN_LINES_FILTER: FilterAst = { and: [{ blocks_send: { eq: true } }] };

const { statusTabs: _own, ...lineBase } = firmTransactionList;
/**
 * The line list as "Čeka vas" shows it: open lines only, without their own tabs (the page's tabs are the modules).
 * The member's lines come first; the "Status" and "Šta treba" columns say what each one needs.
 */
export const attentionLineList: ListDefinition<FirmTransactionRow> = {
  ...lineBase,
  tableKey: 'attention-lines',
  title: 'attention.title',
  icon: ListChecks,
  emptyTitle: 'attention.empty_title',
  emptyBody: 'attention.empty_body',
  defaultSort: [{ field: 'queue', direction: 'asc' }, { field: 'posted_at', direction: 'desc' }],
  filterFields: [
    { key: 'queue', label: 'firm_tx.col.queue', editor: 'multi_select', options: LINE_QUEUES.filter((q) => q === 'NEEDS_REVIEW' || q === 'WAITING_SP').map((q) => ({ value: q, label: `line_queue.${q}` as const })) },
    ...lineBase.filterFields.filter((f) => f.key !== 'blocks_send'),
  ],
  builtinViews: [
    { id: 'mine', label: 'line_queue.NEEDS_REVIEW', chips: [{ field: 'queue', op: 'in', value: ['NEEDS_REVIEW'] }] },
    { id: 'waiting-sp', label: 'line_queue.WAITING_SP', chips: [{ field: 'queue', op: 'in', value: ['WAITING_SP'] }] },
  ],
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
