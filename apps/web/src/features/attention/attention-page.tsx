import { isMonthTask, type ActionItemsSummary, type MonthTaskCode } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { ListTabs, ListView, type GridColumn, type ListDefinition } from '@sp/ui';
import { Banknote, Mail, PiggyBank, ReceiptText } from 'lucide-react';
import type { ReactNode } from 'react';
import { listActionItems } from '@/api';
import { runList } from '@/api/local-list';
import { UNDO_TOAST_MS } from '@/shared/config';
import { previousMonth } from '@/shared/dates';
import { taskParam, type TaskKind } from '@/shared/firm-search';
import { toListState, toSearchPatch } from '@/shared/list-search';
import { useCan } from '../statements/use-role';
import { EmailInboxPage } from '../email-inbox/email-inbox-page';
import { FirmTransactionsPage, type FirmTransactionsSearch } from '../firm-transactions/firm-transactions-page';
import { actionItemList, badgeCount, MODULE_LABEL, MODULE_OF, MONTH_GROUPS, moduleTabs, SEVERITY_TONE, toModule, type ActionRow, type Module } from './definition';
import { isFilingTask, TASK_PERMISSION, TASK_RESOLUTION, TaskButton, useTaskRunners, type FilingTask } from './task-actions';
import { NO_DUE } from './task-due';
import { useTaskText } from './task-text';
import { ACTION_ITEMS_KEY, useActionSummary } from './use-action-items';

/** The one tab row next to the title: Stavke, Dokumenti, Mjesec, each with its count in the colour of its worst item; an empty one is muted at 0 (business 6.3.3). */
function Header({ summary, tab, onTab }: { summary: ActionItemsSummary; tab: Module | undefined; onTab: (tab: Module) => void }) {
  const t = useT();
  const open = moduleTabs(summary);
  if (open.length === 0) return null;
  return (
    <ListTabs
      value={tab ?? ''}
      onValueChange={(v) => onTab(v as Module)}
      tabs={open.map((m) => ({ value: m.module, label: t(MODULE_LABEL[m.module]), count: m.count, tone: m.count > 0 ? SEVERITY_TONE[m.severity] : ('muted' as const) }))}
    />
  );
}

/** The "Mjesec" tab (and the empty hub): one row per task of the month (business 28.5), each with its one button; a row opens the panel on its task. */
function ItemList({ search, onSearch, tabs }: { search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void; tabs: ReactNode }) {
  const t = useT();
  const can = useCan();
  const runners = useTaskRunners();
  const text = useTaskText();
  const periodOf = (row: ActionRow) => String(row.title_params['period'] ?? row.link.search['month'] ?? previousMonth());
  const openPanel = (row: ActionRow, task?: TaskKind) => row.sp_id ? onSearch({ sp: row.sp_id, task: task ? taskParam(task) : undefined, focus: row.code }) : undefined;
  /** The button of a row: the catalog label, one click or the place where the task is resolved (the panel's button does the same). */
  const rowButton = (row: ActionRow): ReactNode => {
    if (!isMonthTask(row.code) || !row.sp_id) return null;
    const perm = TASK_PERMISSION[row.code];
    if (perm && !can(perm)) return null;
    const how = TASK_RESOLUTION[row.code];
    const label = text.action(row.code);
    if (how.how === 'run') return <TaskButton key={row.id} label={label} run={() => runners.run(row.code as MonthTaskCode, row.sp_id!, periodOf(row))} />;
    return <TaskButton key={row.id} label={label} onClick={() => openPanel(row, how.how === 'open' ? how.task : undefined)} />;
  };
  const actionColumn: GridColumn<ActionRow> = {
    key: 'action', header: 'attention.col.action', type: 'custom', width: { default: 190, min: 150 }, pinned: 'right', render: rowButton, text: () => '',
  };
  const ofCode = (ids: readonly string[], code: string) => ids.filter((id) => { const p = id.split(':'); return p[0] === 'month' && p[1] === code; });
  const canWrite = can('obligations:write');
  const canSend = can('email_run:send');
  const filedAction = (key: string, code: FilingTask, label: MessageKey, icon: typeof ReceiptText, confirm: { title: MessageKey; body: MessageKey }) => ({
    key, label, icon, run: runners.markFiled(code), confirm, appliesTo: (ids: readonly string[]) => ofCode(ids, code).length,
  });
  const definition: ListDefinition<ActionRow> = {
    ...actionItemList,
    columns: [...actionItemList.columns, actionColumn],
    card: { ...actionItemList.card, action: rowButton },
    bulkActions: [
      ...(canSend ? [{
        key: 'send', label: 'task.ready_to_send.action' as const, icon: Mail,
        confirm: { title: 'attention.bulk.send_title' as const, body: 'attention.bulk.send_body' as const },
        appliesTo: (ids: readonly string[]) => ofCode(ids, 'ready_to_send').length,
        run: async (ids: readonly string[]) => {
          const byMonth = new Map<string, string[]>();
          for (const id of ofCode(ids, 'ready_to_send')) { const [, , spId, month] = id.split(':'); if (spId && month) byMonth.set(month, [...(byMonth.get(month) ?? []), spId]); }
          await Promise.all([...byMonth].map(([month, spIds]) => runners.send(month, spIds)));
        },
      }] : []),
      ...(canWrite ? [
        filedAction('tax_filed', 'tax_unfiled', 'overview.bulk_tax_filed', ReceiptText, { title: 'attention.bulk.tax_filed_title', body: 'attention.bulk.tax_filed_body' }),
        filedAction('contributions_filed', 'contributions_unfiled', 'overview.bulk_contributions_filed', PiggyBank, { title: 'attention.bulk.contributions_filed_title', body: 'attention.bulk.contributions_filed_body' }),
        filedAction('vat_filed', 'vat_unfiled', 'overview.bulk_vat_filed', ReceiptText, { title: 'overview.bulk_vat_filed_title', body: 'overview.bulk_vat_filed_body' }),
        {
          key: 'paid', label: 'bulk.mark_paid' as const, icon: Banknote,
          run: (ids: readonly string[]) => runners.markPaid(ids.flatMap((id) => { const [source, spId] = id.split(':'); return source === 'obligations_due' && spId ? [spId] : []; })),
          confirm: { title: 'attention.bulk.paid_title' as const, body: 'attention.bulk.paid_body' as const },
          appliesTo: (ids: readonly string[]) => ids.filter((id) => id.startsWith('obligations_due:')).length,
        },
      ] : []),
    ],
  };
  const toRow = (r: Awaited<ReturnType<typeof listActionItems>>['items'][number]): ActionRow => ({
    ...r, due: r.due ?? NO_DUE, title_text: text.title({ code: r.code, count: r.count, params: r.title_params }), step: r.step ?? 'limit',
  });
  // A saved filter on the old columns (group, severity) is dropped on load (tech 13.9).
  const state = toListState(search);
  return (
    <ListView
      definition={definition}
      state={{ ...state, chips: state.chips.filter((c) => c.field !== 'group' && c.field !== 'severity') }}
      onStateChange={(p) => onSearch(toSearchPatch(p))}
      tabs={tabs}
      undoToastMs={UNDO_TOAST_MS}
      queryScope={[...ACTION_ITEMS_KEY, 'list', 'month']}
      fetchPage={async (input) => {
        const { items } = await listActionItems({});
        return runList(items.filter((r) => MONTH_GROUPS.includes(r.group)).map(toRow), input, { search: (r) => `${r.title_text} ${r.sp_name ?? ''}` });
      }}
      onOpenRow={(r) => openPanel(r)}
    />
  );
}

/**
 * "Čeka vas" (business 6.3): everything that needs a person to do something, in three tabs: Stavke (open statement lines),
 * Dokumenti (held mail) and Mjesec (sending, deadlines, limit). A tab shows its own list and the rows say what each needs.
 */
export function AttentionPage({ search, onSearch }: { search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void }) {
  const summary = useActionSummary();
  if (summary.isPending || !summary.data) return null;

  const tabsOpen = moduleTabs(summary.data);
  const requested = toModule(search.tab);
  // No (or an unknown) `?tab=`: the first tab with something open.
  const tab: Module | undefined = tabsOpen.length === 0 ? undefined : requested ?? (tabsOpen.find((m) => m.count > 0) ?? tabsOpen[0])?.module;
  const go = (next: Module) => onSearch({ ...toSearchPatch({ tab: next, chips: [], q: '' }), item: undefined, sp: undefined });
  const tabs = <Header summary={summary.data} tab={tab} onTab={go} />;
  // An old link (`?tab=confirm`) lands on its module; keep the list's own state from treating it as a status tab.
  const listSearch = { ...search, tab: undefined };

  if (tab === 'statements') return <FirmTransactionsPage key={tab} search={listSearch} onSearch={onSearch} attention={{ tabs }} />;
  if (tab === 'email') return <EmailInboxPage key={tab} search={listSearch} onSearch={onSearch} embedded={{ tabs }} />;
  return <ItemList key={tab ?? 'none'} search={listSearch} onSearch={onSearch} tabs={tabs} />;
}

/** Used by the shell's badge: the units waiting (the firm-account group is not counted, it is on the settings) and whether any is urgent. */
export function useAttentionBadge(): { count: number; urgent: boolean } {
  const { data } = useActionSummary();
  return { count: data ? badgeCount(data) : 0, urgent: data?.groups.some((g) => g.severity === 'danger' && MODULE_OF[g.group]) ?? false };
}
