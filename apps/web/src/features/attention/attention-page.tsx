import { DUE_SOON_DAYS, type ActionItemsSummary, type FilingKind } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ListTabs, ListView, toast, type GridColumn, type ListDefinition } from '@sp/ui';
import { Banknote, PiggyBank, ReceiptText } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { fetchObligations, listActionItems, markObligationPaid, unmarkObligationPaid } from '@/api';
import { runList } from '@/api/local-list';
import { errorText } from '@/shared/error-text';
import { UNDO_TOAST_MS } from '@/shared/config';
import { addDaysIso, todayIso } from '@/shared/dates';
import { toListState, toSearchPatch } from '@/shared/list-search';
import { useSetFiling } from '../overview/issues';
import { useCan } from '../statements/use-role';
import { EmailInboxPage } from '../email-inbox/email-inbox-page';
import { FirmTransactionsPage, type FirmTransactionsSearch } from '../firm-transactions/firm-transactions-page';
import { actionItemList, badgeCount, GROUP_LABEL, MODULE_LABEL, MODULE_OF, MONTH_GROUPS, moduleTabs, SEVERITY_RANK, SEVERITY_TONE, toModule, type ActionRow, type Module } from './definition';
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

/** The one-click button of a row; its toast offers the undo, like the bulk actions. Clicking it does not open the row. */
function RowAction({ label, run }: { label: MessageKey; run: () => Promise<(() => Promise<void>) | void> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm" variant="secondary" disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        setBusy(true);
        run().then((undo) => {
          if (typeof undo !== 'function') return toast(t('bulk.done', { count: 1 }));
          toast(t('bulk.done', { count: 1 }), {
            duration: UNDO_TOAST_MS,
            action: { label: t('bulk.undo'), onClick: () => { void undo().then(() => toast(t('bulk.undone'))).catch(() => toast.error(t('bulk.undo_failed'))); } },
          });
        }).catch((e: unknown) => toast.error(errorText(t, e))).finally(() => setBusy(false));
      }}
    >
      {t(label)}
    </Button>
  );
}

/** The "Mjesec" tab (and the empty hub): one row per action item of the sending, deadlines and limit groups; a row opens the place where it is fixed, some resolve in one click. */
function ItemList({ search, onSearch, tabs }: { search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void; tabs: ReactNode }) {
  const t = useT();
  const navigate = useNavigate();
  const can = useCan();
  const filing = useSetFiling();
  const qc = useQueryClient();
  /**
   * Bulk "filed" for the selected rows (business 6.2.1). Only the month's unfiled-return rows (`month:<code>:<sp>:<period>`)
   * take part; the other selected rows are left as they are. One call per month, as a row carries the month it is about.
   */
  const spsOf = (ids: readonly string[], prefix: string, code?: string) =>
    ids.filter((id) => { const p = id.split(':'); return p[0] === prefix && (!code || p[1] === code); });
  type Unfiled = 'tax_unfiled' | 'contributions_unfiled' | 'vat_unfiled';
  const markFiled = (code: Unfiled, kind: FilingKind) => async (ids: readonly string[]) => {
    const byMonth = new Map<string, string[]>();
    for (const id of ids) {
      const [source, c, spId, month] = id.split(':');
      if (source !== 'month' || c !== code || !spId || !month) continue;
      byMonth.set(month, [...(byMonth.get(month) ?? []), spId]);
    }
    await Promise.all([...byMonth].map(([month, spIds]) => filing.mutateAsync({ month, spIds, kind, filed: true })));
    // The rows exist only while the return is unfiled, so undoing is clearing the mark again.
    return async () => { await Promise.all([...byMonth].map(([month, spIds]) => filing.mutateAsync({ month, spIds, kind, filed: false }))); };
  };
  /** Bulk "paid": every unpaid obligation that is due soon or late of each selected entrepreneur's row, in full, paid today. */
  const markPaid = async (ids: readonly string[]) => {
    const today = todayIso();
    const limit = addDaysIso(today, DUE_SOON_DAYS);
    const spIds = ids.flatMap((id) => { const [source, spId] = id.split(':'); return source === 'obligations_due' && spId ? [spId] : []; });
    const paid: { spId: string; row: Awaited<ReturnType<typeof markObligationPaid>> }[] = [];
    try {
      await Promise.all(spIds.map(async (spId) => {
        const open = (await fetchObligations(spId)).filter((o) => (o.status === 'OPEN' || o.status === 'PAID_PARTLY') && o.due_date <= limit);
        for (const o of open) paid.push({ spId, row: await markObligationPaid(spId, o, today) });
      }));
    } finally { await qc.invalidateQueries({ queryKey: ['firm'] }); }
    // Each payment is undone with the version the payment produced.
    return async () => {
      await Promise.all(paid.map(({ spId, row }) => unmarkObligationPaid(spId, row)));
      await qc.invalidateQueries({ queryKey: ['firm'] });
    };
  };
  const FILED: Record<Unfiled, { kind: FilingKind; label: MessageKey }> = {
    tax_unfiled: { kind: 'INCOME_TAX', label: 'overview.bulk_tax_filed' },
    contributions_unfiled: { kind: 'CONTRIBUTIONS', label: 'overview.bulk_contributions_filed' },
    vat_unfiled: { kind: 'VAT', label: 'overview.bulk_vat_filed' },
  };
  /** What a row can be resolved with in one click: pay the due obligations, or mark the month's return filed. Other rows have none. */
  const rowAction = (row: ActionRow): { label: MessageKey; run: () => Promise<(() => Promise<void>) | void> } | undefined => {
    const [source, code] = row.id.split(':');
    if (source === 'obligations_due') return { label: 'bulk.mark_paid', run: () => markPaid([row.id]) };
    if (source === 'month' && code && code in FILED) {
      const f = FILED[code as Unfiled];
      return { label: f.label, run: () => markFiled(code as Unfiled, f.kind)([row.id]) };
    }
    return undefined;
  };
  const rowActionColumn: GridColumn<ActionRow> = {
    key: 'action', header: 'attention.col.action', type: 'custom', width: { default: 190, min: 150 }, pinned: 'right',
    render: (row) => { const a = rowAction(row); return a ? <RowAction key={row.id} label={a.label} run={a.run} /> : null; },
    text: () => '',
  };
  const canWrite = can('obligations:write');
  const definition: ListDefinition<ActionRow> = {
    ...actionItemList,
    ...(canWrite ? {
      columns: [...actionItemList.columns, rowActionColumn],
      bulkActions: [
        {
          key: 'tax_filed', label: 'overview.bulk_tax_filed' as const, icon: ReceiptText, run: markFiled('tax_unfiled', 'INCOME_TAX'),
          confirm: { title: 'attention.bulk.tax_filed_title' as const, body: 'attention.bulk.tax_filed_body' as const },
          appliesTo: (ids: readonly string[]) => spsOf(ids, 'month', 'tax_unfiled').length,
        },
        {
          key: 'contributions_filed', label: 'overview.bulk_contributions_filed' as const, icon: PiggyBank, run: markFiled('contributions_unfiled', 'CONTRIBUTIONS'),
          confirm: { title: 'attention.bulk.contributions_filed_title' as const, body: 'attention.bulk.contributions_filed_body' as const },
          appliesTo: (ids: readonly string[]) => spsOf(ids, 'month', 'contributions_unfiled').length,
        },
        {
          key: 'vat_filed', label: 'overview.bulk_vat_filed' as const, icon: ReceiptText, run: markFiled('vat_unfiled', 'VAT'),
          confirm: { title: 'overview.bulk_vat_filed_title' as const, body: 'overview.bulk_vat_filed_body' as const },
          appliesTo: (ids: readonly string[]) => spsOf(ids, 'month', 'vat_unfiled').length,
        },
        {
          key: 'paid', label: 'bulk.mark_paid' as const, icon: Banknote, run: markPaid,
          confirm: { title: 'attention.bulk.paid_title' as const, body: 'attention.bulk.paid_body' as const },
          appliesTo: (ids: readonly string[]) => spsOf(ids, 'obligations_due').length,
        },
      ],
    } : {}),
  };
  const toRow = (r: Awaited<ReturnType<typeof listActionItems>>['items'][number]): ActionRow => ({
    ...r, title_text: t(r.title_key as MessageKey, r.title_params), group_text: t(GROUP_LABEL[r.group]), severity_rank: SEVERITY_RANK[r.severity],
  });
  return (
    <ListView
      definition={definition}
      state={toListState(search)}
      onStateChange={(p) => onSearch(toSearchPatch(p))}
      tabs={tabs}
      undoToastMs={UNDO_TOAST_MS}
      queryScope={[...ACTION_ITEMS_KEY, 'list', 'month']}
      fetchPage={async (input) => {
        const { items } = await listActionItems({});
        return runList(items.filter((r) => MONTH_GROUPS.includes(r.group)).map(toRow), input, { search: (r) => `${r.title_text} ${r.sp_name ?? ''}`, numeric: ['severity_rank'] });
      }}
      onOpenRow={(r) => void navigate({ to: r.link.to as '/', search: r.link.search as never })}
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
