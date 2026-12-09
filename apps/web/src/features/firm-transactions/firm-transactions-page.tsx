import type { FilterChip, FirmTransactionsSummary, LineGroup, TransactionDetail } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, ListView, StatBreakdown, StatNote, StatStrip, StatTile, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight, FilePlus2, HelpCircle, Plus, Undo2 } from 'lucide-react';
import { useMemo, useRef, type ReactNode } from 'react';
import { askSp, decideTransaction, fetchFirmTransactionsSummary, fetchTransaction, listFirmTransactions, listSps } from '@/api';
import { errorText } from '@/shared/error-text';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { DetailSection } from '../shared/detail';
import { REVIEW_TYPE_STATUS } from '../matching/definition';
import { useFirmLayer } from '../sp-panel/use-firm-layer';
import type { FirmSearch } from '@/shared/firm-search';
import { useCan } from '../statements/use-role';
import { attentionLineList, lineGroupFilter } from '../attention/definition';
import { BLOCKING_CHIP, firmTransactionList } from './definition';

/** The list's own state plus the in-place layers (`?sp=&task=line:<id>` is an open line, tech 11.15). */
export type FirmTransactionsSearch = ListSearch & FirmSearch;

/** What "Čeka vas" mounts for a group made of lines: only the open lines of that group, under the hub's own tabs. */
export type AttentionLines = { group: LineGroup; tabs: ReactNode };

/**
 * "Izvodi" of the firm (business 12.5.5): every SP's bank lines in one list, so the firm sees at a glance what keeps
 * months from being sent (lines nobody matched, outflows without a category, payments without an invoice) and fixes
 * them in place with the same review sheet as the SP's own queue.
 */
export function FirmTransactionsPage({ search, onSearch, attention }: { search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void; attention?: AttentionLines }) {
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
    ...(attention ? attentionLineList : firmTransactionList),
    bulkActions: decider
      ? [
          { key: 'confirm', label: 'bulk.confirm' as const, run: (ids: readonly string[]) => decideMany(ids, 'ACCEPT') },
          { key: 'ask', label: 'review.ask_sp' as const, run: askMany },
          { key: 'ignore', label: 'bulk.ignore' as const, run: (ids: readonly string[]) => decideMany(ids, 'IGNORE') },
        ]
      : [],
  };
  const state = toListState(search);
  const showChips = (chips: FilterChip[], tab?: string) => onSearch({ ...toSearchPatch({ chips, tab, q: '' }), item: undefined, sp: undefined, task: undefined });

  return (
    <>
      <ListView
        definition={definition}
        state={state}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={async (input) => {
          const page = await listFirmTransactions(attention ? { ...input, filter: { and: [...(input.filter?.and ?? []), ...lineGroupFilter(attention.group).and] } } : input);
          for (const r of page.items) spOf.current.set(r.id, r.sp_id);
          return page;
        }}
        queryScope={['firm', 'transactions', attention ? `attention-${attention.group}` : 'all']}
        entities={entities}
        onOpenRow={(r) => layer.openTask(r.sp_id, 'line', r.id)}
        tabs={attention?.tabs}
        summary={attention ? undefined : summary.data ? (
          <SummaryStrip
            summary={summary.data}
            onQueue={(q) => showChips([], q)}
            onType={(type) => showChips(type ? [{ field: 'review_type', op: 'in', value: [type] }] : [BLOCKING_CHIP])}
          />
        ) : null}
      />
    </>
  );
}

/** What blocks the send, in one strip: each tile and legend entry narrows the list to exactly those lines. */
function SummaryStrip({ summary, onQueue, onType }: { summary: FirmTransactionsSummary; onQueue: (q: string) => void; onType: (type: string | null) => void }) {
  const t = useT();
  const open = summary.needs_review + summary.waiting_sp;
  if (open === 0) {
    return <StatStrip><StatNote tone="success">{t('firm_tx.summary_clear')}</StatNote></StatStrip>;
  }
  return (
    <StatStrip footer={<StatNote tone="warning">{t('firm_tx.summary_blocked', { count: summary.blocked_sps })}</StatNote>}>
      <StatTile tone="warning" label={t('firm_tx.summary_needs_review')} value={summary.needs_review} onClick={() => onQueue('NEEDS_REVIEW')} />
      <StatTile tone="info" label={t('firm_tx.summary_waiting')} value={summary.waiting_sp} onClick={() => onQueue('WAITING_SP')} />
      <StatBreakdown
        label={t('firm_tx.summary_by_type')}
        segments={summary.by_type.map((x) => {
          const st = x.review_type ? REVIEW_TYPE_STATUS[x.review_type] : undefined;
          return { key: x.review_type ?? 'none', label: st ? t(st.label) : t('firm_tx.summary_other'), value: x.count, tone: st?.tone ?? 'neutral', onClick: () => onType(x.review_type) };
        })}
      />
    </StatStrip>
  );
}
