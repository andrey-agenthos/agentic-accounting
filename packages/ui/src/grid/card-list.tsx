'use no memo';
import type { ListOutput } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Skeleton } from '../primitives/misc';
import { CellValue } from './cells';
import { AggregateCell } from './data-grid';
import type { GridColumn, GridRow, ListDefinition } from './definition';

/**
 * The phone alternative to the table (tech spec 07 §7.9): the SAME list definition rendered as cards.
 * Title + amount on top, subtitle + status below, a few labelled facts at the bottom. A sticky summary bar
 * replaces the table footer, so totals are still always visible.
 */
export function CardList<Row extends GridRow>({
  definition,
  rows,
  total,
  aggregates,
  loading,
  fetchingNext,
  hasNext,
  onLoadMore,
  onOpenRow,
  onStatusChange,
  empty,
  header,
}: {
  definition: ListDefinition<Row>;
  rows: readonly Row[];
  total: number | undefined;
  aggregates: ListOutput<Row>['aggregates'];
  loading: boolean;
  fetchingNext: boolean;
  hasNext: boolean;
  onLoadMore: () => void;
  onOpenRow: (row: Row) => void;
  onStatusChange?: ((row: Row, columnKey: string, value: string) => void) | undefined;
  empty: ReactNode;
  /** Scrolls away with the cards (the list's figures strip on a phone, tech 11.11). */
  header?: ReactNode;
}) {
  const t = useT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  useLayoutEffect(() => {
    const el = headerRef.current;
    if (!el) { setHeaderHeight(0); return; }
    const ro = new ResizeObserver(() => setHeaderHeight(el.offsetHeight));
    ro.observe(el);
    setHeaderHeight(el.offsetHeight);
    return () => ro.disconnect();
  }, [!!header]);
  const byKey = new Map<string, GridColumn<Row>>(definition.columns.map((c) => [c.key, c]));
  const card = definition.card;
  const col = (k: string | undefined) => (k ? byKey.get(k) : undefined);
  const titleCol = col(card.title);
  const subCol = col(card.subtitle);
  const amountCol = col(card.amount);
  const badgeCol = col(card.badge);
  const metaCols = (card.meta ?? []).map(col).filter((c): c is GridColumn<Row> => !!c);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 112,
    overscan: 6,
    gap: 8,
    scrollMargin: headerHeight,
  });
  const items = virtualizer.getVirtualItems();

  useEffect(() => {
    const last = items[items.length - 1];
    if (last && last.index >= rows.length - 8 && hasNext && !fetchingNext) onLoadMore();
  }, [items, rows.length, hasNext, fetchingNext, onLoadMore]);

  const aggAll = definition.columns.filter((c) => c.aggregate && aggregates?.[c.key] !== undefined);
  // The bar's sums carry no label: when the card's amount has one, show that alone so it reads as the cards' total.
  const amountAgg = aggAll.find((c) => c.key === card.amount);
  const aggCols = amountAgg ? [amountAgg] : aggAll.slice(0, 2);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        {header ? <div ref={headerRef} className="-mx-3">{header}</div> : null}
        {loading && rows.length === 0 ? (
          <div className="flex flex-col gap-2 pt-1">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="rounded-lg border border-line bg-surface p-3">
                <Skeleton className="mb-3 h-4 w-2/3" />
                <Skeleton className="mb-2 h-3 w-1/2" />
                <Skeleton className="h-3 w-full" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex justify-center py-12">{empty}</div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {items.map((vi) => {
              const row = rows[vi.index]!;
              return (
                <div
                  key={row.id}
                  ref={virtualizer.measureElement}
                  data-index={vi.index}
                  style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vi.start - headerHeight}px)` }}
                >
                  <article
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenRow(row)}
                    onKeyDown={(e) => { if (e.key === 'Enter') onOpenRow(row); }}
                    className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3 text-left shadow-[0_1px_0_rgb(16_18_24/0.03)] active:bg-hover"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[14px] font-semibold">
                          {card.renderTitle ? card.renderTitle(row) : titleCol ? <CellValue col={titleCol} row={row} t={t} /> : null}
                        </div>
                        {subCol ? (
                          <div className="mt-0.5 truncate text-[12.5px] text-fg-muted">
                            <CellValue col={subCol} row={row} t={t} />
                          </div>
                        ) : null}
                      </div>
                      {amountCol ? (
                        <div className="flex-none text-[15px] font-medium">
                          <CellValue col={amountCol} row={row} t={t} />
                        </div>
                      ) : null}
                    </div>
                    {badgeCol || metaCols.length > 0 ? (
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-[12px] text-fg-muted">
                          {metaCols.map((m) => (
                            <span key={m.key} className="inline-flex items-center gap-1">
                              <span className="text-fg-faint">{t(m.header)}</span>
                              <CellValue col={m} row={row} t={t} />
                            </span>
                          ))}
                        </div>
                        <div className="flex flex-none items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          {badgeCol ? <CellValue col={badgeCol} row={row} t={t} onStatusChange={onStatusChange} /> : null}
                        </div>
                      </div>
                    ) : null}
                    {card.action ? (
                      <div className="flex justify-end empty:hidden" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                        {card.action(row)}
                      </div>
                    ) : null}
                  </article>
                </div>
              );
            })}
          </div>
        )}
        {fetchingNext ? <div className="py-3 text-center text-[12px] text-fg-faint">…</div> : null}
      </div>

      {/* sticky summary bar = the footer of the table */}
      <div className="flex flex-none items-center justify-between gap-3 border-t border-line-strong bg-subtle px-4 py-2 text-[12.5px] text-fg-muted">
        <span className="whitespace-nowrap">{total !== undefined ? t('grid.loaded', { loaded: rows.length, total }) : ''}</span>
        <span className="flex min-w-0 items-center gap-3 overflow-x-auto no-scrollbar">
          {aggCols.map((c) => (
            <AggregateCell key={c.key} fn={c.aggregate!} value={aggregates![c.key]!} type={c.type} />
          ))}
        </span>
      </div>
    </div>
  );
}

export { ChevronRight };
