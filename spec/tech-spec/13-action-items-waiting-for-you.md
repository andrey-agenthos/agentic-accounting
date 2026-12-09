# 13. Action items: the "Čeka vas" (Waiting for you) hub

Business rules: [business 06.3](../business-spec/06-accountant-workspace-and-monthly-overview.md). This file says how it is built. It adds one page type to 11.10 (the action hub, 13.5).

## 13.1 Principle: a read model over the sources, no table
An action item is a *state* of data that already exists (a held email, an open line, an unpaid obligation). It is **computed, never stored**: no `action_item` table, no jobs that create or close items, nothing that can drift from the source. When the cause is fixed the row simply stops matching. (A stored copy would need a close path for every cause; a bug in one would leave a phantom item.)

## 13.2 The source registry
Each source is one module in `apps/api/src/action-items/sources/`, registered in one array. A source is:

```ts
type ActionSource = {
  key: string;                       // 'lines', 'email_held', 'send_failed' ...
  groups: ActionGroup[];             // the groups its rows belong to ('lines' feeds confirm, duplicates and missing)
  permission: Permission;            // who may resolve it (04); a member without it never sees the source and it is not even read
  rows(ctx): Promise<ActionItemRow[]>; // rolled-up rows, read inside the scoped transaction (RLS + assigned-SP filter)
};
```
- The counts are the **sum of `count` over the rows**, so a source cannot disagree with its own rows; there is no separate `count` function.
- A source reads its own tables through its own module's query (no new SQL in `action-items`); it reuses the exact predicate of its source screen, so the counts agree (business 6.3.4). Where a screen already has a count operation (`emailMessages.waiting`, `firmTransactions.summary`), the source calls it.
- Adding a source = one file, one registry line, message keys in both catalogs, a row in business 6.3.2, and a test in the fixture below. Nothing in the web app changes: the tile, the tab and the row come from the registry's metadata.

## 13.3 Operations (contracts registry, read-only)
| Operation | Input | Output |
|---|---|---|
| `actionItems.summary` | none | `{ groups: [{ group, count, tone }], total, waiting_others }`; only the groups the caller may resolve; `waiting_others` is the forwarded-lines figure (outside `total`) |
| `actionItems.list` | `{ group? }` | `{ items: ActionItemRow[] }` for the Sve tab and for groups that use the generic list; every row, most severe first. The list is small (one row per SP and source, one per held email, at most 500), so it is **not paged**: filtering, search and sorting run in the client (`runList`) |

`ActionItemRow`: `{ id, source, group, severity, sp_id|null, sp_name|null, title_key, title_params, count, since|due, link: { to, search } }`. `id` is deterministic (`source:sp_id:period`) so it is stable across refetches and usable as `?item=`. Text is **message keys with params**, never rendered strings (FE rule 8). `link` names the exact place where the item is fixed (business 6.3.4). Client filter fields: `severity`, `group`, `sp_name`, `at`. No bulk actions on the generic list; bulk lives in the specialised tabs.

The line list keeps its own operations (`firmTransactions.list|summary`, `emailMessages.list`); the hub mounts them as tabs. `firmTransactions.summary` stays the source of truth for the matching groups; `actionItems.summary` calls it.

**Approved 2026-12-09 (business 6.7, tech 11.15; not built yet):** a row with an `sp_id` never links into the SP workspace. Its `link` is the hub's own route with the in-place layer in `search`: `{ to: '/attention', search: { tab, sp, task } }` (`obligations_due` and `over_limit` are one row per SP, so both → `sp` alone, which opens the panel with its obligations and limit; built so; a missing statement → `task: 'statement.upload'`). `ActionLinkSchema` does not change. The registry test fails when a `link.to` starts with `/sp/`. Both rows used to link into `/sp/<id>/...`; they no longer do.

## 13.4 Counting, scoping and freshness
- **Units:** matching lines, held emails, unassigned documents, missing statements (one per SP-account-month) and so on. A firm-wide item counts 1.
- **Scope:** every source runs in the caller's scoped transaction and, for ACCOUNTANT, joins the assigned-SP list (04). `permission` is checked once in the registry, before `count`, so an unauthorised source costs no query.
- **Cost:** the badge is polled once a minute for every open session, so `summary` must be cheap: each source's `count` is one indexed aggregate, run in parallel, with run in parallel. The web client keeps the summary 30 s fresh and refetches it every minute and on focus.
- **Invalidation:** the shared `QueryClient` has a `MutationCache.onSuccess` that invalidates the `['firm','action-items']` prefix, so any saved change refreshes the hub with no per-screen code (`app/query-client.ts`).

## 13.5 Page type: the action hub (addition to 11.10)
- **Route:** `/attention` (the existing route; menu row "Čeka vas", first row of the firm menu, `?tab=all|confirm|duplicates|missing|email|send|deadlines|limit|account`).
- **No figure strip.** The tabs are `ListTabs` from `@sp/ui`, passed as the `ListView` `tabs` prop so they sit in toolbar 1 after the title and separator; each count is a `CountBadge` in the group's tone (`all` takes the worst open severity). The muted "Čeka preduzetnika" link (ghost button + muted `CountBadge`, opens `/all-statements?tab=WAITING_SP`) follows the tabs when `waiting_others` > 0.
- **Tabs:** selected value in the URL. The tab list is built from `actionItems.summary`: `all` always, a group tab only when its count is above 0 (with the count as its badge). The active tab is kept in a local "pinned" set while the user is on it, so resolving its last item does not remove it under them; a `?tab=` of a group with count 0 resolves to `all`. Each tab is rendered by a **tab definition** `{ key, label, list: ListDefinition, bodyHeader? }` in `features/attention/tabs.ts`: `confirm`, `duplicates`, `missing` reuse the firm-transaction list definition (with its review sheet); `email` mounts `emailMessagesListDef` (status filter preset to held); `all` and the rest use `actionItemList`. One tab renders one `ListView`; switching tabs changes the definition, so each has its own table key and settings (7.4).
- **No new controls.** Rows, cards, filters and the primary row button are the existing `ListView` pieces; the severity dot uses the status tokens (11.7), tones never as coloured text.
- **Empty state:** the standard list empty state per tab; "Sve je riješeno" when `total` is 0.
- **Banner removal:** once the hub ships, the two shell banners (email import not ready, held mail) are replaced by the **Biro** and **Pošta** groups; the banner component stays for SP-wide states (over the limit, 11.11).

## 13.6 Tests
- Unit per source: count and rows for an empty, a one-item and a many-item fixture; permission and assigned-SP filtering.
- Contract test: `summary.total` equals the sum of the group counts, `waiting_others` is not in it, and each group count equals its source screen's count for the same fixture.
- Resolution test per source: perform the resolving action, assert the item is gone.
- Registry test: every source has a `group`, `permission` and message keys in both catalogs (fails the build otherwise).
- E2E: the AC-6.7 to AC-6.12 scenarios.

## 13.7 Built so far (2026-12-09)
Sources: `lines` (confirm, duplicates, missing; open lines not forwarded to the SP), `email_held` (Pošta), `email_import` (Biro: address not ready), `send_failed` (Slanje), `obligations_due` (Rokovi: unpaid and due within 5 days or late), `over_limit` (Limit: over the limit; the 80/90 percent and projection items wait). Not built yet because their data does not exist: missing statement for a month, SP data for slips and forms, unassigned documents, bills waiting for a scan, credits and quota, trial and payment, the 1011 and annual return "Predato". Each is one more source file and one row in business 6.3.2.
