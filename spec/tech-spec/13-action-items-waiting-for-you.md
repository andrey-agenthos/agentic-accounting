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
| `actionItems.list` | `{ group? }` | `{ items: ActionItemRow[] }` for the modules that use the generic list (and the empty hub); every row, most severe first. The list is small (one row per SP and source, one per held email, at most 500), so it is **not paged**: filtering, search and sorting run in the client (`runList`) |

`ActionItemRow`: `{ id, source, group, severity, sp_id|null, sp_name|null, title_key, title_params, count, since|due, link: { to, search } }`. `id` is deterministic (`source:sp_id:period`) so it is stable across refetches and usable as `?item=`. Text is **message keys with params**, never rendered strings (FE rule 8). `link` names the exact place where the item is fixed (business 6.3.4). Client filter fields: `severity`, `group`, `sp_name`, `at`. No bulk actions on the generic list; bulk lives in the specialised tabs.

The line list keeps its own operations (`firmTransactions.list|summary`, `emailMessages.list`); the hub mounts them as tabs. `firmTransactions.summary` stays the source of truth for the matching groups; `actionItems.summary` calls it.

**Approved 2026-12-09 (business 6.7, tech 11.15; not built yet):** a row with an `sp_id` never links into the SP workspace. Its `link` is the hub's own route with the in-place layer in `search`: `{ to: '/attention', search: { tab, sp, task } }` (`obligations_due` and `over_limit` are one row per SP, so both → `sp` alone, which opens the panel with its obligations and limit; built so; a missing statement → `task: 'statement.upload'`). `ActionLinkSchema` does not change. The registry test fails when a `link.to` starts with `/sp/`. Both rows used to link into `/sp/<id>/...`; they no longer do.

## 13.4 Counting, scoping and freshness
- **Units:** matching lines, held emails, unassigned documents, missing statements (one per SP-account-month) and so on. A firm-wide item counts 1.
- **Scope:** every source runs in the caller's scoped transaction and, for ACCOUNTANT, joins the assigned-SP list (04). `permission` is checked once in the registry, before `count`, so an unauthorised source costs no query.
- **Cost:** the badge is polled once a minute for every open session, so `summary` must be cheap: each source's `count` is one indexed aggregate, run in parallel, with run in parallel. The web client keeps the summary 30 s fresh and refetches it every minute and on focus.
- **Invalidation:** the shared `QueryClient` has a `MutationCache.onSuccess` that invalidates the `['firm','action-items']` prefix, so any saved change refreshes the hub with no per-screen code (`app/query-client.ts`).

## 13.5 Page type: the action hub (addition to 11.10)
- **Route:** `/attention` (menu row "Čeka vas", first row of the firm menu and the staff home page, `/` redirects staff with `review:read` here, others to `/overview`; `?tab=statements|email|month`). A `?tab=` of a group (`confirm`, `duplicates`, `missing`, `send`, `deadlines`, `limit`, as the sources' links still carry) maps to its tab (`toModule` in `features/attention/definition.ts`); the API links do not change.
- **Three tabs, not groups.** `MODULE_OF` maps each group to a tab: the three line groups → `statements` ("Stavke"), `email` → `email` ("Dokumenti"), `send`, `deadlines`, `limit` → `month` ("Mjesec"); `account` maps to none. `moduleTabs(summary)` returns all three in `MODULES` order whenever anything is open (count and worst severity per tab; a tab with nothing is muted with 0) and none when nothing is open (`waiting_others` alone counts as open); `badgeCount` is the menu badge (all groups but `account`).
- **Biro is not in the hub.** The `account` group stays in the API and the summary, but has no tab and no badge. The shell shows a dot on "Postavke biroa" for an OWNER while `summary.groups` has `account` with items; `FirmSettingsLayout` lists the group's rows (`actionItems.list({ group: 'account' })`) as `Banner`s with a link at the top of the settings area.
- **No figure strip, one tab row.** The tabs are `ListTabs` from `@sp/ui`, passed as the `ListView` `tabs` prop so they sit in toolbar 1 after the title and separator; each count is a `CountBadge` in the tab's tone. No "Sve" tab, no link after the tabs.
- **Tabs:** selected value in the URL; with no `?tab=` the first tab with items opens. There is no pinned tab: when the last item is resolved the tabs disappear and the empty state shows.
- **What each tab mounts:** `statements` → `FirmTransactionsPage` with `attentionLineList` and the filter `blocks_send = true` (every open line, the member's `NEEDS_REVIEW` and the SP's `WAITING_SP`), sorted by queue then date, with a Status filter and the two built-in views; `email` → `EmailInboxPage` embedded (held only); `month` → `actionItemList`: it fetches every item (`actionItems.list({})`) and keeps `send`, `deadlines` and `limit` client-side, with the group filter limited to those three. One tab renders one `ListView`, each with its own table key and settings (7.4).
- **One-click rows (`month`).** A right-pinned custom column `action` shows a button where it applies, for a user with `obligations:write`: `obligations_due:*` rows → "Označi plaćeno" (the bulk `markPaid`), `month:tax_unfiled|contributions_unfiled|vat_unfiled:<sp>:<period>` rows → "… prijavljeno" (`setFiling` with kind `INCOME_TAX`, `CONTRIBUTIONS`, `VAT`). The toast offers undo as the bulk actions do; the bulk bar offers the same three filings and paid. Other rows open their in-place panel or task on click.
- **No new controls.** Rows, cards, filters and the primary row button are the existing `ListView` pieces; the severity dot uses the status tokens (11.7), tones never as coloured text.
- **Empty state:** the standard list empty state; "Sve je riješeno" when nothing is open.
- **Banner removal:** once the hub ships, the two shell banners (email import not ready, held mail) are replaced by the Biro items on the settings and the **Dokumenti** tab; the banner component stays for SP-wide states (over the limit, 11.11).

## 13.6 Tests
- Unit per source: count and rows for an empty, a one-item and a many-item fixture; permission and assigned-SP filtering.
- Contract test: `summary.total` equals the sum of the group counts, `waiting_others` is not in it, and each group count equals its source screen's count for the same fixture.
- Resolution test per source: perform the resolving action, assert the item is gone.
- Registry test: every source has a `group`, `permission` and message keys in both catalogs (fails the build otherwise).
- E2E: the AC-6.7 to AC-6.12 scenarios.

## 13.7 Built so far (2026-12-10)
Sources: `lines` (confirm, duplicates, missing; open lines not forwarded to the SP), `email_held` (Pošta), `email_import` (Biro: address not ready), `send_failed` (Slanje), `obligations_due` (Rokovi: unpaid and due within 5 days or late), `over_limit` (Limit: over the limit; the 80/90 percent and projection items wait), `month` (13.8: missing statement, SP data, returns not filed for the working month). Not built yet because their data does not exist: unassigned documents, bills waiting for a scan, credits and quota, trial and payment, the 1011 and annual return "Predato". Each is one more source file and one row in business 6.3.2.

## 13.8 One source for the month: overview and "Čeka vas" (decided 2026-12-10)
Business 6.2.1. The month checks of an entrepreneur live in **one SQL fragment**, `overviewFrom` in `apps/api/src/obligations/overview.repository.ts`. Nothing else computes them.
- **Columns** it derives per SP and month: `statements_ok`, `review_count` (every open line, the send run's OPEN_QUESTIONS), `waiting_sp_count` (the forwarded subset), `data_ok`, `contact_email`, `email_status`, `changed_after_send`, `late_count` (unpaid `obligation` rows of this or an earlier period past `due_date`), `tax_filed` / `contributions_filed` / `vat_filed` (`month_filing`), `over_limit`; for PDV (tech 14) `vat`, `vat_status`, `vat_unpaid`, `vat_due`, `vat_overdue`, and `data_ok` also requires `pdv_number` when `pdv_status = IN_PDV`. From them: `state` (business 6.2.1, in SQL so it filters and sorts) and `open_count` (units, forwarded lines excluded).
- **`issues`** (`OverviewIssue[]`: `{ code, severity, count, blocks }`) is built from those columns in `toOverviewRow` (`monthIssues`), the only mapping from checks to items. The web shows `issues`; it never derives one.
- **"Čeka vas" reads the same:** the `month` source (`apps/api/src/action-items/sources.ts`) calls `OverviewRepository.rows` for the working month (the previous month) and turns the issues that belong to it into rows: `missing_statement`, `missing_data`, `no_contact` → `send` (they stop the send, and the Izvodi module lists statement lines only); `tax_unfiled`, `contributions_unfiled`, `vat_unfiled` → `deadlines`. The other per-SP sources keep their own groups but use the overview's predicates: `lines` the same open-line predicate (forwarded excluded), `obligations_due` the same `obligation` table the overview and the panel pay (it read `tax_obligation` before, so a payment in the panel did not clear the item), `send_failed` the same latest-email rule.
- **Missing statement** shows from the first day of the next month, in both places (`notify.stmt_missing_day` delays only the notification, 18).
- **Test:** for one fixture, the sum of `issues[].count` (forwarded excluded) of each SP's overview row for the working month equals the sum of that SP's `actionItems.list` rows of the matching sources.

### Filing
Table `month_filing` (`firm_id`, `sp_id`, `period`, `kind` `INCOME_TAX|CONTRIBUTIONS|VAT` (VAT: the PDV return, only for an SP in PDV; migration 0027), `filed_on`, standard columns; unique `sp_id, period, kind`; SP-owned RLS as `obligation`). A row means filed; unmarking deletes it. Operation `overview.set_filing` `{ month, sp_ids[1..500], kind, filed }` → `{ changed }`, firm scope, permission `obligations:write`, audited per SP (`month.filed` / `month.unfiled`), ACCOUNTANT limited to assigned SPs (others are ignored, not an error). Its success invalidates `['firm']` (overview, panel and action items).

## 13.9 Steps, deadlines and one task catalog (business 28, approved 2026-12-17; built 2026-12-18 on `claude/statuses-action-items`, not merged)
Business 28 is the rule; this is how it is built. Where 13.3 to 13.8 disagree with it, this section wins.
- **Steps in the month query.** `overviewFrom` derives, next to `state` and `issues`, `steps: { prepare, send, pay, file }`, each `{ state: 'done'|'yours'|'late'|'waiting'|'not_yet', due: date|null, count }` (business 28.3, 28.4). `state` stays one SQL column, the first step not done (`blocked`, `ready`, `late`, `notified`, `unfiled`, `done` keep their keys, so filters, sorts and saved views survive); only its labels and tones change (28.4).
- **The send day** is `notify.email_run_reminder_day` of the month after the period, read once per query. It is the `due` of every `prepare` and `send` task.
- **One catalog.** `MONTH_TASKS` in `packages/contracts` is the table of business 28.5.2: `code → { step, due rule }`. `monthIssues` (the only mapping from checks to items, 13.8) builds from it; the `month`, `obligations_due`, `send_failed` and `over_limit` sources read the same codes. `missing_data` and `no_contact` are one code (`missing_data`, with `title_params.missing: string[]`); `obligations_due` and `obligations_late` are one code; `ready_to_send` is new (state `ready` and not `changed_after_send`).
- **Contract.** `OverviewIssue` and `ActionItemRow` gain `step` (`prepare|send|pay|file|limit`) and `due` (date or null). `severity` stays and is **derived from `due`** in one function (`danger` past it or a failed operation, `warning` within the first value of `notify.due_days_before`, `info` otherwise); no source sets it by hand. `blocks` is removed (`step === 'prepare'`). `count` stays on the row as a figure for the sentence; summaries and badges count **rows** (28.6): `summary.groups[].count` and `open_count` are numbers of tasks.
- **Messages.** One key per sentence and one per button, used by the list and the panel: `task.<code>.title`, `task.<code>.action`; `step.<key>`; `month_step_state.<state>`. The `attention.item.*`, `attention.severity.*` and `overview_issue.*` keys go. A messages test fails when a `ba` value contains a word from the right column of business 28.7.
- **Web.** The "Mjesec" list (`actionItemList`): columns `due` ("Rok", custom cell: late pill, soon pill or plain date), `title_text`, `sp_name`, `step`, `action`; default sort `due` ascending with nulls last; filters `step`, `sp_name`, `due`. Every row has an action button (one click where 13.5 already has one, otherwise it opens the task). A row link carries `focus=<code>` in `search`; the panel scrolls to and highlights that task. The panel replaces `MonthIssues` and the state badge with `MonthSteps` and the tasks grouped by step; filing tasks are listed with their `FilingSwitch` as the button.
- **Old links.** `?tab=send|deadlines|limit` still open "Mjesec"; a saved filter on `group` or `severity` is dropped on load.
- **Tests.** Registry: every month task has a `step`, a `due` rule and both message keys. Contract: for one fixture, the "Mjesec" tab count, `actionItems.list` rows of the month groups and the sum of the overview rows' `open_count` are equal (replaces the unit sum of 13.8). E2E: AC-28.1 to AC-28.7.
