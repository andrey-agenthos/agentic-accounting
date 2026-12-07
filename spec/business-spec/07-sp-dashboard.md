# 07 · SP dashboard (Kontrolna tabla, inside an SP workspace)

> Depends on: 02, 12, 13, 14, 15, 17, 21.

## 7.1 Layout (desktop; mobile stacks in the same order)
1. **Welcome header:** "Dobro jutro / Dobar dan / Dobro veče, {owner first name}" (by Europe/Sarajevo time), date, then the **status line**:
   - `SMALL`: green chip "Mali preduzetnik · {activity code} {activity name} · {municipality}".
   - `SMALL` with projection over the limit: amber chip "Mali preduzetnik · prema procjeni prelazi limit".
   - `OVER_LIMIT`: red chip "Nije više mali preduzetnik (prešao 100.000 KM {date})" + the placeholder banner (slice 22).
   Primary action: "Nova faktura". Secondary: "Učitaj izvod".
2. **Row 1:**
   - **Ovaj mjesec (hero, a big number):** Prihodi (income book, current month) · Rashodi (expenses, current month, excluding transfers and owner withdrawals) · **Razlika** as the big number (figures typeface, 40-48 px; green if ≥ 0, red if < 0). A month picker (default current; never future). A link to the income book.
   - **Limit malog preduzetnika:** "{p}% od 100.000 KM" as the big number, a progress bar with the 80% and 90% ticks and a projection marker, YTD amount, remaining amount, projected year-end (from day 31), status text (safe / near / over projection / over). Reads the config limit (slice 02).
3. **Row 2:**
   - **Traži pažnju (needs attention)** with a count. Items (each with an amount, a tag and a link), ordered by severity:
     1. Late obligations (tax, contributions, fee): "Kasni N dana".
     2. Obligations due within 15 days, unpaid.
     3. Open review items: "N stavki izvoda čeka potvrdu".
     4. Missing statements: "Nedostaje izvod za {period}".
     5. Overdue invoices: count, amount, oldest.
     6. Issued but not sent invoices older than 3 days.
     7. Uncategorized expenses (if any).
     8. Unpaid supplier bills after due + 15 days.
     9. Limit thresholds crossed (80/90%).
     10. Missing SP data that blocks slips or forms.
     11. Exchange rate missing.
     Empty state: "Sve je u redu."
   - **Nenaplaćeno:** total open receivables (BAM), aging bar (in time / 1-30 / 30+), count, oldest. Top 5 unpaid invoices with the customer, amount and days (links).
4. **Row 3: Charts:**
   - Income vs expenses per month for the last 12 months (grouped bars) plus a YTD income line on a second axis against the limit line (100k).
   - Income by customer (top 5 + others), this year (a horizontal bar).
   - Expenses by category, this year (a horizontal bar).
5. **Row 4: Godina u brojkama (year totals):** income YTD, expenses YTD, difference, taxes paid YTD, contributions paid YTD, invoices issued (count), % paid on time, average days to collect, average monthly income.
6. **Obaveze ovog mjeseca:** a mini table of tax, contributions and fee for the last closed month with status chips and buttons Slip PDF / 1002 / 1007.

## 7.2 Rules
- Every amount uses the same sources as the dedicated screens (income book, expenses, obligations). No dashboard-only formulas.
- Foreign-currency amounts are converted per slice 02.8. Items without a rate are excluded and counted ("2 stavke bez kursa").
- The dashboard is read-only. All actions link to their screens.

## 7.3 Acceptance
- AC-7.1 For income 4,200 and expenses 1,150 in the current month, the hero shows Razlika 3.050,00 KM in green.
- AC-7.2 YTD 33,000 → "33% od 100.000 KM". The remaining amount is 67.000 KM.
- AC-7.3 An open review item appears in "Traži pažnju" and links to the "Za potvrdu" tab.
- AC-7.4 The dashboard of an SP with no data shows empty states with a "Učitaj prvi izvod" call to action.
