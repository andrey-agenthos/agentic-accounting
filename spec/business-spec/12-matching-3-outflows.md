# 12.3 · Matching engine: outflows (money out)

## 12.3.1 Candidates
- **Obligations** of the SP (contributions, income tax, service-fee charges), any status except PAID.
- **Supplier documents** (ulazne fakture/računi uploaded via slice 09) not yet linked to a payment.
- **Manual expenses** (cash or entered by hand) not yet linked to a line: duplicate detection.
- **Learned rules** (vendor key → category).
- **Platform merchant dictionary** (12.4.4): known vendors with a default category, e.g. "M:TEL", "TELEKOM SRPSKE", "ELEKTRO", "GOOGLE ADS", "META", "OMV", "NIS PETROL".

## 12.3.2 Public revenue (taxes and contributions)
Facts: `revenue_code` (6 digits) and `obligation_period` (one or more whole months).
1. Kind from `rs.revenue_code_kinds`: 712 → CONTRIBUTION, 713 → INCOME_TAX, 714-716 → OTHER_PUBLIC_REVENUE.
2. **Period stated** → identity match to the obligation(s) of that kind and month(s):
   - **OUT-C1 (CERTAIN):** exactly one obligation of that kind and month, not paid, and the amount equals its open amount (±0.01).
   - **OUT-C1a (CERTAIN, added 2026-12-24):** the same without a revenue code, when the payee is the public revenue account (the SP's treasury account, or the name "Račun javnih prihoda" on the statement) and the text names the kind ("doprinosi" or "porez", never both, never PDV or property tax). Banks often leave the code out of the statement ("Uplata doprinosa za novembar"). With another amount or no month it stays a question.
   - **OUT-C2 (CERTAIN):** contribution group: several lines in one statement (e.g. 712199 PIO, 712171 ZO, 712173 ...) for the same month whose sum equals the obligation (±`matching.out.group_tolerance` seed 0.05) → all lines link to one obligation.
   - **OUT-C3 (CERTAIN):** a multi-month period (e.g. Jan-Mar) with the amount equal to the sum of the open obligations of those months → split across the months.
   - Amount ≠ obligation → review "Uplaćeno X, obaveza Y" with options: partial payment (obligation PAID_PARTLY; the remaining amount stays open), overpayment (record the excess as a credit toward the next month, decided Q-TX-02), or "pogrešan period" (pick another month).
   - Period stated but no obligation exists (e.g. before registration, or the obligation has not been generated yet) → review. Never booked silently as a plain expense (the current app did that).
3. **No period stated** (some banks print the payment date only) → candidates are obligations of that kind in the previous `matching.out.public_lookback_months` (seed 3) months that are unpaid with an exact amount match. Exactly one → **OUT-C4 (CERTAIN)** if the counterparty account is a treasury account from `rs.treasury_accounts`. Otherwise HIGH.
4. **No revenue code** but the counterparty account is a treasury account → kind unknown (contribution or tax). Use a TRUSTED rule, or the exact amount against unpaid obligations (unique → HIGH, not CERTAIN).
5. Kind OTHER_PUBLIC_REVENUE → expense in category "Takse i naknade" (CERTAIN when the code is present).
6. **Already marked paid by hand** (the obligation has a manual payment and no line): the line claims it (same as IN-C5). The obligation's payment date becomes the bank date.

**Where the facts come from.** The revenue code and the period are stored on the line (`revenue_code`, `tax_period_from`, `tax_period_to`). A parser may deliver them; whatever it does not deliver is read from the description and reference at import ("Period od 01.10.2026 do 31.10.2026", "01.10.2026-31.10.2026", "za oktobar 2026", "10/2026", the slip fields "01/10/26 31/10/26" when they are whole months, and "za oktobar" without a year: the latest October up to the payment, at most 3 months back; a single payment date is not a period). VorxOS does not deliver them today, so the app reads them.

**What a match does.** One expense in "Porezi i doprinosi" for the whole line, dated on the bank date, linked to the obligation(s). One payment per obligation (`STATEMENT`, bank date), or for item 6 the manual payment taken over with its expense moved to the bank date. The monthly overview row of that month follows the tax obligation (paid amount, PAID or PAID_PARTLY, "Izvod"). Undo of the line decision reverses all of it and gives a claimed manual payment back as it was.

**Rules and treasury accounts.** An obligation payment is never learned as a rule and a rule never produces one: a rule cannot say which month a payment is for. The treasury account is the SP's public revenue account from its settings; `rs.treasury_accounts` (a platform list) is not seeded yet. A contribution group (OUT-C2) closes the month within the tolerance: the last line of the group takes the rounding difference on the obligation, while each line's expense stays its real amount.

**Not built yet:** item 4 with a TRUSTED rule (only the exact-amount reading is built), item 5 (other public revenue as "Takse i naknade"), OUT-C8 service fee and the PDV obligation. These lines go the normal outflow way until then.

## 12.3.3 Supplier documents (ulazne fakture)
Evidence: document number in the text (+45), supplier account equals the account on the document (+30), exact amount (+35), supplier name key equal (+20) or fuzzy/AI (+8), date within ±45 days of the document due date (+5).
- **OUT-C5 (CERTAIN):** document number in the text **and** amount exact **and** single candidate. Effect: the expense takes its category, supplier and attachment from the document. The document becomes "plaćen".
- A document matching a line already booked as an expense → link it (attach the document to the existing expense). No new expense.
- A document with no payment after its due date + `matching.out.unpaid_doc_alert_days` (seed 15) → shown as unpaid on the supplier-invoice screens; it is not an item of "Čeka vas" (business 28.11).

## 12.3.4 Expenses and categories
For an outflow that is not public revenue, a fee or a transfer:
- **OUT-C6 (CERTAIN):** a `TRUSTED` rule for the vendor key (12.4.2) → class EXPENSE with the rule's category, or another class (OWNER_WITHDRAWAL, OWN_TRANSFER_OUT, IGNORE...).
- **OUT-C9 (CERTAIN; decided Q-MA-06):** platform merchant dictionary hit on an entry marked `auto_apply = true` by the platform admin (business-only vendors: telecom business tariffs, utility companies on the SP's business address, accounting software, the SP's own bank), **and** the SP has no contradicting decision for that vendor key, **and** the amount is within the entry's `typical_range` (or within ±50% of this SP's last 3 payments to that vendor). Effect: EXPENSE in the dictionary category, shown in the "Automatski upisano" feed (13.5) with "Nije u redu". One "Nije u redu" disables auto-apply of that entry for this SP (it becomes HIGH). Entries without `auto_apply` stay HIGH.
- AI category suggestion → LOW/MEDIUM (capped).
- No candidate → `REVIEW_NO_SUGGESTION` with the category picker.
- **Bank fees:** a line whose counterparty is the SP's own bank and whose text matches the per-bank fee dictionary (`matching.bank_fee_patterns.<bank>` e.g. "naknada za vođenje računa", "provizija") → **OUT-C7 (CERTAIN)**, class BANK_FEE. The provider `fee` field on a line (a fee charged together with a payment) produces a separate BANK_FEE expense of that amount, linked to the same line. *The separate expense of the `fee` field is not built: a line has at most one expense.*
- **Cash withdrawals** (ATM, "isplata gotovine") → review with the default suggestion OWNER_WITHDRAWAL (HIGH) until a rule exists.
- **Duplicate of a manual expense:** a manual expense with no line, the same amount (exact, same currency), within `matching.out.dup_window_days` (seed 42; 365 if the related-terms group matches), and sharing a significant word or a related-terms group → HIGH review "Isti trošak kao ručno unesen". Accepting merges them: the manual expense gets the line link, and no second expense is created. Never CERTAIN unless a learned "pair" rule exists (the current behaviour, kept).
  *Built 2026-12-22: 42 days and a shared significant word; related-terms groups, the 365-day window and learned pair rules are not built.* The question comes before a trusted rule and a sure bank fee. Accepting moves the manual expense to the bank date when that is in the same year; undo, or deleting the statement, gives it back as it was. Answering "Trošak" instead makes a separate expense.
- Recurring identical payments (rent, subscriptions) are **not** duplicates of last month's statement-booked expense: an expense already linked to another line is never a duplicate candidate (the current fix, kept).

**What an expense from a line looks like (built 2026-12-22).** Title and supplier are the counterparty, on a card purchase the shop named in the text (12.4.2); without one the title is the description. A bank fee takes its description as the title. The category is the one picked on the line or remembered by the rule (12.5.2, built 2026-12-24); an `EXPENSE` decided without one starts as "Bez kategorije". One line makes one expense; undoing the decision or deleting the statement removes it.

## 12.3.5 Service fee to the firm
- The firm's receiving accounts are in the firm settings (slice 19).
- **OUT-C8 (CERTAIN):** counterparty account = a firm account, and the amount equals an open fee charge (or the sum of several open charges, oldest first) → charges PAID, expense category "Knjigovodstvene usluge".
- Amount differs → review (partial or other).

## 12.3.6 Acceptance (outflows)
- AC-12.3.1 Line "Vrsta prihoda: 712199 Period od 01.10.2026 do 31.10.2026", 509.74, with an open October contribution obligation of 509.74 → AUTO, obligation PAID, expense 509.74 in "Porezi i doprinosi".
- AC-12.3.2 Three lines 712199 / 712171 / 712173 for October summing to 509.74 → all AUTO, one obligation PAID.
- AC-12.3.3 The same line, but the obligation is already PAID by hand → the line claims the manual payment. The paid date becomes the bank date, and no second expense is created.
- AC-12.3.4 Line 713111 with the payment date only, 24.00, and the treasury account at the SP's bank → AUTO for the single unpaid income-tax month of 24.00 in the last 3 months. Two such months → HIGH review listing both.
- AC-12.3.5 After "TELEKOM SRPSKE A.D." is categorized as "Režijski troškovi" once with "zapamti", the next month's line is AUTO.
- AC-12.3.6 A line to the firm's account of 50.00 with one open fee charge of 50.00 → AUTO, charge PAID.
- AC-12.3.7 "Naknada za vođenje računa" from the SP's own bank → AUTO BANK_FEE.
