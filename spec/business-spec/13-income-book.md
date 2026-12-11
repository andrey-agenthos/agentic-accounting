# 13 · Income book (Knjiga prihoda, KPR)

> Depends on: 02, 12, 17. Feeds: 15 (income tax), 06, 07.
> As-is: the book is filled by hand from paid invoices ("add to book" banner). Bank-matched payments did not create book entries. **New: the book fills itself from the bank statement** (and from manual entries), with no human step when the match is CERTAIN.

## 13.1 What the book is
The legal book of **collected income** of a small SP: one row per collected amount, numbered sequentially per year. It is the only source for income tax (slice 15) and the limit (slice 02).

## 13.2 Entry fields
| Field | Rule |
|---|---|
| `year`, `entry_number` | Sequential per SP per year, starting at 1. Numbers are never reused (a deleted entry keeps its number, shown struck through as "Stornirano"). |
| `posted_at` | The collection date: the bank posting date for statement income, the stated date for manual entries. |
| `description` | Generated: `{invoice no} · {customer} · Izvod {statement no}`, or `{payer} · Izvod {no}` for income without an invoice. Editable. |
| Amount columns | `products` (proizvodi), `goods` (roba), `services` (usluge), `other` (ostalo), `financial` (finansijski prihod), and `pdv` (always 0 for a small SP, kept for the over-100k book). `total` = sum. Amounts in BAM. |
| `source` | `STATEMENT` (from a line), `MANUAL` (typed), `INVOICE_MANUAL` ("mark as paid, add to book"), `CASH_REPORT` (daily fiscal cash report, decided Q-MA-03, 13.3a) |
| Links | `statement_line_id`, `invoice_payment_id`, `invoice_id`, `customer_id`, attachment |
| `created_by` | user or `system` |

Column choice: from the invoice's income column (an invoice field, default from the SP setting "Pretežna vrsta prihoda", default `services`). Income without an invoice uses the rule's column or the SP default.

## 13.3 How rows are created
1. **Automatically**, when a statement line resolves to CUSTOMER_PAYMENT, INCOME_NO_INVOICE or INTEREST_IN (AUTO or after confirmation). One payment = one entry. A line split across 2 invoices makes 2 entries.
2. **"Označi kao plaćeno" on an invoice** (cash or a payment not yet on any statement): a dialog asks for date and amount, then "Dodati u knjigu prihoda?" [Da (default) / Ne]. The payment has source MANUAL. When the bank line arrives later, the engine claims the manual payment (IN-C5) and the entry is linked, not duplicated; the date moves to the bank date if it differs (the user is notified).
3. **Manual entry** (button "Novi unos"): for cash income without an invoice, etc.
4. **Always automatic (decided, Q-MA-01).** There is no per-SP switch. Transparency replaces confirmation: every automatic entry is visible and reversible (13.5 "Automatski upisano").

## 13.3a Cash sales (daily fiscal report; decided Q-MA-03)
Small SPs may sell for cash through a fiscal device. This income never appears on a statement as a sale, so it has its own path.
- **"Dnevni izvještaj (gotovina)"** form, opened from the income book and the SP dashboard: date, total cash amount from the fiscal daily report (Z-izvještaj), optional report number, optional photo/PDF of the report (stored, no scan cost), and the column (goods/services, default from the SP setting).
- One entry per date. A second report for the same date asks "Zamijeniti ili dodati?" instead of creating a silent duplicate.
- Bulk entry: a month grid (day → amount) so the accountant can type a whole month from the SP's reports in one screen.
- Entries count toward the yearly limit and income tax exactly like bank income (limit basis is "collected", 02.2).
- **No double counting:** when the SP later deposits that cash, the statement line is classified `CASH_DEPOSIT` (12.1). The matcher proposes linking it to open cash entries (sum of reports since the last deposit, tolerance `matching.cash_deposit_tolerance`, seed 1.00 BAM). A cash deposit never creates income. A deposit with no cash entries behind it goes to review: "Polog gotovine bez dnevnih izvještaja: unesite izvještaje ili označite kao lični polog."
- Needs-attention item (07): "Polog gotovine 1.250,00 KM nije pokriven dnevnim izvještajima."
- Flag per SP `sp.has_fiscal_device` (onboarding step 1, default off). When off, the cash form is hidden but manual entry still works.

## 13.4 Edits and reversals
- Deleting an entry created from a line returns the line to review ("Unos iz knjige obrisan, šta je ova uplata?").
- Undoing a line decision deletes (storno) its entries.
- Editing the amount of a statement-sourced entry is not allowed (the amount comes from the bank). Only the description and column can be edited. Manual entries are fully editable.
- Every change recalculates income tax for that month through December (slice 15), re-evaluates the limit (slice 02) and reopens the month if it was closed (12.5.3).

## 13.5 Screen
- Year selector. Monthly groups with month totals, year total, and running YTD.
- Columns: Rb., Datum, Opis, then only the amount columns that are non-zero this year (all columns in the PDF), then Ukupno and source icon (bank / hand / invoice).
- A row opens a drawer: links to the invoice, statement line and customer, and the history.
- Export: **PDF** in the legal layout (all columns; header with SP name, JIB, address, activity code, year; month subtotals; page numbers; "Ukupno"), plus XLSX and CSV.
- **"Automatski upisano" feed** (on the income book, the SP dashboard and the accountant overview row detail): the entries the system created since the last visit, each with its evidence ("Faktura 2026-014 · iznos jednak · Izvod 14") and two actions: **"U redu"** (acknowledge) and **"Nije u redu"** (undo the line decision, which returns the line to review with the reason noted and lowers the rule's trust, 12.4.3). Unacknowledged auto entries are counted in a badge but never block anything.
- Reconciliation widget: "Uplate na izvodima koje nisu u knjizi: 0" and "Plaćene fakture bez unosa: 0". Both must be 0 for the month to close.

## 13.5a Layouts V1 and V2 (slice 26.3, proposal)
The screen and PDF above are **V1**. **V2** is the official form (`spec/resources/Prilog-Knjiga-prihoda-za-preduzetnika.docx`) over the same entries: form column order and numbers, all amount columns, column 10 without PDV and column 11 PDV, "Doneseno stanje" / "Ukupno za prenos". One firm setting (`income_book_version`) picks the layout; data and actions are identical. For SPs in PDV, collected payments are split into the income column and `pdv` (26.5.4).

## 13.6 Acceptance
- AC-13.1 An AUTO-matched payment of 1,200.00 dated 2026-11-05 creates entry #N in 2026 with services 1,200.00 dated 05.11.2026, without any click.
- AC-13.2 Marking an invoice paid by hand on 2026-11-03 with "add to book" = Da, then importing a statement line of the same payment dated 2026-11-05, results in exactly one entry, dated 05.11.2026, with the source showing both.
- AC-13.3 Deleting entry #7 leaves #8 unchanged. The next new entry is the next free number, and #7 is shown as "Stornirano" in the PDF.
- AC-13.5 Cash reports of 300 + 450 + 500 entered for 3, 4 and 5 November, then a bank cash deposit of 1,250.00 on 6 November: the year's income rises by 1,250.00 once (from the three cash entries). The deposit links to them and creates no entry.
- AC-13.6 A cash deposit of 800.00 with no cash entries since the last deposit goes to review and changes no totals until it is resolved.
- AC-13.4 Changing an entry's amount recalculates the income tax obligations of that month and later months, and their states update on the taxes screen.
