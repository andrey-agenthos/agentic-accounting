# 12.2 · Matching engine: inflows (money in)

## 12.2.1 Candidates
- **Open invoices** of the SP: type INVOICE (never PROFORMA), stored status `ISSUED`, `SENT` or `PARTIALLY_PAID` (overdue is a derived display state, slice 17), not deleted, issued ≤ `posted_at + matching.in.issue_tolerance_days` (seed 7).
- **Unconfirmed manual payments**: payments recorded by hand (source MANUAL) with no statement line, paid_at within `matching.in.recorded_window_days` (seed 60) of `posted_at`, amount within 0.01 (converted to invoice currency). The "already recorded" case.
- **Customers**: by learned alias (account, then name key), exact normalized name, then fuzzy and AI (12.4.6).
- **Recurring no-invoice income patterns** (from rules): e.g. a platform payout (Upwork, Payoneer) the SP books as income without an invoice.

## 12.2.2 Amount comparison
- Same currency: compare to the open balance. Exact means |diff| ≤ `matching.amount.exact_tolerance` (seed 0.00 for same currency).
- Invoice in EUR, line in BAM (or the reverse): convert at the fixed peg 1.95583. Exact means |diff| ≤ 0.01 BAM.
- Other currencies (USD, CHF, ...): convert at the CBBH rate of `posted_at`. "Close" means |diff| / open ≤ `matching.amount.fx_tolerance_pct` (seed 0.03). Never exact, so never CERTAIN on amount alone.
- Bank-fee deduction pattern: line = open − typical foreign fee (`matching.amount.foreign_fee_max` seed 30 EUR equivalent). "Close"; the difference becomes a payment shortfall (12.2.5).

## 12.2.3 Evidence weights (deterministic score)
| Evidence | Weight (config `matching.weight.in.*`) |
|---|---|
| Invoice number found in text (normalized, whole token) | +45 |
| Payment reference equals invoice reference (if the SP prints one on invoices) | +45 |
| Amount equals the open balance (exact) | +35 |
| Amount close (FX/fee tolerance) | +15 |
| Amount < open balance (possible partial) | +5 |
| Customer resolved by learned account alias | +25 |
| Customer resolved by learned name alias or exact name | +20 |
| Customer resolved by fuzzy or AI only | +8 |
| This is the only open invoice of that customer | +10 |
| Invoice due date within ±30 days of `posted_at` | +5 |
| Candidate customer contradicts a learned alias (payer is known as another customer) | −40 |
| Invoice issued after the payment date + tolerance | excluded |
Score is capped to 0..100.

## 12.2.4 CERTAIN conditions for inflows (closed list)
An inflow is applied automatically only if one of these holds and no other candidate scores ≥ `matching.ambiguity_floor`:
- **IN-C1:** exactly one open invoice whose number is in the text, **and** amount exact to its open balance (same currency, or EUR↔BAM peg).
- **IN-C2:** exactly one open invoice whose number is in the text, amount < open balance, and the customer is resolved by a learned alias → partial payment (config `matching.in.auto_partial` seed `true`).
- **IN-C3:** the customer is resolved by a learned **account** alias, the customer has exactly one open invoice, and the amount is exact.
- **IN-C4:** split payment: 2 to `matching.in.combo_max_invoices` (seed 6) open invoices of one customer whose numbers are **all** in the text and whose open balances sum exactly to the line.
- **IN-C5:** exactly one unconfirmed manual payment with a strong link (invoice number in text, or customer alias) and an exact amount → claim it (no new payment; mark it "potvrđeno izvodom"). (Decided Q-MA-05: the bank date wins, with a notification.) If its date's month differs from the bank date's month, the bank date wins (collected income is recognized on the bank date) and the income book entry is moved. The user is notified, not asked (Q-MA-05 confirms).
- **IN-C6:** a `TRUSTED` learned rule for no-invoice income (e.g. "UPWORK ESCROW" → INCOME_NO_INVOICE, customer Upwork, column "usluge") with a compatible amount.
- **IN-C7:** a `TRUSTED` rule for OWN_TRANSFER, OWNER_DEPOSIT, LOAN_IN, INTEREST_IN or IGNORE keyed by account.
Everything else → review.

## 12.2.5 Shortfalls, overpayments, differences
- **Shortfall** (paid less than open, not a partial by intent): the review offers (a) "Djelimična uplata" (the invoice stays PARTIALLY_PAID) or (b) "Zatvori fakturu, razlika je bankarska provizija / kursna razlika" (the invoice becomes PAID; income recognized = amount received in BAM; the difference is recorded on the invoice as `written_off_amount` with a reason). A learned rule can remember (b) per customer up to a max difference (`matching.in.writeoff_max_pct` seed 0.03).
- **Overpayment:** never automatic. Options: allocate the excess to another open invoice of the same customer, record it as a credit (prepayment: income at receipt), or ignore the excess (manual note).
- **Income amount:** always the amount actually received, converted to BAM at the bank date (slice 13). Never the invoice amount.

## 12.2.6 Splits and combinations
- One line → several invoices: an allocation list `[{invoice, amount}]`. The sum must equal the line (±0.01), and each part ≤ that invoice's open balance.
- One invoice ← several lines: allowed. Each line creates its own payment, and the status recomputes.
- Combination search (when no single candidate): open invoices of the resolved customer, or invoices whose numbers are in the text, 2..6 items out of at most `matching.in.combo_max_items` (seed 16), exact sum. Unique with all numbers in text → IN-C4 (CERTAIN). Unique by customer only → HIGH suggestion, pre-filled. Several combinations → MEDIUM, shown as alternatives.

## 12.2.7 Inflows without an invoice
Typical: platform payouts, cash deposits, small sales to individuals, interest. Review options:
1. "Poveži s fakturom" (search the SP's invoices, including paid ones that have an unconfirmed payment).
2. "Napravi fakturu iz uplate" (create an invoice prefilled from the line: customer from payer, date, amount, currency → linked immediately).
3. "Upiši kao prihod bez fakture" (choose the income column; default "usluge"; optionally link a customer).
4. "Nije prihod" → choose the class: own transfer, owner deposit, loan, refund received, cash deposit.
5. "Ignoriši".
Bulk: select several lines → "Upiši sve kao prihod" (max 500).

## 12.2.8 Status effects on invoices
`Σ payments ≥ total − 0.01` → PAID (`paid_at` = date of the last payment). `> 0` → PARTIALLY_PAID. `= 0` → back to the previous open status (ISSUED or SENT). CANCELLED, DECLINED and PROFORMA are never touched. A cancelled invoice that receives money becomes a review item "Uplata na storniranu fakturu".

## 12.2.9 Acceptance (inflows)
- AC-12.2.1 Invoice `2026-014` (1,200.00 BAM) and line "Uplata po fakturi 2026-014", 1,200.00 → AUTO, invoice PAID, income book +1,200.00 on the bank date.
- AC-12.2.2 Invoice 500 EUR and line 977.92 BAM (500 × 1.95583 = 977.915 → 977.92) with the number in the text → AUTO.
- AC-12.2.3 Invoice 1,000 USD and line 1,742.00 BAM, no number, known customer → HIGH review "Zatvori uz razliku 1,3%".
- AC-12.2.4 Two open invoices of 300 for the same customer and a 300 line without a number → MEDIUM review with both shown. Not auto.
- AC-12.2.5 After the user links payer "ACME GMBH" (account DE89...) to customer "Acme" once, the next exact-amount payment from that account to Acme's single open invoice is AUTO (IN-C3).
- AC-12.2.6 A line paying invoices 2026-020 and 2026-021, both numbers in the text, exact sum → AUTO split into two payments.
- AC-12.2.7 Undoing AC-12.2.1 makes the invoice open again, removes the income book entry, recalculates income tax for that month and later months, and returns the line to REVIEW with the same suggestion.
