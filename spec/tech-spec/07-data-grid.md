# 07 · Data grid (Excel-like tables)

> **Superseded in part by [11-ui-conventions.md](11-ui-conventions.md) (see 11.14): footer, pagination, density and table settings. File 11 wins.**

> One component, `<DataGrid>` in `packages/ui`, renders **every list** in the app. It is derived from commerce's list framework (`apps/admin/src/shared/list`: `ListDefinition`, `list-table`, `column-chooser`, `bulk-bar`, `list-state`) with the Excel-like behaviour below. A screen declares a **list definition**; it never builds a table.

## 7.1 Behaviour in one paragraph
The grid fills the full width and full height of its page area. The **header row and the footer row are fixed**; **only the body scrolls**, vertically and horizontally, inside one scroll container. Columns can be **resized, reordered, hidden and pinned**, and **sorted** (multi-sort). The layout is remembered per user in **localStorage** through a single `TableSettingsProvider` behind a replaceable storage adapter. Filters come from the **filter builder** (08). Rows load by cursor as you scroll. The footer shows totals for **all rows matching the filter**. Cells can be **navigated with the keyboard** and edited inline.

## 7.2 Layout and scrolling (decided structure)
```
┌ page header (title, count, tabs, actions)                       ┐ not part of the grid
├ toolbar: search · filter chips · +Filter · Views · Display      ┤ not part of the grid
├────────────────────────── DataGrid (fills remaining height) ────┤
│ ▓ sticky header row (top: 0)                                    │
│ ┌ scroll container (overflow: auto both axes) ───────────────┐ │
│ │ pinned-left cols │ scrolling columns …… │ pinned-right cols │ │
│ │ virtualized body rows                                      │ │
│ └────────────────────────────────────────────────────────────┘ │
│ ▓ sticky footer row (bottom: 0): aggregates + loaded/total      │
└─────────────────────────────────────────────────────────────────┘
```
- **One scroll container** holds header, body and footer. The header uses `position: sticky; top: 0`, the footer `position: sticky; bottom: 0`, pinned columns `position: sticky; left/right`. Because they live in the same scroller, horizontal scroll stays perfectly synchronized with no JS scroll syncing.
- The grid is a CSS-grid/flex **`role="grid"` div structure** (not `<table>`), because virtualization plus sticky on both axes is unreliable in table layout. Column widths are CSS custom properties on the grid root (`--col-<id>`), so a resize repaints with no React re-render of every cell.
- The grid root has `height: 100%`, `min-height: 0`, `contain: strict`; the page layout gives it the remaining viewport (`flex: 1; min-height: 0`). No page-level scrolling when a grid is present.
- Header and footer are single rows at fixed height (`--grid-header-h`, `--grid-footer-h`). Body row height is fixed per density (compact 32, comfortable 40, spacious 52 px; final values from the design) so virtualization needs no measurement.
- Row-number/selection gutter is the first pinned-left column (checkbox + optional row number).
- Pinned-column shadow appears only while the body is scrolled horizontally.

## 7.3 Engine
- **TanStack Table v8** (headless) with `manualSorting`, `manualFiltering`, `manualPagination` (the server does the work), `columnResizeMode: 'onChange'`, `enableColumnResizing`, `columnOrder`, `columnPinning`, `columnVisibility`, `columnSizing` state. The component opts out of the Compiler with `'use no memo'` (v8 instance, as commerce FE-70); column definitions are built at module scope from the list definition.
- **TanStack Virtual** for rows always; for **columns** when visible columns > 30. Overscan 8 rows. A `useInfiniteQuery` feeds the rows; when the last virtual row is within 20 rows of the end and `has_next`, fetch the next cursor page.
- Rows are keyed by `id`; the loaded rows array is trimmed to a window of 5,000 rows (older pages are dropped from memory, kept in the Query cache with `maxPages`) when the user scrolls far.

## 7.4 Columns
The list definition declares columns; the framework supplies the behaviour.
```ts
type GridColumn<Row> = {
  key: string;                       // dotted path or accessor key
  header: MessageDescriptor;
  type: 'text'|'money'|'number'|'percent'|'date'|'datetime'|'status'|'code'|'tags'|'person'|'boolean'|'link'|'custom';
  width: { default: number; min: number; max?: number };
  sortable?: boolean;  filterable?: FilterFieldDef;
  align?: 'start'|'end'; pinnable?: boolean; hideable?: boolean;   // default true
  default?: 'visible' | 'hidden'; pinned?: 'left'|'right';
  aggregate?: 'sum'|'count'|'avg'|'min'|'max';                     // footer cell
  editable?: InlineEditDef<Row>;
  render?: (row: Row, ctx: CellContext) => ReactNode;               // only for 'custom'
};
```
- Cell renderers for `money`, `number`, `percent`, `date`, `code`, `status` are the Figure-family and StatusBadge components (06 §6.6, business 21): right-aligned, tabular digits, never ad-hoc.
- **Resize:** drag the header's right edge; double-click auto-fits to content of the loaded rows (capped by `max`); keyboard: focus the header, `Alt+←/→` ± 8 px, `Alt+Shift+←/→` ± 40 px. Minimum widths protect legibility. Widths persist.
- **Reorder:** drag the header (dnd-kit) with a "Move left/right" menu alternative (WCAG 2.5.7). Pinned groups reorder within their group.
- **Pin:** header menu "Pin left / Pin right / Unpin". Max 3 pinned per side.
- **Hide/show:** the **Display** popover = searchable checklist, drag to reorder, pin, density radio, "Reset to default".
- **Sort:** click header cycles asc → desc → none; `Shift+click` adds a secondary/tertiary key (max 3); sort badges show the order number. Sort lives in the URL (`?sort=-posted_at,amount`) and is the server's sort.
- Header cell: label, sort indicator, filter dot if the column has an active filter, resize handle, menu (sort asc/desc, pin, hide, filter this column, autosize).

## 7.5 Keyboard and mouse model (Excel-like, decided scope)
In scope: **single active cell**, arrow navigation, inline edit, row selection, copy as TSV. Out of scope: multi-cell range selection, fill handle, paste of blocks, undo stack (documented non-goals; revisit if needed).
| Key | Action |
|---|---|
| Tab into grid | Focuses the active cell (first cell, or the last one) |
| ← → ↑ ↓ | Move the active cell; scroll it into view (accounting for sticky header/footer/pinned columns) |
| Home / End | First / last cell in the row; `Ctrl+Home/End` first / last row |
| PgUp / PgDn | Move by one viewport of rows |
| Enter | On an editable cell: start edit; in edit: commit and move down. On a non-editable cell: open the row (detail drawer) |
| F2 | Start edit keeping the content |
| Esc | Cancel edit / clear selection |
| Tab / Shift+Tab (in edit) | Commit and move right / left |
| Space | Toggle row selection; `Shift+Space` select range from the anchor row |
| `Ctrl/⌘+A` | Select all loaded rows; then offer "Select all N matching" in the bulk bar |
| `Ctrl/⌘+C` | Copy the active cell value; with rows selected, copy the selected rows' visible columns as TSV (formatted exactly as displayed) |
| `/` | Focus the search box |
| Context menu / `Shift+F10` | Row actions menu |
- ARIA grid pattern: `role="grid"`, `aria-rowcount`/`aria-colcount`, `role="row"`, `role="columnheader"` with `aria-sort`, `role="gridcell"`, roving `tabindex` with `aria-activedescendant` on the grid, `aria-selected` on rows, live region announcing "Row 12 of 4,812".
- Mouse: click selects the active cell; click on the row link area or double-click opens the detail drawer; `Ctrl/⌘+click` row → new tab (rows contain real links); right-click opens the row menu.
- **Inline edit** (`editable`): kinds `text`, `number`, `money`, `date`, `select` (status, category), all built from the shadcn controls. Save sends the update operation with `expected_version`; optimistic with rollback; errors are shown in a cell popover and a toast. Status change directly from the list (business 17.1.3) is the `select` editor rendered as the status pill.

## 7.6 Selection and bulk actions
Checkbox gutter + `Space`. A sticky **bulk bar** (above the footer) appears with the count, "Select all N matching" (server-side `all_matching` request with the same filter), and permission-filtered actions (e.g. mark as paid, assign category, resolve to rule, export). Above `maxSync` (default 100) or "all matching" the action runs as a background job with progress in the job tracker and a result toast with Undo where supported. Destructive bulk actions need an `AlertDialog` confirmation.

## 7.7 Persistence: `TableSettingsProvider` (single provider, replaceable)
**What is stored:** column order, widths, visibility, pinning, density, page/overscan size, and the last sort **when no sort is in the URL**. **Not stored:** filters, search, and saved views (those are URL state and server-side saved views, 08).

```ts
type TableSettings = {
  v: 1;                                   // schema version
  columns: { id: string; width?: number; visible?: boolean; pinned?: 'left'|'right' }[]; // order = array order
  density: 'compact'|'comfortable'|'spacious';
  sort?: { field: string; direction: 'asc'|'desc' }[];
};

interface TableSettingsStorage {          // THE replaceable port
  get(key: SettingsKey): Promise<TableSettings | undefined>;
  set(key: SettingsKey, value: TableSettings): Promise<void>;
  remove(key: SettingsKey): Promise<void>;
  subscribe?(key: SettingsKey, cb: () => void): () => void;   // cross-tab sync
}
type SettingsKey = { userId: string; firmId: string; tableKey: string };
```
- `LocalStorageAdapter` (MVP): key `sp.table.v1:{userId}:{firmId}:{tableKey}`, JSON, **debounced writes (300 ms)**, `storage` event for cross-tab sync, try/catch around quota and disabled-storage (falls back to memory; the grid still works).
- The provider is mounted once in `app/` and exposes `useTableSettings(tableKey, definition)` returning `{ settings, setColumnWidth, setOrder, toggleVisible, setPinned, setDensity, reset }`. **No component reads or writes localStorage directly** (lint rule bans `localStorage` outside the adapter).
- **Replaceability:** swapping to server-side storage means writing a `ServerSettingsAdapter` over a `table_settings` operation and passing it to the provider; nothing in the grid changes. The port is async from day one for this reason.
- **Reconciliation on load:** unknown column ids are dropped; columns added since the settings were saved are appended at their default position; widths are clamped to the definition's min/max; a `v` mismatch runs `migrate(v → current)` or resets. "Reset to default" removes the key.
- Logout clears nothing (settings are per user and device); changing user id changes the key.

## 7.8 Footer
- Fixed one-row footer inside the scroll container. Left: `Loaded 200 of 4,812` (count with `include_total`). Right/under columns: **aggregate cells** (`sum`, `count`, `avg`, `min`, `max`) aligned to their columns, in the Figure family.
- Aggregates are computed **by the server for all rows matching the current filter and search** (`include_aggregates=true`), not by summing the loaded page. With a selection, a second line shows the aggregate of the selected rows (computed client-side from loaded rows when all selected rows are loaded; otherwise requested from the server by ids).
- Money aggregates are per currency; mixed currencies show one chip per currency, never a meaningless sum.
- The footer stays visible during loading and shows a skeleton for aggregates while refetching.

## 7.9 States, performance, accessibility
- States: initial loading (header + skeleton rows, never layout shift), refetching (thin top progress bar), empty (definition's `emptyState` with CTA), filtered-empty ("No results · Clear filters"), error (retry), stale-data banner when an SSE `entity.changed` arrives for loaded rows (soft refresh preserving scroll and active cell).
- Budgets: first paint of 50 rows < 200 ms after data; sustained 60 fps scrolling on 50,000 virtualized rows; column resize at 60 fps (CSS variable, no row re-render); memory flat past 5,000 loaded rows.
- WCAG 2.1 AA: all of 7.5 operable by keyboard, 4.5:1 text contrast, status not by colour only, focus ring ≥ 2 px visible and not hidden under sticky regions (`scroll-padding-top/bottom` = header/footer height, `scroll-padding-left/right` = pinned widths).
- Responsive: below 768 px the same list definition renders as cards (primary column, status, two secondary columns), no grid.

## 7.10 The list definition (per screen)
```ts
defineList<InvoiceRow>({
  tableKey: 'invoices',                      // storage key suffix and saved-view scope
  operation: invoicesList,                   // registry operation with the cursor/sort/filter contract (02 §2.6)
  columns: [...],                            // 7.4
  filterFields: [...],                       // 08
  searchable: ['number','customer.name'],
  statusTabs?: { field: 'status', extra?: [...] },
  defaultSort: [{ field: 'issued_at', direction: 'desc' }],
  bulkActions?: [...], rowActions?: [...], primaryAction?: {...},
  rowHref: (row, base) => `${base}/invoices/${row.id}`,    // opens the detail drawer/route
  emptyState: {...},
});
```
The same definition is used on the server (allowlists for sort/filter/search/aggregate fields, 02 §2.6), so the two cannot drift: a contract test fails if a column's `sortable`/`filterable` is not allowed by the operation.

## 7.11 Screens that use the grid (business slices)
Preduzetnici (06, monthly overview with totals row), Kupci (16), Fakture (17.1), Izvodi and statement lines (11), Review queue list (12.5), Prihodi/KPR (13), Troškovi (14), Obaveze (15), Notifications (18), Audit log (23.3), credit ledger and billing invoices (19). All inherit the behaviour above; each supplies only its definition.

## 7.12 Acceptance criteria
- AC-7.1 With 10,000 matching rows, only the body scrolls; header and footer never move; the page itself does not scroll.
- AC-7.2 Scrolling horizontally keeps header cells aligned with body cells and pinned columns fixed, with no JS scroll sync.
- AC-7.3 Resizing a column updates its width live, persists after reload, and is restored per `(user, firm, table)`; another user or firm on the same browser does not inherit it.
- AC-7.4 Removing a column from the list definition and reloading drops its saved setting without error; adding one shows it at its default position.
- AC-7.5 Replacing `LocalStorageAdapter` with an in-memory test adapter requires no change in `DataGrid` (adapter contract test).
- AC-7.6 Every behaviour in the 7.5 table works with the keyboard alone; axe reports no violations.
- AC-7.7 The footer total equals the server's sum over all filtered rows, not the loaded subset, and changes when the filter changes.
- AC-7.8 Sorting by two columns (Shift+click) produces the same order as the API's `sort` and survives reload via the URL.
- AC-7.9 "Select all N matching" followed by a bulk action sends the filter, not N ids.
- AC-7.10 With `localStorage` disabled, the grid works and settings last for the session.
- AC-7.11 No screen renders a `<table>` or a custom list for tabular data (lint + review).
