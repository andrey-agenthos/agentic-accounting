import { useT } from '@sp/messages/react';
import type { FilterAst, FirmTransactionRow } from '@sp/contracts';
import { Button, ListView, toast, type ListDefinition } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight, FilePlus2, HelpCircle, Plus, Undo2 } from 'lucide-react';
import { useMemo, useRef, type ReactNode } from 'react';
import { askSp, decideTransaction, fetchFirmTransactionsSummary, fetchTransaction, listFirmTransactions, listSps } from '@/api';
import { errorText } from '@/shared/error-text';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { DetailSection } from '../shared/detail';
import { useFirmLayer } from '../sp-panel/use-firm-layer';
import type { FirmSearch } from '@/shared/firm-search';
import { useCan } from '../statements/use-role';
import { firmTransactionList } from './definition';

/** The list's own state plus the in-place layers (`?sp=&task=line:<id>` is an open line, tech 11.15). */
export type FirmTransactionsSearch = ListSearch & FirmSearch;

/** The list mounted as a tab of another page ("Čeka vas" → Stavke, "Čeka preduzetnika" → Stavke): one queue of lines under that page's tabs. */
export type MountedLines = { tabs: ReactNode; definition: ListDefinition<FirmTransactionRow>; filter: FilterAst; /** Already with the entrepreneur: "Pitaj preduzetnika" has nothing to do. */ asked?: boolean };

/**
 * "Izvodi" of the firm (business 12.5.5): every SP's bank lines in one list, so the firm sees at a glance what keeps
 * months from being sent (lines nobody matched, outflows without a category, payments without an invoice) and fixes
 * them in place with the same review sheet as the SP's own queue.
 */
export function FirmTransactionsPage({ search, onSearch, mounted }: { search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void; mounted?: MountedLines }) {
  const t = useT();
  const qc = useQueryClient();
  const layer = useFirmLayer();
  const can = useCan();
  const decider = can('review:decide');
  const spOf = useRef(new Map<string, string>());
  const summary = useQuery({ queryKey: ['firm', 'transactions', 'summary'], queryFn: fetchFirmTransactionsSummary });
  const sps = useQuery({ queryKey: ['firm', 'sp-options'], queryFn: () => listSps({ first: 200, sort: [{ field: 'name', direction: 'asc' }] }) });
  const entities = useMemo(() => ({ sp_id: (sps.data?.items ?? []).map((s) => ({ value: s.id, label: s.name })) }), [sps.data]);

  const refresh = async () => { await qc.invalidateQueries({ queryKey: ['firm'] }); };
  /** Bulk actions get ids only; the SP of each comes from the rows already loaded. */
  const bySp = (ids: readonly string[]) => {
    const out = new Map<string, string[]>();
    for (const id of ids) {
      const sp = spOf.current.get(id);
      if (sp) out.set(sp, [...(out.get(sp) ?? []), id]);
    }
    return out;
  };
  const decideMany = async (ids: readonly string[], action: 'ACCEPT' | 'IGNORE') => {
    await Promise.all([...bySp(ids)].flatMap(([sp, lineIds]) =>
      lineIds.map(async (id) => decideTransaction(sp, id, { action, remember: true, expected_version: (await fetchTransaction(sp, id)).version }))));
    await refresh();
  };
  const askMany = async (ids: readonly string[]) => {
    const done = (await Promise.all([...bySp(ids)].map(([sp, lineIds]) => askSp(sp, lineIds, true)))).reduce((a, r) => a + r.done, 0);
    toast.success(t('review.ask_sp_done', { done }));
    await refresh();
  };

  const definition = {
    ...(mounted ? mounted.definition : firmTransactionList),
    bulkActions: decider
      ? [
          { key: 'confirm', label: 'bulk.confirm' as const, run: (ids: readonly string[]) => decideMany(ids, 'ACCEPT') },
          ...(mounted?.asked ? [] : [{ key: 'ask', label: 'review.ask_sp' as const, run: askMany }]),
          { key: 'ignore', label: 'bulk.ignore' as const, run: (ids: readonly string[]) => decideMany(ids, 'IGNORE') },
        ]
      : [],
  };
  const own = toListState(search);
  // A mounted list has no queue filter: one kept in an old view or link would narrow the rows without showing (business R-30.15).
  const state = mounted ? { ...own, chips: own.chips.filter((c) => c.field !== 'queue' && c.field !== 'blocks_send') } : own;

  return (
    <>
      <ListView
        definition={definition}
        state={state}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={async (input) => {
          const page = await listFirmTransactions(mounted ? { ...input, filter: { and: [...(input.filter?.and ?? []), ...mounted.filter.and] } } : input);
          for (const r of page.items) spOf.current.set(r.id, r.sp_id);
          return page;
        }}
        queryScope={['firm', 'transactions', mounted ? mounted.definition.tableKey : 'all']}
        entities={entities}
        onOpenRow={(r) => layer.openTask(r.sp_id, 'line', r.id)}
        tabs={mounted?.tabs}
        tabCounts={mounted || !summary.data ? undefined : { NEEDS_REVIEW: summary.data.needs_review, WAITING_SP: summary.data.waiting_sp }}
      />
    </>
  );
}
