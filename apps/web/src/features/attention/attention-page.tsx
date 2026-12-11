import type { ActionGroup, ActionItemsSummary } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { ListTabs, ListView } from '@sp/ui';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { listActionItems } from '@/api';
import { runList } from '@/api/local-list';
import { toListState, toSearchPatch } from '@/shared/list-search';
import { useSetFiling } from '../overview/issues';
import { useCan } from '../statements/use-role';
import { EmailInboxPage } from '../email-inbox/email-inbox-page';
import { FirmTransactionsPage, type FirmTransactionsSearch } from '../firm-transactions/firm-transactions-page';
import { actionItemList, GROUP_LABEL, MODULE_LABEL, moduleTabs, SEVERITY_RANK, SEVERITY_TONE, toModule, type ActionRow, type Module } from './definition';
import { ACTION_ITEMS_KEY, useActionSummary } from './use-action-items';

/** The one tab row next to the title: a tab per module that has something open, its count in the module's colour (business 6.3.3). */
function Header({ summary, tab, onTab }: { summary: ActionItemsSummary; tab: Module | undefined; onTab: (tab: Module) => void }) {
  const t = useT();
  const open = moduleTabs(summary);
  // The module the user is inside stays in the row, even at 0, until they leave it.
  const shown = tab && !open.some((m) => m.module === tab) ? [...open, { module: tab, count: 0, severity: 'info' as const }] : open;
  if (shown.length === 0) return null;
  return (
    <ListTabs
      value={tab ?? ''}
      onValueChange={(v) => onTab(v as Module)}
      tabs={shown.map((m) => ({ value: m.module, label: t(MODULE_LABEL[m.module]), count: m.count, tone: m.count > 0 ? SEVERITY_TONE[m.severity] : ('muted' as const) }))}
    />
  );
}

/** The modules without a screen of their own (and the empty hub): one row per action item; a row opens the place where it is fixed. */
function ItemList({ group, search, onSearch, tabs }: { group: ActionGroup | undefined; search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void; tabs: ReactNode }) {
  const t = useT();
  const navigate = useNavigate();
  const can = useCan();
  const filing = useSetFiling();
  /**
   * Bulk "filed" for the selected rows (business 6.2.1). Only the month's unfiled-return rows (`month:<code>:<sp>:<period>`)
   * take part; the other selected rows are left as they are. One call per month, as a row carries the month it is about.
   */
  const markFiled = (code: 'tax_unfiled' | 'contributions_unfiled', kind: 'INCOME_TAX' | 'CONTRIBUTIONS') => async (ids: readonly string[]) => {
    const byMonth = new Map<string, string[]>();
    for (const id of ids) {
      const [source, c, spId, month] = id.split(':');
      if (source !== 'month' || c !== code || !spId || !month) continue;
      byMonth.set(month, [...(byMonth.get(month) ?? []), spId]);
    }
    await Promise.all([...byMonth].map(([month, spIds]) => filing.mutateAsync({ month, spIds, kind, filed: true })));
  };
  const definition = group === 'deadlines' && can('obligations:write')
    ? {
        ...actionItemList,
        bulkActions: [
          { key: 'tax_filed', label: 'overview.bulk_tax_filed' as const, run: markFiled('tax_unfiled', 'INCOME_TAX') },
          { key: 'contributions_filed', label: 'overview.bulk_contributions_filed' as const, run: markFiled('contributions_unfiled', 'CONTRIBUTIONS') },
        ],
      }
    : actionItemList;
  const toRow = (r: Awaited<ReturnType<typeof listActionItems>>['items'][number]): ActionRow => ({
    ...r, title_text: t(r.title_key as MessageKey, r.title_params), group_text: t(GROUP_LABEL[r.group]), severity_rank: SEVERITY_RANK[r.severity],
  });
  return (
    <ListView
      definition={definition}
      state={toListState(search)}
      onStateChange={(p) => onSearch(toSearchPatch(p))}
      tabs={tabs}
      queryScope={[...ACTION_ITEMS_KEY, 'list', group ?? 'none']}
      fetchPage={async (input) => {
        const { items } = await listActionItems(group ? { group } : {});
        return runList(items.map(toRow), input, { search: (r) => `${r.title_text} ${r.sp_name ?? ''}`, numeric: ['severity_rank'] });
      }}
      onOpenRow={(r) => void navigate({ to: r.link.to as '/', search: r.link.search as never })}
    />
  );
}

/**
 * "Čeka vas" (business 6.3): everything that needs a person to do something, one tab per module (Izvodi, Pošta, Slanje,
 * Rokovi, Limit, Biro). A module shows its own list and the rows say what each needs; nothing here leaves the page.
 */
export function AttentionPage({ search, onSearch }: { search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void }) {
  const summary = useActionSummary();
  const [pinned, setPinned] = useState<Module | undefined>(undefined);
  const requested = toModule(search.tab);
  const open = useMemo(() => (summary.data ? moduleTabs(summary.data).map((m) => m.module) : []), [summary.data]);
  // Remember a module while it has items, so resolving its last one does not remove the tab under the user.
  useEffect(() => { if (requested && open.includes(requested)) setPinned(requested); }, [requested, open]);
  if (summary.isPending || !summary.data) return null;

  // No (or a stale) `?tab=`: the first module with something open.
  const tab: Module | undefined = requested && (open.includes(requested) || requested === pinned) ? requested : open[0];
  const go = (next: Module) => onSearch({ ...toSearchPatch({ tab: next, chips: [], q: '' }), item: undefined, sp: undefined });
  const tabs = <Header summary={summary.data} tab={tab} onTab={go} />;
  // An old link (`?tab=confirm`) lands on its module; keep the list's own state from treating it as a status tab.
  const listSearch = { ...search, tab: undefined };

  if (tab === 'statements') return <FirmTransactionsPage key={tab} search={listSearch} onSearch={onSearch} attention={{ tabs }} />;
  if (tab === 'email') return <EmailInboxPage key={tab} search={listSearch} onSearch={onSearch} embedded={{ tabs }} />;
  return <ItemList key={tab ?? 'none'} group={tab} search={listSearch} onSearch={onSearch} tabs={tabs} />;
}

/** Used by the shell's badge: the total of units waiting and whether any is urgent. */
export function useAttentionBadge(): { count: number; urgent: boolean } {
  const { data } = useActionSummary();
  return { count: data?.total ?? 0, urgent: data?.groups.some((g) => g.severity === 'danger') ?? false };
}
