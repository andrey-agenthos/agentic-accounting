# 08 · "Pošalji svima": monthly obligations email, and the service fee

> Depends on: 05, 06, 10, 15. As-is: an email queue exists (summary table, retries) but with no slips, no forms and no XML. The fee is set after onboarding, and **all** unpaid fee charges are added. This slice is the target behaviour.

## 8.1 Service fee charges
- Each ACTIVE SP has a fee schedule: `amount, currency (BAM), valid_from_month, valid_to_month`. Changes are dated, and history is kept. In SP settings an entry is added, corrected (date and amount, in a dialog; a date another entry has is refused) or removed.
- A charge (`obligation` kind SERVICE_FEE) is generated for every month on the 1st of the **following** month, i.e. **in arrears** (decided Q-FE-01: the October charge is created on 1 November and emailed together with October's taxes), for ACTIVE SPs and PAUSED SPs (a paused SP is still charged, decided Q-FE-02).
- Charge status: OPEN, PAID, PAID_PARTLY, WAIVED (OWNER can waive with a reason).
- Payment detection: from the SP's statement (12.3.5), or "Označi kao plaćeno" (date, amount; e.g. paid in cash or from a private account).
- Due date: `fee.due_day` (firm setting, seed 20 → same as contributions).
- The firm can download a monthly fee report (per SP: charged, paid, open).

## 8.2 The run ("Slanje obaveza" screen)
1. Choose the month (default: the previous month).
2. **Readiness check** per SP (a table with a status per SP):
   - ✓ ready: contact email present; obligations computed; month closed or "pošalji uprkos otvorenim pitanjima" allowed by the firm setting `email.allow_open_month` (default false).
   - ⚠ not ready, with the reason: no email · missing statements · open questions N · missing data for slips/forms (JMBG, municipality, treasury account) · nothing to pay (total 0: is excluded and marked "nema obaveza").
   - Already sent for this month → excluded unless "pošalji ponovo" is ticked per SP.
3. **Preview**: open the exact email + attachments for any SP.
4. **"Pošalji svima spremnima (N)"**: one click, then a confirmation with the count and total amount. Emails go to a server queue. Progress shows live (sent / failed). Retries with backoff (60 s … 12 h, max 8 attempts, kept from the current app).
5. Results: per-SP status, failures with the reason, "Pošalji ponovo neuspjele".
- Members see and send only their SPs. OWNER sees all.

## 8.3 Email content (per SP)
- From: the platform sending address with display name = firm name. Reply-To = firm email. To = SP contact email (+ second recipient).
- Subject (template `email.obligations.subject`): `Obaveze za {mjesec} {godina}: ukupno {iznos} KM – {firm}`.
- Body (Bosnian; template editable per firm with placeholders):
  - Greeting with the SP owner's first name.
  - A table: Porez na dohodak ({month}) · Doprinosi ({month}) · PDV ({month}, SPs in PDV, slice 26.5) · Naknada biroa ({month}) · Ranije neplaćeno (itemized, if any) · **Ukupno**.
  - Per payment: recipient, account, purpose, revenue code, municipality code, budget org, reference, amount, **due date**. Mobile-friendly, with copy-friendly lines.
  - A short summary of the month (optional, firm setting): income, expenses, YTD vs limit (e.g. "Ukupni prihod od početka godine: 33.000 KM (33% limita)").
  - Footer: firm contact, "Ovo je automatska poruka".
- **Attachments:**
  - `Uplatnice_{SP}_{YYYY-MM}.pdf`: all slips (contributions, income tax, fee) with the exact fields of 02.6.2.
  - `Obrazac_1002_{YYYY-MM}.pdf` (when contributions are owed).
  - `Obrazac_1007_{YYYY-MM}.pdf` (when income tax is owed).
  - Optional per firm setting: `Obrazac_1002_{YYYY-MM}.xml` (decided Q-FO-01: the firm e-files 1002/1007 with the XML; the forms and slips in the SP email are for the SP's information and payment).
- Amounts of 0 are omitted. If the total is 0 the SP is skipped.
- What counts as "Ranije neplaćeno": unpaid obligations of earlier months (all kinds), shown separately and included in the total. Firm setting `email.include_arrears` (default true). This replaces the current "all unpaid fee charges only" behaviour.

## 8.4 After sending
- `obligation_email` record: sp, month, recipients, total, the attachments' hashes, status, sent_at, provider message id, opened_at (if the provider tracks opens; optional).
- The overview "Email" column updates.
- If an obligation changes after sending (a late statement, a correction), the overview shows "Promijenjeno nakon slanja" and offers a corrected email ("Ispravka obaveza za …").
- Optional reminder (firm setting, off by default): N days before due, if still unpaid, an automatic reminder email to the SP (`notify.sp_reminder_days_before` seed 3).

## 8.5 Acceptance
- AC-8.1 With 40 ready SPs, one click sends 40 emails, each with a slip PDF and the forms that apply, in < 5 min, and the overview shows 40 × "Poslato".
- AC-8.2 An SP with no contact email is listed as not ready and never blocks the others.
- AC-8.3 The slip PDF amounts equal the email table amounts and the overview amounts (one source).
- AC-8.4 Re-running for the same month without "pošalji ponovo" sends nothing to already-sent SPs.
- AC-8.5 A fee payment from the SP's account to the firm's account appears as PAID on the overview without any click.

## 8.6 When a month's obligations are calculated (decided 2026-12-18)
> Found 2026-12-18: an entrepreneur activated on 11 December showed November income and expenses, and 0,00 for tax, contributions, PDV and the fee, with the "paid" tick locked. November had been calculated on the 1st, before the entrepreneur existed, and nothing in the app could calculate it again except starting the send run.

The overview, the panel, the slips and the email read the month's `obligation` rows (AC-8.3); they never calculate. A month without rows therefore reads as "nothing to pay". The rows of month M for an entrepreneur are created or refreshed (idempotent on entrepreneur, month and kind; paid and waived rows stay as they are, I-4) at these moments, and only these:

| Moment | Which entrepreneurs | Which month |
|---|---|---|
| The job on the 1st of M+1 (24.1) | every ACTIVE and PAUSED one | M |
| **Activation** of an entrepreneur (5.5, DRAFT → ACTIVE), in the same transaction | that one | the working month: the last finished calendar month, when the registration date is on or before its last day |
| Starting the send run (8.2) | the ones about to be mailed | the run's month |
| **"Preračunaj obaveze"** (new) | the chosen ones the member can see | the month on screen |

- **"Preračunaj obaveze"** is offered in two places, both for the month on screen: the entrepreneur panel (6.7.2), next to the obligations block, for that entrepreneur; and the overview's selection bar (6.2), for the selected entrepreneurs. It needs `obligations:write` and never touches an entrepreneur the member cannot see. It answers with a toast: how many obligations were created and how many changed, or "Obaveze su već tačne" when nothing did. No confirmation: it changes no paid or waived row and can be run again at any time.
- A recalculation that changes the figures of a month already sent raises "Promijenjeno nakon slanja" as before (8.4).
- **The fee follows the schedule (8.1), not the activation date.** An entrepreneur activated in December is charged the November fee when November is calculated, exactly as the job on the 1st would have charged it. A firm that does not want that charge waives it (OWNER) or dates the fee schedule from a later month.
- Earlier months are not calculated on activation. Opening one of them and using "Preračunaj obaveze" calculates it.
- **Still open (not part of this change):** a book change after the 1st (a late statement, a corrected income entry) updates the taxes screen (R-2.4.1) but refreshes the month's obligation rows only at the moments above. Tech 5.1 names the `obligations` queue for this; until it is built, "Preračunaj obaveze" and the send run are how the figures catch up.

Tech notes: activation calls the same `ObligationsService.generate` as the job, for the one entrepreneur, inside the activating transaction; a failure of the calculation (missing registration date or activity type, 15) creates no rows and does not stop the activation. `obligations.generate` takes an optional `sp_ids` and is permitted by `obligations:write`; the web client calls it through `src/api` and invalidates the overview, the entrepreneur's obligations and "Čeka vas".

Acceptance:
- AC-8.6 Activating an entrepreneur on a day after the 1st, with income in the previous month, shows that month's tax, contributions, PDV (when in PDV) and fee on the overview without any further action, and the "paid" ticks can be used.
- AC-8.7 "Preračunaj obaveze" on a month with no rows creates them; run a second time it changes nothing and says so; a paid or waived obligation keeps its amount and state.
- AC-8.8 An accountant recalculates only assigned entrepreneurs; selected rows the accountant cannot see are skipped, not an error.
