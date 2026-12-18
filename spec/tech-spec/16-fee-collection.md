# 16. Fee collection ("Naplata")

Business rules: [business 29](../business-spec/29-fee-collection.md). This file says how it is built. **Status: built 2026-12-18 on `claude/fee-collection`; 16.9 lists where the build differs from the text above.**

## 16.1 What exists and what is missing
| Piece | Today | Gap |
|---|---|---|
| Charges | `obligation` rows, `kind = 'SERVICE_FEE'`, one per SP and service month (`period`), `due_date` = `fee.due_day` of M+1 (business 8.1) | none |
| Schedule | `fee_schedule` (dated), `fees.schedule`, `fees.set_schedule` | none |
| Payment state | `obligation.paid_amount`, `status`, and **one** `paid_on`, `paid_via`, `statement_line_id` | **no payment history**: a second partial payment overwrites the first's date and source. The Kartica (29.8) and "Priliv u mjesecu" (29.2) need every payment with its date |
| Statement payments | `ObligationsService.recordStatementPayment` (matching OUT-C8, 12.3.5) | writes no history row |
| Manual payments | `obligations.mark_paid` / `unmark_paid` per charge | no split across charges |
| Report | `fees.report` (one service month, per SP), no screen | superseded by 16.4 |
| Coverage | overview row `statements_through`, `statements_ok` | reused for "Nije potvrđeno" |

## 16.2 Data: `obligation_payment` (migration 0038; numbered 0037 in the proposal)
One row per payment received on a charge. In this slice it is written **for `SERVICE_FEE` only**; contributions, income tax and PDV keep their mirror logic (`mirrorLinePayment`) untouched. Extending it to every kind is a later, separate change.

```
obligation_payment
  standard columns (id, firm_id, created_at/by, updated_at/by, version)
  sp_id          uuid not null           -- FK (sp_id, firm_id) → sp
  obligation_id  uuid not null → obligation(id) on delete cascade
  amount         numeric(14,2) not null  check (amount > 0)
  paid_on        date not null
  source         text not null           check (source in ('MANUAL','STATEMENT'))
  statement_line_id uuid null
  note           text null               -- "gotovina", "privatni račun" (max 300)
  allocation_id  uuid null               -- groups the parts of one "Evidentiraj uplatu" (16.5)
  index (obligation_id), index (sp_id, paid_on)
  unique (obligation_id, statement_line_id) where statement_line_id is not null
```
- RLS on `firm_id` and `sp_id` like every SP-owned table (tech 03); the catalog test covers it.
- **`obligation.paid_amount` stays** and remains what every existing reader uses. For `SERVICE_FEE` it must always equal `sum(obligation_payment.amount)`; a test asserts it after every write path. `paid_on` / `paid_via` / `statement_line_id` on the obligation keep meaning "the latest payment", so Pregled, the email and the slips are unaffected.
- **Backfill** in the migration: for every `SERVICE_FEE` obligation with `paid_amount > 0`, one row (`amount = paid_amount`, `paid_on = coalesce(paid_on, updated_at::date)`, `source = coalesce(paid_via, 'MANUAL')`, `statement_line_id`). History before the migration is therefore one row per charge; stated in the release note.

### Write paths (all in `ObligationsService`, one transaction each)
| Path | Change |
|---|---|
| `recordStatementPayment` (kind SERVICE_FEE) | insert a `STATEMENT` row for the line's amount; then update the obligation as today. Use `Decimal`, not `Number`, for the sum (the current `Number` arithmetic is a money-rule violation; fix it here) |
| Undo of a matched fee line (matching effects undo) | delete the rows with that `statement_line_id`; recompute `paid_amount`, `status`, and the "latest" fields from the remaining rows |
| `markPaid` (kind SERVICE_FEE) | insert a `MANUAL` row for the amount added (new paid − old paid) |
| `unmarkPaid` | delete the `MANUAL` rows of the charge (today it already resets the whole charge and refuses when `paid_via = STATEMENT`; keep that rule) |
| `fees.record_payment` (new, 16.4) | rows per allocated charge sharing one `allocation_id` |
| `waive` | no rows; a waived charge keeps its earlier payment rows |

A small helper `recomputeFromPayments(tx, obligationId)` sets `paid_amount`, `status` (`statusOf`), `paid_on`/`paid_via`/`statement_line_id` (latest row) and bumps `version`. Every fee write path ends with it, so the cache cannot drift.

## 16.3 Read model (no other new tables)
One SQL module `apps/api/src/obligations/fees-collection.sql.ts`, used by the three reads below. Definitions (business 29.2), all over `obligation` where `kind = 'SERVICE_FEE'`, joined to `obligation_payment`:
- **collection month** of a charge = `to_char(due_date, 'YYYY-MM')` (R-29.2).
- **open** = `amount − paid_amount` when status in (`OPEN`, `PAID_PARTLY`), else 0. WAIVED excluded everywhere except the Kartica (R-29.3).
- **arrears** for collection month C = open of charges with `due_date < first day of C`.
- **cash in** for C = `sum(obligation_payment.amount) where paid_on in C`.
- **age** = `today − due_date` (Europe/Sarajevo "today" from `config/today.ts`), buckets `not_due | d1_30 | d31_60 | d61_90 | d90_plus`.
- **state** (business 29.5): computed in SQL with the SP's statement coverage. Coverage comes from the same expression the overview uses for `statements_through` (extract it into a shared SQL fragment rather than copying it). `NOT_CONFIRMED` when `due_date < today` and (`statements_through` is null or `< due_date`).
- **projection** (R-29.7): for a C with no charges yet, `sum(fee_schedule.amount)` valid for service month C−1 over SPs with status ACTIVE or PAUSED. Same predicate as `chargeableSps` + `feeFor`.

Scope: the firm transaction (RLS); for an ACCOUNTANT (when allowed, 16.6) the same `sp_assignment` filter as `fees.report`.

## 16.4 Operations (contracts `packages/contracts/src/fees.ts`)
| Operation | Method, path | Permission | Input → output |
|---|---|---|---|
| `fees.collection_summary` | POST `/firm/fees/collection/summary` | `fees:read` | `{ month }` → `{ month, projected: boolean, expected, collected, remaining, arrears, arrears_sps, cash_in, cash_in_count, not_confirmed_sps, aging: { not_due, d1_30, d31_60, d61_90, d90_plus }, trend: [{ month, expected, collected }] (12), due_date }`. `mcp: { expose: true }` |
| `fees.collection_list` | POST `/firm/fees/collection/query` | `fees:read` | standard list input (filter AST, sort, page; tech 02) + `month` → rows `FeeCollectionRow`; tab counts for `all | owing | paid | no_fee`. `mcp: { expose: true }` |
| `fees.ledger` | GET `/sp/:spId/fees/ledger?limit=` | `fees:read` | → `{ sp, current_fee: { amount, from_month } \| null, totals: { charged, paid, waived, owed }, items: [{ obligation_id, version, period, due_date, amount, paid_amount, state, waived: { reason, by, at } \| null, payments: [{ id, amount, paid_on, source, statement_line_id, note }], balance }] }` |
| `fees.record_payment` | POST `/sp/:spId/fees/payments` | `obligations:write` + `fees:read` | `{ amount, paid_on, note?, preview: boolean, expected_versions: Record<obligationId, version> }` → `{ allocation: [{ obligation_id, period, amount, settles: boolean }], owed_after }`. `preview: true` writes nothing (the dialog shows the split, 29.8). Errors: `AMOUNT_EXCEEDS_DEBT` (params `{ owed }`), `VERSION_CONFLICT`, `VALIDATION_FAILED`. Event `fee.payment_recorded`, audited |
| `fees.mark_paid_bulk` | POST `/firm/fees/collection/mark-paid` | `obligations:write` + `fees:read` | `{ month, sp_ids (≤ 500), paid_on }` → `{ paid: n, skipped: n }`: for each SP the charge due in `month`, remaining amount, via the same code as `markPaid`. SPs out of scope or already paid are skipped, not errors |

- `FeeCollectionRow`: `{ sp_id, sp_name, sp_jib, sp_status, assignee_id|null, fee_amount|null, obligation_id|null, version|null, charged, paid, state, due_date|null, arrears, arrears_months, owed, oldest_period|null, oldest_days|null, age_bucket, last_payment: { paid_on, amount, source } | null, statements_through|null }`. Money as decimal strings.
- Filterable/sortable fields are declared in the contract's field map like `overview.list` (`owed`, `fee_amount`, `state`, `age_bucket`, `assignee_id`, `sp_status`, `sp_id`).
- `fees.report` stays (MCP and callers exist) and is marked deprecated in its doc comment.
- Waive and unmark reuse `obligations.waive` / `obligations.unmark_paid`; the web client invalidates the fee queries after them.

### Allocation (`fees.record_payment`)
Open charges of the SP (`OPEN`, `PAID_PARTLY`), ordered by `period` ascending; take `min(remaining, open)` from each until the amount is used. Rows locked `FOR UPDATE` in that order; each `expected_versions[id]` must match or the whole call fails with `VERSION_CONFLICT` (the dialog re-reads and shows the new split). All rows share one `allocation_id`. Amount > total open → `AMOUNT_EXCEEDS_DEBT` (Q-FC-04). `Decimal` arithmetic throughout.

## 16.5 Permissions and settings
- New permission `fees:read` in `packages/contracts/src/permissions.ts`: granted to OWNER. Granted to ACCOUNTANT **only** when the firm setting `fees.accountants_see_collection` is true; resolved where role permissions are computed for a session (tech 04), so the menu, the route guard and the API agree. Accountant reads are then limited to assigned SPs (16.3).
- Firm setting `fees.accountants_see_collection: boolean` (default false) in the firm settings schema and Settings → Naknade (business 19), OWNER only.
- MCP tools inherit `fees:read`; an OAuth token of an accountant without it gets no Naplata tools.

## 16.6 Web
- Route `src/routes/fees.tsx` (thin) → `src/features/fees/`:
  - `definition.ts`: `feeCollectionList: ListDefinition<FeeCollectionRow>` (columns, filters, `statusTabs` on the tab key, built-in views of 29.4.2, bulk action, phone card fields). `tableKey: 'fee-collection'`.
  - `fees-page.tsx`: `ListView` with the month select in the header (`MonthSelect`, `?month=`), the `summary` slot built from `StatStrip` / `StatTile` / `StatBreakdown` / `StatNote` / `StatBand` only (11.3). Tiles that filter set chips in the URL; the active one gets `aria-pressed`.
  - `ledger-sheet.tsx`: the Kartica (`?item=<spId>`), a detail sheet (11.8); ledger lines use the DataGrid in compact mode only if 11 allows it in sheets, otherwise the sheet's row list primitive as other sheets do.
  - `record-payment-dialog.tsx`: RHF + Zod, `MoneyInput`, `DatePicker`; calls `fees.record_payment` with `preview: true` (debounced) to show the split, then without. Open state `?new=payment&item=<spId>`.
  - "Postavi naknadu" / "Izmijeni naknadu" open the existing fee dialog from SP settings (reuse the component; move it to `features/shared` if it is not reachable).
- `src/api`: `useFeeCollectionSummary`, `useFeeCollectionList`, `useFeeLedger`, `useRecordFeePayment`, `useMarkFeesPaidBulk`. Mutations invalidate: fee queries, `overview.*`, `obligations.list` of the SP, email-run readiness, action items.
- Menu: firm menu row **Naplata** (lucide `HandCoins`) under Preduzetnici, shown when the session has `fees:read`. Phone: in the "Više" sheet, not a bottom tab.
- Preduzetnici list: hidden column `fee_owed` ("Dug za naknadu") fed from the same SQL fragment; click opens `/fees?item=<spId>`.
- Entrepreneur panel (6.7.2): the arrears line when `fees:read` and arrears > 0.
- Messages: `fees.*` keys in `ba` (source) and `en`; status words added to the shared status map per business 28 (`fee_state.*`).
- No new primitives are expected. If the paired bars of `StatBand` need a second series, extend `StatBand` in `packages/ui` and note it in tech 11.

## 16.7 Tests
- **api e2e** (`apps/api/src/obligations/fees-collection.e2e.test.ts`): AC-29.1 to 29.10 on a fixture of five SPs (paid, partly paid, two months arrears, no statements past the due date, no fee schedule, one CLOSED with debt); RLS: another firm's rows never appear; accountant with and without the setting.
- **Invariant test**: after each write path of 16.2 (statement match, statement unmatch, mark, unmark, record_payment, bulk), `paid_amount = sum(payments)` for every SERVICE_FEE obligation.
- **Migration test**: backfill produces one row per paid fee charge with the same total.
- **Contract tests**: `Decimal` money in allocation (0.10 + 0.20 cases), `AMOUNT_EXCEEDS_DEBT` params.
- **MCP**: one call per new exposed tool in the per-tool e2e (the coverage test fails otherwise).
- **web**: definition test (columns, tabs, views map to contract fields), record-payment dialog shows the preview split and the over-debt error.
- **Browser** (tech 10 definition of done): Naplata at desktop and phone width, `ba` and `en`, owner; accountant with the setting on; the Kartica and the payment dialog submitted once. Record in `docs/ui-verification.md`.

## 16.8 Order of work
1. Migration 0038 + `obligation_payment` + write paths + invariant test (no UI change; Pregled must stay identical).
2. Read model and the four operations + e2e.
3. Permission and firm setting.
4. Web: page, strip, table, Kartica, payment dialog, menu, Preduzetnici column, panel line.
5. Browser check, STATUS.md row, spec status to "built".

## 16.9 As built (2026-12-18)
Where the build differs from 16.2 to 16.8; the code is the reference.
- **Permission (16.5).** `fees:read` is a static permission of OWNER and ACCOUNTANT in `ROLE_PERMISSIONS`; SP_USER does not have it. The firm setting `firm_settings.fees_accountants_see_collection` (default false) is checked in `FeesCollectionService`: an accountant gets `FORBIDDEN` while it is off, and only the entrepreneurs of `sp_assignment` while it is on. The web hides the menu row the same way. All five operations use `fees:read` (both roles that have it also have `obligations:write`).
- **Over-debt error (16.4).** No new code: `VALIDATION_FAILED` with the field error `amount: fees.err_exceeds_debt` and `params.owed`. Other field errors: `fees.err_amount`, `fees.err_future_date`.
- **`fees.record_payment` (16.4).** No `expected_versions`: the open charges are locked `FOR UPDATE` oldest first inside the transaction and paid with the versions read under the lock, so a concurrent change waits instead of failing. Each part goes through `ObligationsService.markPaid` with one `allocation_id` for the whole payment; audit `fee.payment_recorded`.
- **`fees.ledger`** has no `limit`; it returns every charge (a few per year per entrepreneur). `fees.collection_list` returns no tab counts.
- **Dialog URL (16.6).** `?item=<spId>&new=1` (the shared `new` flag of list routes), not `?new=payment`.
- **Figures strip (16.6).** Four `StatTile`s (expected, collected, remaining, earlier unpaid), then footer rows: the aging bar as `StatBreakdown inline` (new variant, tech 11.3), the projection and not-confirmed notes, the cash-in note, and a `StatBand` with the 12 collection months as whole-KM figures like the income book (no paired bars, no new primitive).
- **Phones.** A list's figures strip scrolls away with the cards (`CardList` `header`, tech 11.11); before this it stayed fixed and a tall strip left no room for the list.
- **Not built:** the hidden "Dug za naknadu" column of Preduzetnici and the arrears line of the entrepreneur panel (29.9). Fee detection from the SP's statement is a separate slice (business 29.14).
- **Migration 0038** also back-fills one `obligation_payment` per already-paid fee charge (`source` = its `paid_via`, date = `paid_on` or the update date), so the history equals `paid_amount` from the start; the e2e test asserts that invariant.

## 16.10 Planned: fee payments from the entrepreneur's statement (business 29.11 item 5)
Not started; build only when the user asks.
- **Hook point.** Where a statement line of an SP is matched or booked (`apps/api/src/matching`), a line that goes out to one of the firm's bank accounts with the fee purpose or the slip reference is a fee payment. Call `ObligationsService.recordStatementPayment(tx, scope, { spId, lineId, amount, paidOn })`; it exists and writes `obligation_payment` rows with `source = STATEMENT` and the line id. On unmatch, re-match or delete, call `releaseStatementPayment(tx, scope, { spId, lineId })`. Both already keep `paid_amount` equal to the payments.
- **Allocation.** Oldest open `SERVICE_FEE` charge first, as `fees.record_payment`. An amount above everything open: the rest stays unallocated and the line goes to review (no paying ahead, Q-FC-04).
- **Idempotency.** The unique index `obligation_payment_line_uq` (obligation, statement line) stops a double record; a re-import of the same statement changes nothing.
- **Books.** The same line creates the expense "Knjigovodstvene usluge" in the SP's books (business 12.3.5); a manual payment still creates none (Q-FC-06).
- **Tests.** API e2e: match, partial, over the debt, unmatch, re-match, re-import. Naplata then shows the payment with source "Izvod" and the charge leaves "Nije potvrđeno".

