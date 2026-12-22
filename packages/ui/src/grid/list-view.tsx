import { chipsToAst, type FilterChip, type ListInput, type ListOutput, type MatchMode, type SortKey } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, SearchX, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { FilterBar } from '../filters/filter-bar';
import type { EntityOptions } from '../filters/editors';
import { useIsMobile } from '../use-media-query';
import { Button } from '../primitives/button';
import { ConfirmDialog } from '../primitives/overlay';
import { CountBadge, type StatusTone } from '../primitives/status';
import { Tabs, TabsList, TabsTrigger, toast } from '../primitives/misc';
import { Select } from '../primitives/form';
import { BulkMenu, bulkOutcome, undoAction } from './bulk-menu';
import { CardList } from './card-list';
import { DataGrid } from './data-grid';
import type { BulkActionDef, GridRow, ListDefinition, ListState } from './definition';
import { LocalSavedViewsStore, type SavedView, type SavedViewsStore } from './saved-views';
import { useTableSettings } from './settings';
import { DisplayMenu, SearchBox, SortSheet, ViewsMenu } from './toolbar';

const defaultStore = new LocalSavedViewsStore();

export type ListTab = { value: string; label: ReactNode; count?: number; tone?: StatusTone };

/** The list page's tab strip (same look as status tabs) for pages that own their tabs; each tab may carry a coloured count. */
export function ListTabs({ value, onValueChange, tabs }: { value: string; onValueChange: (value: string) => void; tabs: readonly ListTab[] }) {
  return (
    <Tabs value={value} onValueChange={onValueChange}>
      <TabsList>
        {tabs.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value}>
            {tab.label}
            {tab.count !== undefined ? <CountBadge tone={tab.tone}>{tab.count}</CountBadge> : null}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
const PAGE_SIZE = 50;
const DOT: Record<StatusTone, string> = {
  neutral: 'bg-st-neutral', info: 'bg-st-info', sent: 'bg-st-sent', progress: 'bg-st-progress',
  warning: 'bg-st-warning', danger: 'bg-st-danger', success: 'bg-st-success', muted: 'bg-st-muted',
};

export type ListViewProps<Row extends GridRow> = {
  definition: ListDefinition<Row>;
  state: ListState;
  onStateChange: (patch: Partial<ListState>) => void;
  fetchPage: (input: ListInput) => Promise<ListOutput<Row>>;
  /** Anything that scopes the data (SP id, firm id): part of the query key. */
  queryScope: readonly unknown[];
  entities?: EntityOptions;
  onOpenRow: (row: Row) => void;
  onStatusChange?: (row: Row, columnKey: string, value: string) => void;
  /** Parent page link(s) shown before the title as a breadcrumb, e.g. a router `<Link>`. */
  breadcrumb?: ReactNode;
  /** Buttons of the page header (primary action). */
  actions?: ReactNode;
  /** Optional figures strip between toolbar 1 and toolbar 2 (expenses, income book, taxes). */
  summary?: ReactNode;
  /**
   * Notice slot (tech 11.7.4): one or two lines above the figures and the table that say where the work stands or fold
   * routine rows into one line with its action ("Čeka vas", business 28.13). Stays on phones, above the cards.
   */
  notice?: ReactNode;
  /** Page-owned tabs (usually `<ListTabs>`) shown after the title, in place of the definition's status tabs. */
  tabs?: ReactNode;
  /** Counts shown as coloured badges (the status's tone) on the definition's status tabs, keyed by tab value. */
  tabCounts?: Readonly<Record<string, number>>;
  viewsStore?: SavedViewsStore;
  /** How long the "Poništi" toast of a bulk action stays (seconds are the app's setting); default 7 s. */
  undoToastMs?: number;
  /** The user-facing text of a failed bulk action, for the result of a `bulkDisplay: 'menu'` run. */
  describeError?: (e: unknown) => string;
};

export function ListView<Row extends GridRow>(props: ListViewProps<Row>) {
  const { definition, state } = props;
  const t = useT();
  const mobile = useIsMobile();
  const store = props.viewsStore ?? defaultStore;
  const settings = useTableSettings(definition.tableKey, definition.columns);
  const [saved, setSaved] = useState<SavedView[]>(() => store.list(definition.tableKey));
  const [pendingBulk, setPendingBulk] = useState<{ action: BulkActionDef; ids: readonly string[] } | undefined>(undefined);
  const [bulkRunning, setBulkRunning] = useState(false);
  const [selection, setSelection] = useState<{ sig: string; ids: ReadonlySet<string> }>({ sig: '', ids: new Set() });

  const sort = state.sort.length > 0 ? state.sort : definition.defaultSort;
  const tabOption = definition.statusTabs?.options.find((o) => o.value === state.tab);
  const tabChip: FilterChip | undefined =
    definition.statusTabs && state.tab ? { field: definition.statusTabs.field, op: 'in', value: [...(tabOption?.values ?? [state.tab])] } : undefined;
  const filter = useMemo(() => chipsToAst(state.chips, state.match, tabChip ? [tabChip] : []), [state.chips, state.match, tabChip]);
  const aggregates = useMemo(() => {
    const out: NonNullable<ListInput['aggregates']> = {};
    for (const c of definition.columns) if (c.aggregate) out[c.key] = c.aggregate;
    return out;
  }, [definition.columns]);
  const signature = JSON.stringify([state.q, sort, state.chips, state.match, state.tab]);

  const query = useInfiniteQuery({
    queryKey: [...props.queryScope, definition.tableKey, signature],
    queryFn: ({ pageParam }) =>
      props.fetchPage({
        first: PAGE_SIZE,
        ...(pageParam ? { after: pageParam } : {}),
        sort: [...sort],
        ...(filter ? { filter } : {}),
        ...(state.q ? { search: state.q } : {}),
        include_total: true,
        aggregates,
      }),
    initialPageParam: '',
    getNextPageParam: (last) => (last.page_info.has_next ? last.page_info.end_cursor ?? undefined : undefined),
    placeholderData: keepPreviousData,
  });

  const rows = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const [pageState, setPageState] = useState<{ sig: string; index: number }>({ sig: '', index: 0 });
  const pageIndex = pageState.sig === signature ? pageState.index : 0;
  const pages = query.data?.pages ?? [];
  const pageRows = pages[pageIndex]?.items ?? [];
  const goToPage = (index: number) => {
    if (index < 0) return;
    if (pages[index]) setPageState({ sig: signature, index });
    else if (query.hasNextPage) void query.fetchNextPage().then(() => setPageState({ sig: signature, index }));
  };
  const first = query.data?.pages[0];
  const selected = selection.sig === signature ? selection.ids : new Set<string>();
  const runBulk = async (a: BulkActionDef, ids: readonly string[], count: number) => {
    setBulkRunning(true);
    try {
      const { note, undo } = bulkOutcome(await a.run(ids));
      // Rows the action does not apply to are left alone, and the toast says so (business 28.13.7, R-28.30).
      const skipped = ids.length - count;
      const done = skipped > 0 ? t('bulk.done_skipped', { count, skipped }) : t('bulk.done', { count });
      toast(done, { ...(note ? { description: note } : {}), ...(undo ? { duration: props.undoToastMs ?? 7000, action: undoAction(t, undo) } : {}) });
      setSelection({ sig: signature, ids: new Set() });
    } finally { setBulkRunning(false); setPendingBulk(undefined); }
  };
  const filtered = state.chips.length > 0 || !!state.q;
  // Tabs of one status each replace that field's filter; phase tabs (`values`) do not, so an exact state stays filterable.
  const hiddenFields = definition.statusTabs && !definition.statusTabs.options.some((o) => o.values) ? [definition.statusTabs.field] : [];

  const empty = query.isError ? (
    <div className="flex max-w-xs flex-col items-center gap-2 px-6 text-center" role="alert">
      <div className="flex size-11 items-center justify-center rounded-full bg-hover text-fg-faint"><SearchX className="size-5" /></div>
      <div className="text-[14px] font-semibold">{t('list.error')}</div>
      <p className="text-[13px] text-fg-muted">{t('list.error_hint')}</p>
      <Button size="sm" variant="secondary" onClick={() => void query.refetch()}>{t('list.retry')}</Button>
    </div>
  ) : (
    <div className="flex max-w-xs flex-col items-center gap-2 px-6 text-center">
      <div className="flex size-11 items-center justify-center rounded-full bg-hover text-fg-faint"><SearchX className="size-5" /></div>
      <div className="text-[14px] font-semibold">{t(filtered ? 'list.no_results' : definition.emptyTitle)}</div>
      <p className="text-[13px] text-fg-muted">{t(filtered ? 'list.no_results_hint' : definition.emptyBody)}</p>
      {filtered ? (
        <Button size="sm" variant="secondary" onClick={() => props.onStateChange({ q: '', chips: [], match: 'all' })}>{t('filter.clear_all')}</Button>
      ) : null}
    </div>
  );

  const applyView = (v: { q: string; chips: readonly FilterChip[]; match: MatchMode; sort: readonly SortKey[] }) =>
    props.onStateChange({ q: v.q, chips: v.chips, match: v.match, sort: v.sort.length ? v.sort : [] });

  const gridApi = {
    setColumnWidth: settings.setColumnWidth,
    toggleVisible: settings.toggleVisible,
    setPinned: settings.setPinned,
    moveColumn: settings.moveColumn,
  };
  const total = first?.total;
  const from = pageRows.length ? pageIndex * PAGE_SIZE + 1 : 0;
  const to = pageIndex * PAGE_SIZE + pageRows.length;
  const lastPage = total !== undefined ? Math.ceil(total / PAGE_SIZE) - 1 : pageIndex;
  const footer = (
    <>
      <span className="truncate">
        {total !== undefined ? t(definition.countLabel, { count: total }) : ''}
        {selected.size > 0 ? <span className="ml-2 font-medium text-accent">· {t('grid.selected_count', { count: selected.size })}</span> : null}
      </span>
      <div className="flex flex-none items-center gap-2">
        <span className="font-figures">{total !== undefined ? t('grid.range', { from, to, total }) : ''}</span>
        <Button variant="ghost" size="icon-sm" aria-label={t('grid.prev_page')} disabled={pageIndex === 0} onClick={() => goToPage(pageIndex - 1)}><ChevronLeft /></Button>
        <Button variant="ghost" size="icon-sm" aria-label={t('grid.next_page')} disabled={pageIndex >= lastPage || query.isFetchingNextPage} onClick={() => goToPage(pageIndex + 1)}><ChevronRight /></Button>
      </div>
    </>
  );

  const statusTabs = definition.statusTabs;
  const toneOf = (value: string) =>
    statusTabs?.options.find((o) => o.value === value)?.tone ?? definition.columns.find((c) => c.key === statusTabs?.field)?.statuses?.[value]?.tone;
  const dot = (tone: StatusTone | undefined) => (tone ? <span className={cn('size-1.5 flex-none rounded-full', DOT[tone])} aria-hidden /> : null);
  const allLabel = t(statusTabs?.allLabel ?? 'common.all');
  const onTab = (v: string) => props.onStateChange({ tab: v === 'all' ? undefined : v });
  const tabsAsSelect = !props.tabs && statusTabs?.display === 'select';
  const tabs = props.tabs ? props.tabs : !statusTabs ? null : tabsAsSelect ? (
    <Select
      size="sm"
      className="w-auto min-w-48"
      value={state.tab ?? 'all'}
      onValueChange={onTab}
      options={[
        { value: 'all', label: allLabel },
        ...statusTabs.options.map((o) => ({
          value: o.value,
          label: <span className="inline-flex items-center gap-2">{dot(toneOf(o.value))}{t(o.label)}</span>,
        })),
      ]}
    />
  ) : (
    <Tabs value={state.tab ?? 'all'} onValueChange={onTab}>
      <TabsList>
        <TabsTrigger value="all">{allLabel}</TabsTrigger>
        {statusTabs.options.map((o) => (
          <TabsTrigger key={o.value} value={o.value}>
            {props.tabCounts?.[o.value] === undefined ? dot(toneOf(o.value)) : null}
            {t(o.label)}
            {props.tabCounts?.[o.value] !== undefined ? <CountBadge tone={toneOf(o.value)}>{props.tabCounts[o.value]}</CountBadge> : null}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );

  const filterBar = (
    <FilterBar
      fields={definition.filterFields}
      chips={state.chips}
      match={state.match}
      entities={props.entities ?? {}}
      hiddenFields={hiddenFields}
      onChange={(chips, match) => props.onStateChange({ chips, match })}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* toolbar 1: title, status tabs, primary actions */}
      <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2.5 bg-surface px-4 py-3 md:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          {definition.icon ? <definition.icon className="size-[18px] flex-none text-fg-muted" aria-hidden /> : null}
          {props.breadcrumb ? (
            <nav aria-label={t('list.breadcrumb')} className="flex min-w-0 flex-none items-center gap-2 text-[15px] leading-tight text-fg-muted [&_a:hover]:text-fg [&_a]:transition-colors">
              {props.breadcrumb}
              <ChevronRight className="size-3.5 flex-none text-fg-faint" aria-hidden />
            </nav>
          ) : null}
          <h1 className="min-w-0 truncate text-[15px] font-semibold leading-tight tracking-tight">{t(definition.title)}</h1>
        </div>
        {tabs ? <div aria-hidden className="hidden h-6 w-px flex-none bg-line-strong md:block" /> : null}
        {tabs && tabsAsSelect ? <div className="flex-none">{tabs}</div> : null}
        {tabs && !tabsAsSelect ? <div className="order-last -mx-1 w-full overflow-x-auto no-scrollbar px-1 md:order-none md:w-auto md:min-w-0">{tabs}</div> : null}
        <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">{props.actions}</div>
      </div>
      {props.notice && !mobile ? <div className="flex-none border-t border-line bg-surface px-4 py-2 md:px-6">{props.notice}</div> : null}
      {/* On a phone the figures scroll away with the cards (tech 11.11), so the list keeps the screen. */}
      {mobile ? null : props.summary}
      {/* toolbar 2: search, filters, views, table settings */}
      <div className={cn('flex-none border-t border-line px-4 py-2.5 transition-colors md:px-6 md:pb-3', !mobile && selected.size > 0 ? 'bg-[var(--grid-row-selected)]' : 'bg-surface')}>
        {!mobile && selected.size > 0 ? (
          <div className="flex min-h-8 flex-wrap items-center gap-2">
            <span className="mr-1 whitespace-nowrap text-[13px] font-medium">{t('grid.selected_count', { count: selected.size })}</span>
            {/* Only the actions that apply to a selected row, each with the rows it will act on (business 28.13.7, R-28.30). */}
            {definition.bulkDisplay === 'menu' ? (
              <BulkMenu
                actions={definition.bulkActions ?? []}
                ids={[...selected]}
                describeError={props.describeError}
                undoToastMs={props.undoToastMs}
                onDone={() => setSelection({ sig: signature, ids: new Set() })}
              />
            ) : (definition.bulkActions ?? []).map((a) => {
              const applies = a.appliesTo ? a.appliesTo([...selected]) : selected.size;
              if (applies === 0) return null;
              const Icon = a.icon;
              return (
                <Button
                  key={a.key}
                  size="sm"
                  variant="secondary"
                  className={a.destructive ? 'text-danger' : undefined}
                  onClick={() => (a.confirm ? setPendingBulk({ action: a, ids: [...selected] }) : void runBulk(a, [...selected], applies))}
                >
                  {Icon ? <Icon /> : null}
                  {t(a.label)}
                  {a.appliesTo ? <span className="font-figures text-fg-muted">({applies})</span> : null}
                </Button>
              );
            })}
            <button type="button" className="ml-1 whitespace-nowrap text-[13px] text-fg-muted underline-offset-2 hover:text-fg hover:underline" onClick={() => setSelection({ sig: signature, ids: new Set() })}>
              {t('grid.clear_selection')}
            </button>
          </div>
        ) : (
        <div className={cn('flex flex-wrap items-center gap-2', mobile && 'flex-col items-stretch')}>
          <SearchBox q={state.q} placeholder={t(definition.searchPlaceholder)} onCommit={(q) => props.onStateChange({ q })} className="min-w-0 md:w-64 md:flex-none" />
          {!mobile ? <div className="min-w-0 flex-1">{filterBar}</div> : null}
          <div className={cn('flex items-center gap-2 md:ml-auto', mobile && '[&>*]:flex-1')}>
            {mobile ? filterBar : null}
            {mobile ? <SortSheet definition={definition} sort={sort} onChange={(s) => props.onStateChange({ sort: s })} /> : null}
            <ViewsMenu
              definition={definition}
              state={state}
              saved={saved}
              onApply={applyView}
              onSave={(name) => {
                store.save(definition.tableKey, { id: crypto.randomUUID(), name, q: state.q, chips: [...state.chips], match: state.match, sort: [...sort] });
                setSaved(store.list(definition.tableKey));
              }}
              onDelete={(id) => { store.remove(definition.tableKey, id); setSaved(store.list(definition.tableKey)); }}
            />
            {!mobile ? (
              <DisplayMenu
                columns={settings.columns}
                primaryKey={definition.card.title}
                onApply={settings.applyLayout}
                onReset={settings.reset}
              />
            ) : null}
          </div>
        </div>
        )}
      </div>

      {/* data: table on desktop, cards on phones */}
      <div className={cn('relative flex min-h-0 flex-1 flex-col', )}>
        {mobile ? (
          <CardList
            header={props.notice || props.summary ? (
              <>
                {props.notice ? <div className="px-4 py-2">{props.notice}</div> : null}
                {props.summary}
              </>
            ) : undefined}
            definition={definition}
            rows={rows}
            total={total}
            aggregates={first?.aggregates}
            loading={query.isLoading}
            fetchingNext={query.isFetchingNextPage}
            hasNext={!!query.hasNextPage}
            onLoadMore={() => void query.fetchNextPage()}
            onOpenRow={props.onOpenRow}
            onStatusChange={props.onStatusChange}
            empty={empty}
          />
        ) : (
          <DataGrid
            definition={definition}
            columns={settings.columns}
            density={settings.settings.density}
            rows={pageRows}
            total={total}
            aggregates={first?.aggregates}
            footer={footer}
            sort={sort}
            onSortChange={(s) => props.onStateChange({ sort: s })}
            loading={query.isLoading}
            fetchingNext={false}
            hasNext={false}
            onLoadMore={() => undefined}
            selected={selected}
            onSelectedChange={(ids) => setSelection({ sig: signature, ids })}
            onOpenRow={props.onOpenRow}
            onStatusChange={props.onStatusChange}
            api={gridApi}
            empty={empty}
            resourceLabel={t(definition.title)}
          />
        )}
      </div>
      {pendingBulk ? (() => {
        const { action, ids } = pendingBulk;
        const count = action.appliesTo ? action.appliesTo(ids) : ids.length;
        return (
          <ConfirmDialog
            open
            onOpenChange={(o) => { if (!o && !bulkRunning) setPendingBulk(undefined); }}
            title={t(action.confirm!.title)}
            description={t(action.confirm!.body, { count })}
            confirmLabel={t(action.label)}
            cancelLabel={t('common.cancel')}
            destructive={action.destructive}
            pending={bulkRunning}
            onConfirm={() => void runBulk(action, ids, count)}
          />
        );
      })() : null}
    </div>
  );
}
