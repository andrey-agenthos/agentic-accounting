import { ACTION_GROUPS, LINE_QUEUES, TASK_STEPS, type ActionGroup, type ActionItemRow, type ActionItemsSummary, type ActionSeverity, type FilterAst, type FirmTransactionRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import type { ListDefinition, StatusMap, StatusTone } from '@sp/ui';
import { ListChecks } from 'lucide-react';
import { firmTransactionList } from '../firm-transactions/definition';
import { NO_DUE, TaskDue } from './task-due';
import { TaskAmount } from './task-amount';
import { createElement } from 'react';

/**
 * "Čeka vas" (business 6.3, tech 13): everything that needs a person, in three tabs named by what you do. "Stavke" shows
 * the open statement lines with the review sheet, "Dokumenti" the held mail, "Mjesec" one list of the month's items
 * (sending, deadlines, limit). The firm-account group ("Biro") is not here: it is listed on the firm settings.
 */
export const MODULES = ['statements', 'email', 'month'] as const;
export type Module = (typeof MODULES)[number];
/** The module a group belongs to; the account group belongs to none. */
export const MODULE_OF: Record<ActionGroup, Module | undefined> = {
  confirm: 'statements', duplicates: 'statements', missing: 'statements', email: 'email', send: 'month', deadlines: 'month', limit: 'month', account: undefined,
};
export const MODULE_LABEL: Record<Module, MessageKey> = {
  statements: 'attention.tab.statements', email: 'attention.tab.email', month: 'attention.tab.month',
};
/** The groups the "Mjesec" list is made of: every task of a step (business 28.8; `?tab=send|deadlines|limit` still open it). */
export const MONTH_GROUPS: readonly ActionGroup[] = ['send', 'deadlines', 'limit'];

/**
 * The tabs: all three while anything is open (an empty one is muted at 0), none when nothing is. Each shows its units
 * summed and its worst severity. Lines forwarded to the SP count as "something open" in "Stavke" but are not counted
 * (they are not the member's work).
 */
export function moduleTabs(summary: ActionItemsSummary): { module: Module; count: number; severity: ActionSeverity }[] {
  const out = new Map<Module, { module: Module; count: number; severity: ActionSeverity }>();
  for (const g of summary.groups) {
    const m = MODULE_OF[g.group];
    if (!m || g.count === 0) continue;
    const prev = out.get(m);
    out.set(m, { module: m, count: (prev?.count ?? 0) + g.count, severity: prev && SEVERITY_RANK[prev.severity] > SEVERITY_RANK[g.severity] ? prev.severity : g.severity });
  }
  if (out.size === 0 && summary.waiting_others === 0) return [];
  return MODULES.map((m) => out.get(m) ?? { module: m, count: 0, severity: 'info' as const });
}

/** The open units that show in the menu badge: everything but the firm-account group, and no task that only repeats the lines of "Stavke" (business 28.11). */
export const badgeCount = (summary: ActionItemsSummary): number => summary.groups.reduce((n, g) => (MODULE_OF[g.group] ? n + g.count - g.also_listed : n), 0);

/** A `?tab=` from a link: a module, or one of the old group values (`confirm`, `deadlines`, ...) that now live inside a module. */
export const toModule = (tab: string | undefined): Module | undefined =>
  !tab ? undefined : (MODULES as readonly string[]).includes(tab) ? (tab as Module) : (ACTION_GROUPS as readonly string[]).includes(tab) ? MODULE_OF[tab as ActionGroup] : undefined;
export const GROUP_LABEL: Record<ActionGroup, MessageKey> = {
  confirm: 'attention.tab.confirm', duplicates: 'attention.tab.duplicates', missing: 'attention.tab.missing', email: 'attention.tab.email',
  send: 'attention.tab.send', deadlines: 'attention.tab.deadlines', limit: 'attention.tab.limit', account: 'attention.tab.account',
};

/** A count badge of open work is red when any task is late, otherwise amber: never blue, never green (business 28.6). */
export const SEVERITY_TONE: Record<ActionSeverity, StatusTone> = { danger: 'danger', warning: 'warning', info: 'warning' };
const STEP_STATUS: StatusMap = Object.fromEntries(TASK_STEPS.map((s) => [s, { label: `step.${s}` as MessageKey, tone: 'neutral' as const }]));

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

/** A row of the "Mjesec" list: `due` is never null (rows without a deadline carry `NO_DUE`, so they sort last). */
export type ActionRow = Omit<ActionItemRow, 'due'> & { due: string; title_text: string; /** `amount` as a sortable figure (0 when none). */ amount_value: string };

/**
 * The "Mjesec" list (business 28.5.1, 28.13): one row per task of the month. Columns Rok (the legal date at risk), Iznos (the
 * sum at stake), Šta, Preduzetnik, Korak and the Radnja button; default sort by deadline (late first, none last), then the
 * larger sum, then the entrepreneur (R-28.24). A row opens the panel on its task (`focus=<code>`).
 */
export const actionItemList: ListDefinition<ActionRow> = {
  tableKey: 'attention-month',
  title: 'attention.title',
  icon: ListChecks,
  countLabel: 'attention.count',
  searchPlaceholder: 'attention.search',
  emptyTitle: 'attention.empty_title',
  emptyBody: 'attention.empty_body',
  defaultSort: [{ field: 'due', direction: 'asc' }, { field: 'amount_value', direction: 'desc' }, { field: 'sp_name', direction: 'asc' }],
  columns: [
    {
      key: 'due', header: 'attention.col.due', type: 'custom', width: { default: 220, min: 120 }, sortable: true, pinned: 'left',
      render: (r) => createElement(TaskDue, { due: r.due === NO_DUE ? null : r.due, severity: r.severity, atRisk: r.at_risk }), text: (r) => (r.due === NO_DUE ? '' : r.due),
    },
    {
      key: 'amount_value', header: 'attention.col.amount', type: 'custom', align: 'end', width: { default: 130, min: 100 }, sortable: true,
      render: (r) => createElement(TaskAmount, { amount: r.amount, partial: r.amount_partial }), text: (r) => r.amount ?? '',
    },
    { key: 'title_text', header: 'attention.col.what', type: 'text', width: { default: 340, min: 180 }, sortable: true },
    { key: 'sp_name', header: 'attention.col.sp', type: 'text', width: { default: 200, min: 120 }, sortable: true },
    { key: 'step', header: 'attention.col.step', type: 'status', width: { default: 120, min: 100 }, sortable: true, statuses: STEP_STATUS },
  ],
  filterFields: [
    { key: 'step', label: 'attention.col.step', editor: 'multi_select', options: TASK_STEPS.map((s) => ({ value: s, label: `step.${s}` as MessageKey })) },
    { key: 'sp_name', label: 'attention.col.sp', editor: 'text' },
    { key: 'due', label: 'attention.filter.due', editor: 'date_range' },
  ],
  card: { title: 'title_text', subtitle: 'sp_name', badge: 'due', meta: ['amount_value', 'step'] },
};

export const SEVERITY_RANK: Record<ActionSeverity, number> = { danger: 3, warning: 2, info: 1 };

/** The entrepreneurs whose only "Mjesec" task is "ready to send" (business 28.13.5, R-28.25): the server's `readyOnlySps`, on the rows the list has. */
export function readyOnlyIds(rows: readonly Pick<ActionItemRow, 'id' | 'sp_id' | 'code'>[]): Set<string> {
  const bySp = new Map<string, Pick<ActionItemRow, 'id' | 'code'>[]>();
  for (const r of rows) if (r.sp_id) bySp.set(r.sp_id, [...(bySp.get(r.sp_id) ?? []), r]);
  return new Set([...bySp.values()].filter((own) => own.length === 1 && own[0]!.code === 'ready_to_send').map((own) => own[0]!.id));
}
