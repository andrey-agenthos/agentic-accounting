import { LINE_GROUPS, type ActionGroup, type ActionItemsSummary, type LineGroup } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { ListView, StatStrip, StatTile, Tabs, TabsList, TabsTrigger } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { listActionItems } from '@/api';
import { runList } from '@/api/local-list';
import { toListState, toSearchPatch } from '@/shared/list-search';
import { EmailInboxPage } from '../email-inbox/email-inbox-page';
import { FirmTransactionsPage, type FirmTransactionsSearch } from '../firm-transactions/firm-transactions-page';
import { actionItemList, GROUP_LABEL, SEVERITY_RANK, SEVERITY_TONE, type ActionRow } from './definition';
import { ACTION_ITEMS_KEY, useActionSummary } from './use-action-items';

const ALL = 'all';
type Tab = typeof ALL | ActionGroup;
const isLineGroup = (g: string): g is LineGroup => (LINE_GROUPS as readonly string[]).includes(g);

/** The figure strip and the tab row: only groups that have something open, each with its count (business 6.3.3). */
function Header({ summary, tab, onTab }: { summary: ActionItemsSummary; tab: Tab; onTab: (tab: Tab) => void }) {
  const t = useT();
  const navigate = useNavigate();
  const open = summary.groups;
  // The group the user is inside stays in the row, even at 0, until they leave it.
  const shown = tab !== ALL && !open.some((g) => g.group === tab) ? [...open, { group: tab, count: 0, severity: 'info' as const }] : open;
  // Nothing open: no strip and no tabs; the table's own empty state says so.
  const hasStrip = open.length > 0 || summary.waiting_others > 0;
  const hasTabs = shown.length > 0;
  if (!hasStrip && !hasTabs) return null;
  return (
    <>
      {hasStrip ? (
        <StatStrip>
          {open.map((g) => (
            <StatTile key={g.group} tone={SEVERITY_TONE[g.severity]} label={t(GROUP_LABEL[g.group])} value={g.count} active={tab === g.group} onClick={() => onTab(tab === g.group ? ALL : g.group)} />
          ))}
          {summary.waiting_others > 0 ? (
            <StatTile tone="neutral" label={t('firm_tx.summary_waiting')} value={summary.waiting_others} onClick={() => void navigate({ to: '/all-statements', search: { tab: 'WAITING_SP' } })} />
          ) : null}
        </StatStrip>
      ) : null}
      {hasTabs ? (
        <div className="flex-none bg-surface px-4 pb-3 md:px-6">
          <Tabs value={tab} onValueChange={(v) => onTab(v as Tab)}>
            <TabsList>
              <TabsTrigger value={ALL}>{t('attention.tab.all')}<span className="ml-1.5 tabular-nums text-fg-faint">{summary.total}</span></TabsTrigger>
              {shown.map((g) => (
                <TabsTrigger key={g.group} value={g.group}>{t(GROUP_LABEL[g.group])}<span className="ml-1.5 tabular-nums text-fg-faint">{g.count}</span></TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      ) : null}
    </>
  );
}

/** "Sve" and the groups without a screen of their own: one row per action item; a row opens the place where it is fixed. */
function ItemList({ group, search, onSearch, header }: { group: ActionGroup | undefined; search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void; header: ReactNode }) {
  const t = useT();
  const navigate = useNavigate();
  const toRow = (r: Awaited<ReturnType<typeof listActionItems>>['items'][number]): ActionRow => ({
    ...r, title_text: t(r.title_key as MessageKey, r.title_params), group_text: t(GROUP_LABEL[r.group]), severity_rank: SEVERITY_RANK[r.severity],
  });
  return (
    <ListView
      definition={actionItemList}
      state={toListState(search)}
      onStateChange={(p) => onSearch(toSearchPatch(p))}
      summary={header}
      queryScope={[...ACTION_ITEMS_KEY, 'list', group ?? ALL]}
      fetchPage={async (input) => {
        const { items } = await listActionItems(group ? { group } : {});
        return runList(items.map(toRow), input, { search: (r) => `${r.title_text} ${r.sp_name ?? ''}`, numeric: ['severity_rank'] });
      }}
      onOpenRow={(r) => void navigate({ to: r.link.to as '/', search: r.link.search as never })}
    />
  );
}

/**
 * "Čeka vas" (business 6.3): everything that needs a person to do something. The tabs are the groups that have items;
 * the line groups and the held mail show their own screens, every other group shows the action-item list.
 */
export function AttentionPage({ search, onSearch }: { search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void }) {
  const summary = useActionSummary();
  const [pinned, setPinned] = useState<string | undefined>(undefined);
  const requested = search.tab;
  const open = useMemo(() => new Set<string>((summary.data?.groups ?? []).map((g) => g.group)), [summary.data]);
  // Remember a group while it has items, so resolving its last one does not remove the tab under the user.
  useEffect(() => { if (requested && open.has(requested)) setPinned(requested); }, [requested, open]);
  if (summary.isPending || !summary.data) return null;

  const tab: Tab = requested && (open.has(requested) || requested === pinned) ? (requested as ActionGroup) : ALL;
  const go = (next: Tab) => onSearch({ ...toSearchPatch({ tab: next === ALL ? undefined : next, chips: [], q: '' }), item: undefined, sp: undefined });
  const header = <Header summary={summary.data} tab={tab} onTab={go} />;

  if (isLineGroup(tab)) return <FirmTransactionsPage key={tab} search={search} onSearch={onSearch} attention={{ group: tab, header }} />;
  if (tab === 'email') return <EmailInboxPage key={tab} search={search} onSearch={onSearch} embedded={{ header }} />;
  return <ItemList key={tab} group={tab === ALL ? undefined : tab} search={search} onSearch={onSearch} header={header} />;
}

/** Used by the shell's badge: the total of units waiting and whether any is urgent. */
export function useAttentionBadge(): { count: number; urgent: boolean } {
  const { data } = useActionSummary();
  return { count: data?.total ?? 0, urgent: data?.groups.some((g) => g.severity === 'danger') ?? false };
}
