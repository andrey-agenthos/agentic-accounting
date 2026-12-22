# 15 · Taxes and contributions: obligations, payment detection, screens

> Depends on: 02 (formulas and keys, **keep the current formulas**), 12, 13. Feeds: 06, 08, 10.

## 15.1 Obligation model
`obligation`: `sp_id, kind (CONTRIBUTIONS, INCOME_TAX, SERVICE_FEE; `VAT` for SPs in PDV, slice 26.5), period_year, period_month, amount, breakdown (contributions: base, salary used, share, lines PIO/ZO/ZZ/DZ with rates; income tax: monthly income, ytd, prev_ytd, bracket applied), due_date, status (UPCOMING, OPEN, DUE_SOON, LATE, PAID_PARTLY, PAID), paid_amount, payments[] (statement line or manual, with date and amount), calculation_snapshot (all config values used, with their keys and validity), frozen (true once any payment exists)`.

## 15.2 Lifecycle
> **Built (2026-12-22):** obligations are created and recalculated without the button. Before a statement is matched, the years its lines fall in exist, and for public revenue also the years of the stated tax periods and of the three months before (a January payment may be for December). After income changed (a statement booked or deleted, a review decision or its undo) that year is recalculated once. Paid obligations stay frozen. When the registration date and activity type of an active SP are filled in, or an SP is activated, all its years with bank lines or income are calculated. While they are missing, the screens name the missing data and show "—" instead of zero. A year without legal configuration is skipped with a log entry and does not stop an import. Income entered by hand in the income book still waits for the button or the monthly run.

- **Contributions:** one obligation per month from the registration month (prorated) to the closing month (prorated). Created on the 1st of the following month by a scheduled job. Recalculated while unpaid if inputs change (salary config, activity type, registration date).
- **Income tax:** per month with income > 0 after the month ends, using the YTD formula. Recalculated from the changed month through December on any income book change. A paid month keeps `paid_amount`, and the difference is shown (overpaid or still owed).
- **Service fee:** slice 08.
- **PDV and the income-tax advance of `STANDARD` SPs:** slice 26.4-26.5 (proposal).
- Past-year obligations are created only by an explicit action "Kreiraj obaveze za {year}" (onboarding of an SP mid-year with history, slice 05), never by browsing.

## 15.3 Payment detection from the bank statement
Done by the matching engine (12.3.2). Summary of the business rules:
- Contributions: revenue code 712xxx (+ period) → that month's contribution obligation. One month may come as several lines (one per contribution type), and several months may come in one line.
- Income tax: 713111 (+ period or date) → the income-tax obligation.
- If the bank text lacks the code, a TRUSTED rule by treasury account plus an exact amount can match. Otherwise the line goes to review.
- Payment amount vs obligation: equal → PAID; less → PAID_PARTLY (remaining shown); more → PAID + credit (decided Q-TX-02): the excess shows as "Preplata iz MM/YYYY: −X KM" on the next obligation of the same kind and lowers the amount on its slip. A credit larger than the next obligation rolls forward month by month. Credits never cross kinds (tax vs contributions) or revenue codes.
- A detected payment creates the expense in "Porezi i doprinosi" dated on the **bank date** (the current app used the day the box was ticked).
- **Manual "Označi kao plaćeno"** stays available (cash or a payment from another account): asks for date and amount. A later bank line claims it (no duplicate).
- Un-marking a manual payment removes its expense. A bank-detected payment cannot be un-marked here; the line decision must be undone (with a link to it).
- The monthly overview row of the month (slice 08) follows a bank-detected payment: paid amount, PAID or PAID_PARTLY, paid on the bank date, source "Izvod". Undoing the line puts the row back.

## 15.4 Screens
**Porezi i doprinosi (SP workspace)**, year selector, two tabs:
- *Doprinosi:* one row per month: activity type, base, total, due date, status chip (colours per slice 21), paid amount and date and source ("Izvod 14 · 18.11." / "Ručno"). Expand → breakdown lines with rates, salary used ("Prosječna bruto plata 2025: 2.349,00"), proration note. Row actions: slip (PDF), Obrazac 1002 (PDF + XML, slice 10), mark paid.
- *Porez na dohodak:* one row per month: monthly income, YTD, bracket, tax, due date, status, paid. Expand → "Kako je obračunato". Actions: slip, Obrazac 1007, mark paid. The running month is shown as a preview with the label "procjena".
- Top: overview cards: owed now (late + due soon), next deadline, paid this year, total this year. A bracket card shows "Prihod od početka godine 33.000 KM, razred 30.000-50.000 (2%)".

## 15.5 Annual items (forms generated in the MVP, decided Q-TX-03)
- **Obrazac 1011** (status malog preduzetnika for the next year), due 31 January: generated per SP from the closed year: the previous year's collected income (income book total), the activity code, the activity type history, and the small-entrepreneur status chosen for the new year. Output: PDF in the official layout, and XML if the tax portal accepts it for e-filing (the firm files, same as Q-FO-01). Available from 1 January once December is closed; blocked with a clear reason while December has unresolved lines.
- **Annual tax return** (godišnja poreska prijava for the small-entrepreneur regime), due 31 March: generated per SP from the year's data: income by month (income book), the monthly income tax calculated and paid (15, statement-detected), contributions calculated and paid per month and per segment (2.3a), and the difference (overpaid or still owed). Output: PDF + XML.
- Both appear in the accountant overview (06) as a January/March column with states Nije spremno / Spremno / Predato (the accountant marks "Predato"), a bulk "Preuzmi sve (ZIP)" action, and a reminder notification (18) 15 and 5 days before the deadline.
- **Builder dependency (not a product question):** the official 1011 and annual-return layouts and XML schemas must be taken from the RS tax authority (Poreska uprava RS) at build time, and the field mapping signed off by the accountant together with the RS config. Until then the generator ships behind the flag `forms.annual.enabled`.
- **Annual minimum tax true-up:** `rs.income_tax.apply_annual_minimum` (default `false`, the current behaviour). Decided Q-RS-01: stays `false`. If ever set to `true`, a December adjustment obligation brings the year total up to the minimum of the final bracket (600 or 1,200).

## 15.6 Acceptance
- AC-15.1 The contribution obligation for October 2026 (PRIMARY) is 509.74, due 20.11.2026, created on 01.11.2026.
- AC-15.2 A bank line on 18.11.2026 detected as payment of it → PAID, paid 18.11.2026, source "Izvod".
- AC-15.3 Income tax for October 2026 with YTD 33,000 and prev YTD 30,000 → cum(33000) = 660, cum(30000) = 600, monthly 60.00, due 10.11.2026.
- AC-15.4 YTD crossing 50,000 in a month → that month's tax includes the jump to 1,200 (e.g. prev 48,000 (960) → ytd 52,000 (1,200) → 240.00).
- AC-15.5 Changing the RS average salary config for 2025 while October 2026 is paid does not change October. Unpaid November changes, and the change is logged.
