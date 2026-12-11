# 14. Bigger SPs, business books, PDV and income book V2 (implementation)

**Status:** proposal (2026-12-11), companion of business slice [26](../business-spec/26-bigger-sps-books-and-pdv.md). Built in the phases of 14.7, each one green (`pnpm typecheck`, tests) and committed on its own.

## 14.1 Prerequisite
The send-run move to `/monthly-obligations`, the per-item unpaid columns and migration `0024_month_filing` must be on `main` first. This slice's migration is `0025_bigger_sps` and it edits `overviewFrom`, `OverviewRowSchema`, `OVERVIEW_LIST_FIELDS` and `features/monthly-obligations/definition.ts` as they are there. 11 (UI conventions) and business 06 are updated in the same change, after that merge, so the two edits do not collide.

## 14.2 Contracts (`packages/contracts`)
- `sps.ts`: `PDV_STATUSES = ['NOT_IN_PDV','IN_PDV']`; `SpFieldsSchema` gains `tax_regime`, `pdv_status` (stored now), `pdv_number` (12 digits, same check as the customer PDV number), `pdv_from` (date). `refineSp` refuses (`SMALL_LUMP_SUM`, `IN_PDV`) with `sp_form.err_pdv_small` and requires the number and date when `IN_PDV`. `small_entrepreneur` leaves `SP_REQUIRED_FIELDS`. `SpRowSchema` gains `pdv_status`, `pdv_number`, `books`.
- `books.ts` (new): `BOOK_KEYS = ['KPR','KR','KPO','KSS']`, `booksFor(regime, pdv)`, `INCOME_BOOK_VERSIONS = ['V1','V2']`, the KR column enum, the operations of the new books.
- `obligations.ts`: `OBLIGATION_KINDS` + `'VAT'` (order `INCOME_TAX, CONTRIBUTIONS, VAT, SERVICE_FEE`), `FILING_KINDS` + `'VAT'`, issue code `vat_unfiled`; `OverviewRowSchema` + `vat`, `vat_status`, `vat_unpaid`, `vat_filed`; `OVERVIEW_LIST_FIELDS` + `vat`, `vat_unpaid`, `vat_filed`.
- `taxes.ts`: `TaxKind` + `'VAT'`, `Breakdown` variant `{ kind: 'VAT', output, input, adjustment, adjustment_reason, credit_in, credit_out, invoices, supplier_invoices }`.
- `invoices.ts`: line `vat_rate`, `vat_exempt_reason`; totals `total_net`, `total_vat`.
- `expenses.ts`: `book_column`, `vat_amount`, `deductible_share`, `book_number`, `supplier_invoice_id`; category `book_column`, `deductible_share`.
- `settings.ts`: firm settings `income_book_version`; SP settings `pdv_status` is no longer the literal `NOT_IN_PDV`.

## 14.3 Database (`0025_bigger_sps`)
| Table | Change |
|---|---|
| `sp` | `pdv_status text NOT NULL DEFAULT 'NOT_IN_PDV'`, `pdv_number text`, check `NOT (tax_regime = 'SMALL_LUMP_SUM' AND pdv_status = 'IN_PDV')`. |
| `sp_regime_period` | `pdv_status`, `pdv_number`; backfill one open row per SP from `registration_date` (or `created_at`). |
| `firm_settings` | `income_book_version text NOT NULL DEFAULT 'V1'` (check `V1`/`V2`). |
| `invoice` / `invoice_line` | `total_net`, `total_vat`, `total_vat_bam` (backfill `total_net = total`, `total_vat = 0`); `invoice_line.vat_amount`, `vat_exempt_reason`. |
| `expense` | `book_column`, `vat_amount`, `book_year`, `book_number`, `status` (`ACTIVE`/`STORNO`), `supplier_invoice_id`, `fixed_asset_id`; source + `DEPRECIATION`, `INVENTORY_SHORTAGE`; class + `VAT_PAYMENT`; backfill numbers per SP and year by `(date, created_at)`; unique `(sp_id, book_year, book_number)`. |
| `expense_category` | `book_column`, `deductible_share`. |
| `supplier_invoice` (new) | 26.7; SP-owned, RLS. |
| `fixed_asset`, `fixed_asset_entry` (new) | 26.8; SP-owned, RLS; unique `(sp_id, year, entry_number)` on entries. |
| `vat_adjustment` (new) | `(sp_id, period, amount, reason)`, one per month. |
| `obligation`, `tax_obligation`, `month_filing` | kind checks + `VAT`. |

Every new table: `firm_id`, `sp_id`, standard columns, composite FK to `sp(id, firm_id)`, forced RLS (the catalog test enforces it, tech 03).

## 14.4 API (`apps/api`)
- **sps / settings:** store `pdv_status`, `pdv_number`; a dated change writes `sp_regime_period` (close the open row, open a new one) in the same transaction; audit `sp.regime_changed`.
- **taxes:** `calculateYear` branches on the regime of the month: `SMALL_LUMP_SUM` as today; `STANDARD` reads the akontacija schedule (`sp_tax_advance(sp_id, amount, valid_from_month)`, same shape as the fee schedule) instead of the brackets; `IN_PDV` months add a `VAT` draft from `calcVat` (pure, in `packages/domain`, unit-tested with the worked example of 26.5.5). The credit chain runs January → December inside `calculateYear` (`credit_out` of M is `credit_in` of M+1; January takes December of the previous year from the stored row). `TaxesTaxCalculator` returns `vat` next to `incomeTax` and `contributions`; `ObligationsService.generate` upserts the third kind.
- **obligations:** `overviewFrom` gains `vat`, `vat_status`, `vat_unpaid` (same `FILTER` pattern as `income_tax_unpaid`), `vat_filed` from `month_filing`, `f_vat_unfiled`, and `data_ok` adds `pdv_number IS NOT NULL` for SPs `IN_PDV`; `month_due` already sums every kind. `monthIssues` maps `vat_unfiled`.
- **email:** `EmailLine.kind` accepts `VAT` (label `obligation.kind.VAT` = "PDV"); the payment block and the slips PDF take the PDV slip from `bih.pdv.slip.*`; a missing account is listed in `missing` (the preview shows it; the email goes without that slip, as today).
- **invoices:** totals computed from lines with `vat_rate`; the PDF model gets a VAT column and totals block when any line has a rate; the issuer block prints the PDV number.
- **income book:** `income_book.pdf { year, version? }` (the firm setting when `version` is absent) renders V1 or V2 with `@react-pdf/renderer` and the official-layout kit of `taxes/forms/official`; the PDV split of 26.5.4 in `effects.service` / `invoices.service` where entries are created from payments.
- **books (new module `apps/api/src/books`):** `expense_book.list|summary|pdf`, `receivables_book.list`, `payables_book.list`, `kpo_book.pdf`, `supplier_invoices.list|get|create|update|delete|link_payment`, `fixed_assets.list|get|create|update|dispose|depreciate`, `fixed_asset_book.list|pdf`, `vat_adjustments.get|set`. KPO rows are a SQL view-like query (`UNION ALL` of invoices and payments with window sums), never stored.
- Permissions: `books:read` (everyone who has `income_book:read`), `books:write` (OWNER, ACCOUNTANT; the SP user reads only).

## 14.5 Web (`apps/web`)
- **Switch:** `useIncomeBookVersion()` reads `firm_settings.income_book_version` (already in the session's firm query). `routes/sp.$spId.income-book.tsx` stays thin: `version === 'V2' ? <IncomeBookV2Page/> : <IncomeBookPage/>`. V2 lives in `features/income-book/v2/` (definition, figures strip, PDF button); V1 files are untouched. Removing either version later is deleting one folder and one branch of the route.
- **Firm settings:** "Knjige" card on `/settings/firm` with two `RadioCard`s (thumbnails of each layout).
- **Nav:** `NavItem` gains `book?: BookKey`; `SP_NAV` adds Knjiga rashoda (`expense-book`), Knjiga potraživanja i obaveza (`receivables-payables`), Knjiga stalnih sredstava (`fixed-assets`) in the "books" group and PDV (`vat`) in the "taxes" group; the shell filters by `sp.books` (and `pdv_status` for PDV).
- **DataGrid:** column groups (a second header row: `GridColumn.group?: MessageKey`) so V2 and the book screens can show "Naplaćeni prihodi od prodaje" over 5-7 and "Plaćeni rashodi" over 5-10. Added to `packages/ui` in the grid's style and documented in 11.4 in the same change. Cards on phones ignore groups.
- **Onboarding / SP settings:** Kategorija as two `RadioCard`s; PDV status `RadioGroup`; PDV number + date revealed when `IN_PDV`; settings ask "Od kog datuma?" in a dialog like the activity type.
- **Monthly obligations:** `vat_unpaid` column before `total_due`, in the card `meta`; overview: `vat` column and the `vat_filed` mark beside the 1007/1002 marks.
- **New screens:** `features/expense-book`, `features/receivables-payables` (tabs + supplier invoice dialog/drawer), `features/fixed-assets` (tabs + asset dialog/drawer, "Obračunaj amortizaciju"), `features/vat` (PDV obligations like Porez na dohodak, adjustment dialog). All `ListView` + `ListDefinition`; every string in `ba` and `en`.

## 14.6 Tests
- Domain: `calcVat` worked example and credit chain; KR column split (VAT, deductible share); depreciation pro rata (AC-26.6); PDV split of payments with the rounding rule (AC-26.5).
- API e2e (Testcontainers, Node 24): create a `STANDARD`/`IN_PDV` SP (AC-26.1/26.2); a PDV month through `obligations.generate` → overview `vat_unpaid`, `total_due`, email preview line (AC-26.3); KPO receivables rows; depreciation run writes KSS + KR rows; RLS catalog covers the new tables; small-SP regression (AC-26.7).
- Web: definitions type-check against the contracts' field allowlists; V1/V2 switch renders both (unit), then a browser check on desktop and phone (AC-26.4).

## 14.7 Phases
1. Category and PDV status: migration (sp, regime period, kinds), contracts, onboarding, SP settings, nav by books.
2. Income book V2 + firm switch + V1/V2 PDFs; DataGrid column groups.
3. PDV: invoice VAT, supplier invoices (minimal: dialog + list, needed for input PDV), `calcVat`, `VAT` kind, overview and monthly-obligations columns, filing mark, email line and slip, PDV screen.
4. Knjiga rashoda.
5. Knjiga potraživanja i obaveza.
6. Knjiga stalnih sredstava.
7. Browser check (desktop + phone), `STATUS.md`.
