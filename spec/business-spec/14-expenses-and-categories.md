# 14 · Expenses and category management

> Depends on: 12, 09. Feeds: 07 (dashboard), 06.
> For a **small** SP, expenses are **not tax-deductible** (income tax is on collected income). They are tracked for business insight, for the accountant, and for the future over-100k books (slice 22). As-is: expenses are ledger rows with 7 fixed global categories, no user categories, and taxes booked as "Direktni operativni troškovi" via a hidden notes marker. This slice replaces that.

## 14.1 Expense fields
`sp_id, date (payment date), title, amount, currency, amount_bam (at the date's CBBH rate; NULL only while "RATE_MISSING" is open), category_id, supplier (name, optional supplier entity), class (EXPENSE, BANK_FEE, CONTRIBUTION_PAYMENT, INCOME_TAX_PAYMENT, OTHER_PUBLIC_REVENUE, SERVICE_FEE_PAYMENT), source (STATEMENT, MANUAL, DOCUMENT), statement_line_id, supplier_document_id, obligation_ids[], attachments[], notes, created_by`.
- System links (obligation, statement line, document) are **typed fields, never text markers in notes**.
- `class` other than EXPENSE is set by the engine. It is not user-editable on the expense (the user changes the line decision instead).

## 14.2 Categories
Two kinds:
1. **System categories** (fixed id, translated name, cannot be deleted or renamed, can be hidden from pickers):
   - `SYS_TAXES` "Porezi i doprinosi" (income tax + contributions),
   - `SYS_FEES_PUBLIC` "Takse i naknade" (714-716 public revenue, municipal fees),
   - `SYS_BANK` "Bankarske provizije",
   - `SYS_ACCOUNTING` "Knjigovodstvene usluge" (service fee to the firm),
   - `SYS_UNCATEGORIZED` (virtual: "Bez kategorije").
2. **Business categories**, editable per **firm** (shared by all its SPs) with optional per-SP extras:
   - Seed (from the current app, with the AI descriptions kept): Direktni operativni troškovi · Marketing i prodaja · Edukacija i razvoj · Režijski troškovi · Putni troškovi i osiguranja · Oprema i alati (new) · Zakup prostora (new) · Ostali troškovi.
   - Fields: `name_ba`, `name_en`, `description` (used by the AI as category meaning), `color` (from the palette), `parent_id` (one level of subcategories allowed), `archived`.
   - Operations: create, rename, recolor, reorder, add subcategory, **merge** (move all expenses, rules and bank-line decisions from A to B, then archive A), **archive** (hidden from pickers; existing expenses keep it; never hard-delete a used category), restore.
   - Every operation is audit-logged. Renaming does not break anything (all references are by id).
- Category picker: type-ahead, recent first, then alphabetical (Bosnian collation), "Ostali troškovi" last. Shows the description as a hint.

## 14.3 Expenses screen (per SP)
- Period selector (default: current month).
- Cards: total, uncategorized (amber when > 0, with "Pregledaj"), by category (stacked bar, top 4 + "još N").
- When outflows on the bank statements still wait for an answer, a line above the cards says how many and leads to them on Izvodi: they are not expenses yet, so this list cannot show them (built 2026-12-24).
- Tabs: Sve / Bez kategorije / Kategorisano / Porezi i doprinosi.
- Table: title + source chip (Izvod N / Ručno / Ulazna faktura), date, category chip (**editable inline**: the change teaches the rule and asks "Primijeniti i na slične (N)?"), amount (+≈BAM), attachment icon. Sort by date, amount or title. Search in title, notes and supplier.
- Drawer: all fields, the statement line, supplier document and obligation links, attachments (add/remove anytime, unlike today), history.
- **New expense (manual):** for cash expenses only. Form: title, date, amount, currency, category, supplier, notes, attachment (with the optional OCR of slice 09). On save, if a statement line of the same amount within ±42 days exists, it offers to link instead of creating a second expense.
- Bulk: select rows → set category / delete (manual only) / export.

## 14.4 Rules
- R-14.1 A statement-sourced expense cannot be deleted. The user changes the line decision ("Nije trošak") instead.
- R-14.1a A booked outflow of class `EXPENSE` or `BANK_FEE` makes its expense by itself (12.1.6, built 2026-12-22). A manual expense linked to a line is released, not deleted, when the line's decision is undone or its statement is deleted.
- R-14.2 Deleting a manual expense linked to an obligation asks whether the obligation is unpaid again.
- R-14.3 A foreign-currency expense with no rate is flagged, and totals exclude it with a visible count ("2 bez kursa"). It is never counted as if it were BAM (current bug).

## 14.4a Bigger SPs (slice 26.6, proposal)
For a `STANDARD` SP the expenses are also the **Knjiga rashoda**: each expense has a book column (form columns 5-12), input PDV (PDV payers), a deductible share and a book number per year; categories carry default column and share; a deleted manual expense becomes "Stornirano". Payments of supplier invoices link to them (26.7).

## 14.5 Acceptance
- AC-14.1 Merging "Gorivo" into "Putni troškovi" moves 37 expenses and 2 rules. "Gorivo" disappears from the pickers. The history shows the merge.
- AC-14.2 Renaming "Režijski troškovi" to "Režije" changes nothing except the label.
- AC-14.3 Contributions paid from the bank appear under "Porezi i doprinosi", never under "Direktni operativni troškovi".
- AC-14.4 Changing the category of one M:TEL expense offers "Primijeniti i na 5 sličnih?". Accepting updates all 5 and the rule.
