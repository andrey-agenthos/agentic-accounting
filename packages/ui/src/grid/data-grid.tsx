'use no memo';
import type { AggregateFn, ListOutput, SortKey } from '@sp/contracts';
import { SORT_MAX_KEYS } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import {
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, ChevronDown, EyeOff, MoveHorizontal, PinOff, Pin } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn';
import { Checkbox } from '../primitives/form';
import { Money, Figure } from '../primitives/figures';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../primitives/overlay';
import { Skeleton, toast } from '../primitives/misc';
import { cellText, CellValue } from './cells';
import type { Density, GridRow, ListDefinition } from './definition';
import type { ResolvedColumn } from './settings';

export const ROW_HEIGHT: Record<Density, number> = { compact: 36, comfortable: 40, spacious: 52 };
const HEADER_H_PLAIN = 36;
/** With column groups (11.4.1) the header carries the group label above the column title. */
const HEADER_H_GROUPED = 52;
const FOOTER_H = 0;
const GUTTER_W = 44;

const varName = (key: string) => `--col-${key.replace(/[^a-zA-Z0-9]/g, '_')}`;

export type GridApi = {
  setColumnWidth: (id: string, width: number) => void;
  toggleVisible: (id: string) => void;
  setPinned: (id: string, pinned: 'left' | 'right' | null) => void;
  moveColumn: (id: string, toIndex: number) => void;
};

export type DataGridProps<Row extends GridRow> = {
  definition: ListDefinition<Row>;
  columns: readonly ResolvedColumn<Row>[];
  density: Density;
  rows: readonly Row[];
  total: number | undefined;
  aggregates: ListOutput<Row>['aggregates'];
  sort: readonly SortKey[];
  onSortChange: (next: SortKey[]) => void;
  loading: boolean;
  fetchingNext: boolean;
  hasNext: boolean;
  onLoadMore: () => void;
  selected: ReadonlySet<string>;
  onSelectedChange: (next: Set<string>) => void;
  onOpenRow: (row: Row) => void;
  onStatusChange?: (row: Row, columnKey: string, value: string) => void;
  api: GridApi;
  /** Footer bar content (count on the left, pagination on the right). Rendered below the scroll area, always visible. */
  footer?: ReactNode;
  empty: ReactNode;
  resourceLabel: string;
};

export function DataGrid<Row extends GridRow>(props: DataGridProps<Row>) {
  const { definition, density, rows, sort, selected, columns, api } = props;
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState<{ r: number; c: number } | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const anchorRef = useRef<number | null>(null);
  const rowH = ROW_HEIGHT[density];

  const visible = useMemo(() => columns.filter((c) => c.visible), [columns]);
  const left = useMemo(() => visible.filter((c) => c.pinned === 'left'), [visible]);
  const right = useMemo(() => visible.filter((c) => c.pinned === 'right'), [visible]);
  const center = useMemo(() => visible.filter((c) => !c.pinned), [visible]);
  const ordered = useMemo(() => [...left, ...center, ...right], [left, center, right]);
  const grouped = ordered.some((c) => c.def.group);
  const HEADER_H = grouped ? HEADER_H_GROUPED : HEADER_H_PLAIN;

  /* TanStack Table is the headless column/row/selection model; sort, filter, paging are server-driven (manual). */
  const tanColumns = useMemo<ColumnDef<Row>[]>(
    () => ordered.map((c) => ({ id: c.def.key, header: c.def.key, accessorFn: (row: Row) => row[c.def.key] })),
    [ordered],
  );
  const rowSelection = useMemo<RowSelectionState>(() => Object.fromEntries([...selected].map((id) => [id, true])), [selected]);
  const table = useReactTable({
    data: rows as Row[],
    columns: tanColumns,
    getRowId: (r) => r.id,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualFiltering: true,
    manualPagination: true,
    enableRowSelection: true,
    state: { rowSelection },
  });
  const tableRows = table.getRowModel().rows;

  const virtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH,
    overscan: 8,
    scrollMargin: HEADER_H,
    scrollPaddingStart: HEADER_H,
    scrollPaddingEnd: FOOTER_H,
  });
  const items = virtualizer.getVirtualItems();

  useEffect(() => {
    const last = items[items.length - 1];
    if (last && last.index >= tableRows.length - 15 && props.hasNext && !props.fetchingNext) props.onLoadMore();
  }, [items, tableRows.length, props]);

  /* Column widths are CSS variables on the grid root: a resize repaints without re-rendering any cell. */
  const rootStyle = useMemo(() => {
    const style: Record<string, string> = {};
    for (const c of ordered) style[varName(c.def.key)] = `${c.width}px`;
    style['--grid-w'] = `calc(${GUTTER_W}px + ${ordered.map((c) => `var(${varName(c.def.key)})`).join(' + ') || '0px'})`;
    return style as CSSProperties;
  }, [ordered]);

  const leftOffsets = useMemo(() => {
    const out = new Map<string, string>();
    let acc = `${GUTTER_W}px`;
    for (const c of left) {
      out.set(c.def.key, acc);
      acc = `calc(${acc} + var(${varName(c.def.key)}))`;
    }
    return out;
  }, [left]);
  const rightOffsets = useMemo(() => {
    const out = new Map<string, string>();
    let acc = '0px';
    for (const c of [...right].reverse()) {
      out.set(c.def.key, acc);
      acc = `calc(${acc} + var(${varName(c.def.key)}))`;
    }
    return out;
  }, [right]);
  const leftEdge = left[left.length - 1]?.def.key;
  const rightEdge = right[0]?.def.key;
  const pinnedLeftW = `calc(${leftOffsets.size > 0 ? `${[...leftOffsets.values()].pop()} + var(${varName(left[left.length - 1]!.def.key)})` : `${GUTTER_W}px`})`;

  function cellStyle(c: ResolvedColumn<Row>): CSSProperties {
    const base: CSSProperties = { width: `var(${varName(c.def.key)})`, flex: 'none' };
    if (c.pinned === 'left') return { ...base, position: 'sticky', left: leftOffsets.get(c.def.key) };
    if (c.pinned === 'right') return { ...base, position: 'sticky', right: rightOffsets.get(c.def.key) };
    return base;
  }
  const pinClass = (c: ResolvedColumn<Row>) =>
    c.pinned
      ? cn(
          'z-10 bg-inherit',
          c.def.key === leftEdge && 'border-r border-line group-data-[scrolled=true]/grid:shadow-[6px_0_8px_-6px_rgb(16_18_24/0.18)]',
          c.def.key === rightEdge && 'border-l border-line',
        )
      : '';

  /* ---------- sorting ---------- */
  function toggleSort(key: string, additive: boolean) {
    const existing = sort.find((s) => s.field === key);
    let next: SortKey[];
    if (!existing) next = additive ? [...sort, { field: key, direction: 'asc' as const }].slice(0, SORT_MAX_KEYS) : [{ field: key, direction: 'asc' as const }];
    else if (existing.direction === 'asc') next = (additive ? sort : [existing]).map((s) => (s.field === key ? { ...s, direction: 'desc' as const } : s));
    else next = additive ? sort.filter((s) => s.field !== key) : [];
    props.onSortChange(next);
  }
  function setSortExplicit(key: string, direction: 'asc' | 'desc' | null) {
    props.onSortChange(direction ? [{ field: key, direction }] : sort.filter((s) => s.field !== key));
  }

  /* ---------- resize ---------- */
  function startResize(e: React.PointerEvent, c: ResolvedColumn<Row>) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = c.width;
    const min = c.def.width.min;
    const max = c.def.width.max ?? 900;
    const root = rootRef.current;
    let current = startW;
    const move = (ev: PointerEvent) => {
      current = Math.min(max, Math.max(min, startW + ev.clientX - startX));
      root?.style.setProperty(varName(c.def.key), `${current}px`);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      if (current !== startW) api.setColumnWidth(c.def.key, current);
    };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  function autoSize(c: ResolvedColumn<Row>) {
    const sample = rows.slice(0, 200).reduce((m, r) => Math.max(m, cellText(c.def, r, t).length), t(c.def.header).length);
    const width = Math.min(c.def.width.max ?? 900, Math.max(c.def.width.min, Math.round(sample * 7.4 + 36)));
    api.setColumnWidth(c.def.key, width);
  }

  /* ---------- keyboard (tech spec 07 §7.5) ---------- */
  function scrollCellIntoView(r: number, c: number) {
    virtualizer.scrollToIndex(r, { align: 'auto' });
    requestAnimationFrame(() => {
      rootRef.current?.querySelector<HTMLElement>(`[data-cell="${r}-${c}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }
  function move(r: number, c: number) {
    const nr = Math.max(0, Math.min(tableRows.length - 1, r));
    const nc = Math.max(0, Math.min(ordered.length - 1, c));
    setActive({ r: nr, c: nc });
    scrollCellIntoView(nr, nc);
  }
  function toggleRow(index: number, range: boolean) {
    const row = rows[index];
    if (!row) return;
    const next = new Set(selected);
    if (range && anchorRef.current !== null) {
      const [a, b] = [Math.min(anchorRef.current, index), Math.max(anchorRef.current, index)];
      for (let i = a; i <= b; i++) next.add(rows[i]!.id);
    } else {
      if (next.has(row.id)) next.delete(row.id);
      else next.add(row.id);
      anchorRef.current = index;
    }
    props.onSelectedChange(next);
  }
  function copy() {
    const cols = ordered;
    let text = '';
    if (selected.size > 0) {
      text = rows.filter((r) => selected.has(r.id)).map((r) => cols.map((c) => cellText(c.def, r, t)).join('\t')).join('\n');
    } else if (active) {
      const row = rows[active.r];
      const col = ordered[active.c];
      if (row && col) text = cellText(col.def, row, t);
    }
    if (text) void navigator.clipboard?.writeText(text).then(() => toast(t('grid.copied')));
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('button,[role=menuitem],input')) {
      if (e.key !== 'Escape') return;
    }
    const a = active ?? { r: 0, c: 0 };
    const mod = e.metaKey || e.ctrlKey;
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); move(a.r + 1, a.c); break;
      case 'ArrowUp': e.preventDefault(); move(a.r - 1, a.c); break;
      case 'ArrowRight': e.preventDefault(); move(a.r, a.c + 1); break;
      case 'ArrowLeft': e.preventDefault(); move(a.r, a.c - 1); break;
      case 'Home': e.preventDefault(); move(mod ? 0 : a.r, mod ? a.c : 0); break;
      case 'End': e.preventDefault(); move(mod ? tableRows.length - 1 : a.r, mod ? a.c : ordered.length - 1); break;
      case 'PageDown': e.preventDefault(); move(a.r + Math.floor((scrollRef.current?.clientHeight ?? 400) / rowH), a.c); break;
      case 'PageUp': e.preventDefault(); move(a.r - Math.floor((scrollRef.current?.clientHeight ?? 400) / rowH), a.c); break;
      case 'Enter': { e.preventDefault(); const row = rows[a.r]; if (row) props.onOpenRow(row); break; }
      case ' ': e.preventDefault(); toggleRow(a.r, e.shiftKey); break;
      case 'Escape': props.onSelectedChange(new Set()); break;
      case 'a': case 'A': if (mod) { e.preventDefault(); props.onSelectedChange(new Set(rows.map((r) => r.id))); } break;
      case 'c': case 'C': if (mod) { e.preventDefault(); copy(); } break;
      default: break;
    }
  }

  /* ---------- header drag to reorder ---------- */
  function onDrop(e: DragEvent, targetKey: string) {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain');
    setDragOver(null);
    if (!id || id === targetKey) return;
    const index = columns.findIndex((c) => c.def.key === targetKey);
    if (index >= 0) api.moveColumn(id, index);
  }

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const someSelected = !allSelected && rows.some((r) => selected.has(r.id));
  const activeId = active ? `cell-${active.r}-${active.c}` : undefined;

  return (
    <div
      ref={rootRef}
      role="grid"
      tabIndex={0}
      aria-label={props.resourceLabel}
      aria-rowcount={(props.total ?? rows.length) + 1}
      aria-colcount={ordered.length + 1}
      aria-activedescendant={activeId}
      data-scrolled={scrolled}
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        if (!active && e.target === e.currentTarget && tableRows.length > 0) setActive({ r: 0, c: 0 });
      }}
      style={rootStyle}
      className="group/grid flex min-h-0 flex-1 flex-col border-y border-line bg-surface outline-none focus-visible:outline-offset-[-2px]"
    >
      <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={(e) => setScrolled(e.currentTarget.scrollLeft > 2)}
        style={{ scrollPaddingLeft: pinnedLeftW, scrollPaddingTop: HEADER_H, scrollPaddingBottom: FOOTER_H }}
        className="scrollbar-thin absolute inset-0 overflow-auto overscroll-contain"
      >
        <div style={{ width: 'max(100%, var(--grid-w))', minHeight: '100%' }} className="flex flex-col">
          {/* header (sticky top) */}
          <div role="row" aria-rowindex={1} style={{ height: HEADER_H }} className="sticky top-0 z-30 flex border-b border-line bg-[var(--grid-header-bg)] text-[12px] font-medium text-fg-muted">
            <div role="columnheader" style={{ width: GUTTER_W, position: 'sticky', left: 0 }} className="z-10 flex flex-none items-center justify-center bg-[var(--grid-header-bg)]">
              <Checkbox
                checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                onCheckedChange={(v) => props.onSelectedChange(v ? new Set(rows.map((r) => r.id)) : new Set())}
                aria-label={t('grid.select_all')}
              />
            </div>
            {ordered.map((c, i) => {
              const sortIndex = sort.findIndex((s) => s.field === c.def.key);
              const sortKey = sort[sortIndex];
              return (
                <div
                  key={c.def.key}
                  role="columnheader"
                  aria-sort={sortKey ? (sortKey.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', c.def.key)}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(c.def.key); }}
                  onDragLeave={() => setDragOver(null)}
                  onDrop={(e) => onDrop(e, c.def.key)}
                  style={cellStyle(c)}
                  className={cn('group/h relative flex items-center bg-[var(--grid-header-bg)]', grouped && 'items-end pb-2', pinClass(c), dragOver === c.def.key && 'shadow-[inset_2px_0_0_var(--accent)]')}
                >
                  {c.def.group ? (
                    // A run of columns with the same group shares one label, written once on its first column and underlined across the run.
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-5 border-b border-line">
                      {ordered[i - 1]?.def.group !== c.def.group ? <span className="absolute left-3 top-1 whitespace-nowrap text-[11px] text-fg-faint">{t(c.def.group)}</span> : null}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    disabled={!c.def.sortable}
                    onClick={(e) => toggleSort(c.def.key, e.shiftKey)}
                    className={cn('flex min-w-0 flex-1 items-center gap-1 px-3 text-left', c.def.align === 'end' && 'flex-row-reverse text-right', c.def.align === 'center' && 'justify-center text-center', c.def.sortable && 'hover:text-fg')}
                  >
                    <span className="truncate">{t(c.def.header)}</span>
                    {sortKey ? (
                      <span className="inline-flex items-center text-accent">
                        {sortKey.direction === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
                        {sort.length > 1 ? <Figure className="text-[10px]">{sortIndex + 1}</Figure> : null}
                      </span>
                    ) : null}
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" aria-label={t(c.def.header)} className="mr-1 flex size-5 flex-none items-center justify-center rounded-xs text-fg-faint opacity-0 hover:bg-hover hover:text-fg focus-visible:opacity-100 group-hover/h:opacity-100 data-[state=open]:opacity-100">
                        <ChevronDown className="size-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      {c.def.sortable ? (
                        <>
                          <DropdownMenuItem onSelect={() => setSortExplicit(c.def.key, 'asc')}><ArrowUp />{t('grid.sort_asc')}</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setSortExplicit(c.def.key, 'desc')}><ArrowDown />{t('grid.sort_desc')}</DropdownMenuItem>
                          <DropdownMenuSeparator />
                        </>
                      ) : null}
                      {c.pinned ? (
                        <DropdownMenuItem onSelect={() => api.setPinned(c.def.key, null)}><PinOff />{t('grid.unpin')}</DropdownMenuItem>
                      ) : (
                        <>
                          <DropdownMenuItem onSelect={() => api.setPinned(c.def.key, 'left')}><Pin />{t('grid.pin_left')}</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => api.setPinned(c.def.key, 'right')}><Pin />{t('grid.pin_right')}</DropdownMenuItem>
                        </>
                      )}
                      <DropdownMenuItem onSelect={() => autoSize(c)}><MoveHorizontal />{t('grid.fit')}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => api.toggleVisible(c.def.key)}><EyeOff />{t('grid.hide')}</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    tabIndex={-1}
                    onPointerDown={(e) => startResize(e, c)}
                    onDoubleClick={() => autoSize(c)}
                    className="absolute inset-y-0 right-[-3px] z-20 w-[7px] cursor-col-resize after:absolute after:inset-y-1.5 after:left-[3px] after:w-px after:bg-line-strong hover:after:w-0.5 hover:after:bg-accent"
                  />
                </div>
              );
            })}
          </div>

          {/* body (virtualized) */}
          <div className="relative flex-1" style={{ minHeight: virtualizer.getTotalSize() - HEADER_H }}>
            {props.loading && tableRows.length === 0 ? (
              <div aria-hidden>
                {Array.from({ length: 14 }).map((_, i) => (
                  <div key={i} className="flex items-center border-b border-line" style={{ height: rowH }}>
                    <div style={{ width: GUTTER_W }} className="flex-none" />
                    {ordered.map((c) => (
                      <div key={c.def.key} style={{ width: `var(${varName(c.def.key)})`, flex: 'none' }} className="px-3">
                        <Skeleton className="h-3" />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ) : tableRows.length === 0 ? null : (
              items.map((vi) => {
                const row = tableRows[vi.index]!.original;
                const isSelected = selected.has(row.id);
                return (
                  <div
                    key={row.id}
                    role="row"
                    aria-rowindex={vi.index + 2}
                    aria-selected={isSelected}
                    style={{ height: rowH, transform: `translateY(${vi.start - HEADER_H}px)`, width: 'max(100%, var(--grid-w))' }}
                    className={cn(
                      'absolute left-0 top-0 flex border-b border-line text-[13.5px]',
                      isSelected ? 'bg-[var(--grid-row-selected)]' : 'bg-surface hover:bg-[var(--grid-row-hover)]',
                    )}
                  >
                    <div role="gridcell" style={{ width: GUTTER_W, position: 'sticky', left: 0 }} className="z-10 flex flex-none items-center justify-center bg-inherit">
                      <Checkbox checked={isSelected} onCheckedChange={() => toggleRow(vi.index, false)} aria-label={t('grid.select_row')} />
                    </div>
                    {ordered.map((c, ci) => {
                      const isActive = active?.r === vi.index && active.c === ci;
                      const primary = c.def.key === definition.card.title;
                      return (
                        <div
                          key={c.def.key}
                          id={`cell-${vi.index}-${ci}`}
                          data-cell={`${vi.index}-${ci}`}
                          role="gridcell"
                          aria-selected={isActive || undefined}
                          onClick={(e) => {
                            setActive({ r: vi.index, c: ci });
                            // A click on the row opens the detail sheet, except on controls (editable status, checkbox).
                            if (!(e.target as HTMLElement).closest('button,[role=menuitem],[role=combobox],input')) props.onOpenRow(row);
                          }}
                          style={cellStyle(c)}
                          className={cn(
                            'flex items-center overflow-hidden px-3',
                            c.def.align === 'end' && 'justify-end text-right',
                            c.def.align === 'center' && 'justify-center text-center',
                            pinClass(c),
                            isActive && 'outline outline-2 -outline-offset-2 outline-[var(--grid-cell-focus)]',
                          )}
                        >
                          {primary ? (
                            <button type="button" className="min-w-0 truncate text-left font-medium hover:text-accent hover:underline" onClick={(e) => { e.stopPropagation(); setActive({ r: vi.index, c: ci }); props.onOpenRow(row); }}>
                              <CellValue col={c.def} row={row} t={t} onStatusChange={props.onStatusChange} />
                            </button>
                          ) : (
                            <CellValue col={c.def} row={row} t={t} onStatusChange={props.onStatusChange} />
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
            {props.fetchingNext ? <div className="sticky left-0 py-2 text-center text-[12px] text-fg-faint">…</div> : null}
          </div>

        </div>
      </div>
      {/* empty state: an overlay on the visible viewport (below the header), so it stays centred however wide the columns scroll */}
      {!props.loading && tableRows.length === 0 ? (
        <div style={{ top: HEADER_H }} className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center overflow-hidden px-4 py-16">
          <div className="pointer-events-auto">{props.empty}</div>
        </div>
      ) : null}
      </div>
      <div className="flex h-10 flex-none items-center justify-between gap-3 border-t border-line-strong bg-[var(--grid-footer-bg)] px-3.5 text-[12.5px] text-fg-muted">
        {props.footer}
      </div>
    </div>
  );
}

export function AggregateCell({ fn, value, type }: { fn: AggregateFn; value: string | Record<string, string>; type: string }) {
  const t = useT();
  const label = fn === 'sum' ? 'Σ' : fn === 'avg' ? 'ø' : fn === 'count' ? '#' : fn;
  if (typeof value === 'object') {
    return (
      <span className="flex flex-col items-end leading-tight">
        {Object.entries(value).map(([currency, amount]) => (
          <span key={currency} className="whitespace-nowrap text-fg"><span className="mr-1 text-fg-faint">{label}</span><Money amount={amount} currency={currency} /></span>
        ))}
      </span>
    );
  }
  void t;
  return (
    <span className="whitespace-nowrap text-fg">
      <span className="mr-1 text-fg-faint">{label}</span>
      {type === 'money' ? <Money amount={value} /> : <Figure>{value}</Figure>}
    </span>
  );
}
