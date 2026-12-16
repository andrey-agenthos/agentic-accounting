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
