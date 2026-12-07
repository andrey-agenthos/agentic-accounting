# 08 · Filter builder and saved views

> **Superseded in part by [11-ui-conventions.md](11-ui-conventions.md) (see 11.14): match-any control, chip text, selection mode. File 11 wins.**

> Derived from commerce `shared/list/filter-builder.tsx`, `filter-chips.ts`, `list-state.ts`, `views/view-menu.tsx` and F25 §12.6-12.7. Same chip model, plus a **match-any** group.

## 8.1 UX
- Toolbar row under the page header: `search (/)` · **active filter chips** · `+ Filter` · **Views** menu · **Display** (columns, density) · refresh.
- **`+ Filter`** opens a popover with a searchable list of the list's filterable fields (grouped, e.g. "Faktura: Status, Kupac, Iznos, Datum"). Choosing a field shows its **typed editor**; applying creates a chip.
- A **chip** reads "Status is Izdata, Poslata ✕"; click edits, ✕ removes, "Clear all" removes all. Active chips are tinted. Chips from fixed status tabs are not shown as chips.
- **AND across chips; OR within a multi-select chip.** An optional **"Match any of these filters"** toggle (shown when 2+ chips exist and the list declares `supportsAny`) switches the combination between chips from AND to OR for the chips marked in the group (one group only; no nesting).

## 8.2 Editors by field type
| Editor | Operators | Used for |
|---|---|---|
| `multi_select` (options, counts when the list supports facets) | in, not in | status, category, source, confidence band, currency |
| `text` | contains, equals, starts with, is empty | name, description, reference (poziv na broj) |
| `number_range` / `money_range` (currency select) | between, ≥, ≤, = | amount, balance |
| `date_range` | presets (today, this month, last month, this quarter, this year, last 30 days), absolute from-to, relative | posted/issue/due dates |
| `entity_picker` (async search, `Command` + `Popover`) | in | customer, supplier, SP, category, member |
| `boolean` | is | has attachment, reviewed, auto-matched |
| `tags` | any of, all of | labels |
All editors are shadcn/Radix controls (FE-48a); amounts and dates use the Figure-family formatting and the BiH input parsing.

## 8.3 Operators by column type
Defined once in `packages/contracts/filter` (shared by the web builder and the server compiler): `eq, neq, in, nin, contains, starts, gt, gte, lt, lte, between, is_null, is_not_null`. A list declares per field which are allowed; the compiler rejects others.

## 8.4 Filter AST (wire format)
```json
{ "and": [
    { "status": { "in": ["ISSUED","SENT"] } },
    { "amount": { "between": ["100.00","500.00"] } },
    { "any": [
        { "customer_id": { "in": ["…"] } },
        { "due_at": { "lt": "2026-12-07" } }
    ]}
]}
```
- Top level is `and` of comparisons and at most one `any` group (depth ≤ 2). Values are strings/booleans/null (money as decimal strings, dates as `YYYY-MM-DD`).
- Validated by Zod in `packages/contracts/filter`; the server compiler (`packages/db/filter`) maps field names to columns **through the list's allowlist**, binds every value as a parameter, and applies RLS as usual. Unknown fields or operators → 422 `FILTER_INVALID`.
- Business rules that depend on config (e.g. "needs attention") are named **virtual fields** the list definition maps to SQL expressions, never client-side logic.

## 8.5 URL and state
- `?filter=<base64url JSON of chips>&sort=-posted_at,amount&q=…&view=<id>&item=<id>` (typed `validateSearch`, as commerce `listSearchSchema`). A damaged `filter` yields no chips, not an error. Cursor (`after`) is not in the URL; scroll position is not persisted.
- Changing filter/sort/search resets the loaded pages and selection. Links are shareable and mean the same thing for another firm member with the same access (a link never widens access: filters are intersected with server-side scoping).
- The signature of `(q, sort, chips)` is the TanStack Query key part.

## 8.6 Saved views
- Stored **server-side** (`saved_view`), because accountants share them across devices and teammates; table **layout** stays in localStorage (07 §7.7).
- A view = `{ name, description, icon/color, scope (firm | sp-type list), visibility (private | firm), definition: { filter, sort, search, columns? } }`. `columns` (visibility/order/widths) is optional per view; if absent the user's local layout applies.
- **Views menu** in the toolbar: shows the active view name (dot when modified), lists "No saved view", "My views", "Firm views", actions: set/remove default, rename, update view, delete (confirm), "Save as new view…". **Save view** appears when the list is narrowed and no view is active; **Update view** when the active view is modified and editable.
- A view referencing a removed field drops it with a notice (commerce §5.1.1). Limits: ≤ 50 private per user per list, ≤ 50 firm-shared per list. Firm-shared views need `views:manage_shared` (OWNER and ACCOUNTANT).
- Built-in views the product ships (non-deletable, from the list definition): e.g. Review queue → "Needs confirmation", "No suggestion", "Auto-resolved this month"; Fakture → "Overdue", "Unpaid"; Izvodi → "Unmatched lines". They behave as fixed status tabs or as read-only saved views per the definition.

## 8.7 Acceptance criteria
- AC-8.1 Adding a status chip filters server-side, appears in the URL, and survives reload and sharing.
- AC-8.2 "Match any" returns the union of the group's chips, verified in SQL tests against the compiler.
- AC-8.3 The compiler rejects a field not in the list's allowlist and never interpolates values into SQL (injection test).
- AC-8.4 Applying a shared view never reveals rows the viewer could not otherwise see.
- AC-8.5 The footer aggregates and "Select all matching" use exactly the same filter AST as the rows.
- AC-8.6 All editors work by keyboard and are announced correctly (axe, role/label tests).
