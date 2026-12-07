# 20 · Calculators ("keep as is")

> Available at firm level (generic, no SP selected) and inside an SP (prefilled with that SP's data). All values come from config (slice 02), never constants. Formulas are those of slices 02.3 and 02.4.

## 20.1 RS SP calculators (4 tabs, as in the current app)
1. **Limit:** inputs "Prihod naplaćen ove godine" (SP context: prefilled YTD) and "Planirani dodatni prihod". Outputs: % of the limit used, bar (red > 90%), remaining to the limit, tax owed at the current income (cumulative formula), and with the planned income: tax after, extra tax, remaining. Above the limit: "Iznad limita" (and a link to the placeholder explanation).
2. **Doprinosi:** inputs activity type (SP: prefilled), number of months (1-12, default 12), and reference year (default: the current year → salary of year−1). Outputs: base, per-line amounts with rates, monthly total, total for the months.
3. **Neto (take-home):** inputs income, start month, expenses (optional), activity type. Output ≈ income − tax − contributions (months so far) − expenses, plus the limit share. Labelled "procjena".
4. **Razredi poreza:** the bracket table and ruler for a given income, highlighting the applicable bracket and showing the cumulative tax.

## 20.2 Dropped
The freelancer calculators (FBiH/RS/BD gross↔net, author contracts, entity comparison) exist in the current app. **They are dropped** (decided, Q-SC-01).

## 20.3 Acceptance
- AC-20.1 Limit calculator with 48,320: tax 966.40, used 48%.
- AC-20.2 With 55,000: tax 1,200.00.
- AC-20.3 Contributions PRIMARY, 12 months, year 2026: monthly 509.74, total 6,116.88.
