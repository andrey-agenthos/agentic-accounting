import type { FilterChip, FirmTransactionsSummary, TransactionDetail } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, ListView, StatBreakdown, StatNote, StatStrip, StatTile, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight, FilePlus2, HelpCircle, Plus, Undo2 } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { askSp, decideTransaction, fetchFirmTransactionsSummary, fetchTransaction, listFirmTransactions, listSps } from '@/api';
import { errorText } from '@/shared/error-text';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { DetailSection } from '../shared/detail';
import { REVIEW_TYPE_STATUS } from '../matching/definition';
import { ReviewSheet } from '../matching/review-sheet';
import { useCan } from '../statements/use-role';
import { ATTENTION_GROUPS, attentionList, groupCount, OPEN_ONLY } from '../attention/definition';
import { BLOCKING_CHIP, firmTransactionList } from './definition';

/** `sp` names the entrepreneur of the open line (`item`), so the sheet survives a reload. */
export type FirmTransactionsSearch = ListSearch & { sp?: string | undefined };

/** `all` is "Izvodi" (every line); `attention` is "Čeka vas" (only open lines, grouped in tabs, with a figure per group). */
export type FirmLinesVariant = 'all' | 'attention';

/**
 * "Izvodi" of the firm (business 12.5.5): every SP's bank lines in one list, so the firm sees at a glance what keeps
 * months from being sent (lines nobody matched, outflows without a category, payments without an invoice) and fixes
 * them in place with the same review sheet as the SP's own queue.
 */
export function FirmTransactionsPage({ search, onSearch, variant = 'all' }: { search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void; variant?: FirmLinesVariant }) {
  const attention = variant === 'attention';
  const t = useT();
  const qc = useQueryClient();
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
    ...(attention ? attentionList : firmTransactionList),
    bulkActions: decider
      ? [
          { key: 'confirm', label: 'bulk.confirm' as const, run: (ids: readonly string[]) => decideMany(ids, 'ACCEPT') },
          { key: 'ask', label: 'review.ask_sp' as const, run: askMany },
          { key: 'ignore', label: 'bulk.ignore' as const, run: (ids: readonly string[]) => decideMany(ids, 'IGNORE') },
        ]
      : [],
  };
  const state = toListState(search);
  const showChips = (chips: FilterChip[], tab?: string) => onSearch({ ...toSearchPatch({ chips, tab, q: '' }), item: undefined, sp: undefined });

  return (
    <>
      <ListView
        definition={definition}
        state={state}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={async (input) => {
          const page = await listFirmTransactions(attention ? { ...input, filter: { and: [...(input.filter?.and ?? []), OPEN_ONLY] } } : input);
          for (const r of page.items) spOf.current.set(r.id, r.sp_id);
          return page;
        }}
        queryScope={['firm', 'transactions', variant]}
        entities={entities}
        onOpenRow={(r) => onSearch({ item: r.id, sp: r.sp_id })}
        summary={summary.data ? (attention ? (
          <AttentionStrip summary={summary.data} tab={search.tab} onTab={(tab) => onSearch({ ...toSearchPatch({ tab, chips: [], q: '' }), item: undefined, sp: undefined })} />
        ) : (
          <SummaryStrip
            summary={summary.data}
            onQueue={(q) => showChips([], q)}
            onType={(type) => showChips(type ? [{ field: 'review_type', op: 'in', value: [type] }] : [BLOCKING_CHIP])}
          />
        )) : null}
      />
      <ReviewSheet
        spId={search.sp ?? ''}
        id={search.sp ? search.item : undefined}
        onClose={() => onSearch({ item: undefined, sp: undefined })}
        context={(line) => <LineContext spId={search.sp!} spName={entities.sp_id.find((s) => s.value === search.sp)?.label} line={line} canAsk={decider} />}
      />
    </>
  );
}

/** "Čeka vas": one figure per group of open items; each tile opens its tab, and "waiting for the entrepreneur" opens its list in Izvodi. */
function AttentionStrip({ summary, tab, onTab }: { summary: FirmTransactionsSummary; tab: string | undefined; onTab: (tab: string | undefined) => void }) {
  const t = useT();
  const navigate = useNavigate();
  if (summary.needs_review + summary.waiting_sp === 0) return <StatStrip><StatNote tone="success">{t('attention.clear')}</StatNote></StatStrip>;
  return (
    <StatStrip>
      {ATTENTION_GROUPS.map((g) => (
        <StatTile key={g.key} tone={g.tone} label={t(g.label)} value={groupCount(summary, g.types)} active={tab === g.key} onClick={() => onTab(tab === g.key ? undefined : g.key)} />
      ))}
      <StatTile tone="neutral" label={t('firm_tx.summary_waiting')} value={summary.waiting_sp} onClick={() => void navigate({ to: '/all-statements', search: { tab: 'WAITING_SP' } })} />
    </StatStrip>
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

/** Whose line it is and the fixes that happen elsewhere: a missing invoice, an expense, a question to the entrepreneur. */
function LineContext({ spId, spName, line, canAsk }: { spId: string; spName: string | undefined; line: TransactionDetail; canAsk: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const open = line.resolution === 'REVIEW' || line.resolution === 'REVIEW_NO_SUGGESTION';
  const ask = useMutation({
    mutationFn: (on: boolean) => askSp(spId, [line.id], on),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['firm'] }); void qc.invalidateQueries({ queryKey: ['sp', spId] }); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  return (
    <DetailSection title={t('firm_tx.sheet_sp')}>
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-[14px] font-semibold">{spName ?? '—'}</span>
        <Link to="/sp/$spId/statements" params={{ spId }} search={{ item: line.id }} className="flex flex-none items-center gap-1 text-[13px] text-fg-muted hover:text-fg">
          {t('firm_tx.open_statements')}<ArrowRight className="size-3.5" />
        </Link>
      </div>
      {open ? (
        <>
          <p className="mt-2 text-[13px] text-st-warning">{t('firm_tx.blocks_send')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {line.direction === 'IN' ? (
              <Button size="sm" variant="secondary" asChild>
                <Link to="/sp/$spId/invoices" params={{ spId }} search={{ new: true }}><FilePlus2 />{t('firm_tx.create_invoice')}</Link>
              </Button>
            ) : (
              <Button size="sm" variant="secondary" asChild>
                <Link to="/sp/$spId/expenses" params={{ spId }} search={{ new: true }}><Plus />{t('firm_tx.add_expense')}</Link>
              </Button>
            )}
            {canAsk ? (
              line.ask_sp
                ? <Button size="sm" variant="ghost" disabled={ask.isPending} onClick={() => ask.mutate(false)}><Undo2 />{t('firm_tx.unask_sp')}</Button>
                : <Button size="sm" variant="ghost" disabled={ask.isPending} onClick={() => ask.mutate(true)}><HelpCircle />{t('firm_tx.ask_sp_one')}</Button>
            ) : null}
          </div>
          {line.direction === 'IN' ? <p className="mt-2 text-[12px] text-fg-faint">{t('firm_tx.create_invoice_hint')}</p> : null}
        </>
      ) : null}
    </DetailSection>
  );
}
