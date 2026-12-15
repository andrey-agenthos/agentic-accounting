# 20 · Calculators ("keep as is", plus the bigger-SP set of 20.4)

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
- AC-20.4 Paušal ili knjige with income 48,320 and expenses 20,000: lump sum 966.40, profit tax 2,832.00, the lump sum cheaper by 1,865.60, break-even 38,656.00 (80 %). With 120,000 only the books are possible.
- AC-20.5 Porez na dobit with income 60,000, expenses 24,000 through June and 1,500 paid: projected tax 7,200.00, still to pay 5,700.00, monthly advance 950.00, next year's advance 600.00.
- AC-20.6 Mjesečni PDV reproduces 26.5.5: 1,360.00 to pay; a credit of 340.00; 680.00 after the credit. 1,170.00 gross is 1,000.00 + 170.00.
- AC-20.7 Amortizacija of 6,000.00 bought in March 2026 over 5 years: 900.00 in 2026 (9 months), then 1,200.00 a year and 300.00 in 2031.
- AC-20.8 A small SP's calculator page shows the five tabs of its row; a bigger SP in PDV shows its five; the firm page shows all ten grouped.

## 20.4 Bigger-SP and PDV calculators (added 2026-12-15)
Values come from config like the rest: `rs.income_tax.standard_rate`, `bih.pdv.rate`, `bih.pdv.threshold`, `books.kss.small_value_limit`. Formulas are those of 26.4, 26.5.5 and 26.8; every result is labelled "procjena" where it projects.
5. **Paušal ili knjige** (`compare`): inputs yearly income and recognised expenses. Outputs: lump-sum tax (02.4 brackets; "not available" above the limit), profit = max(income − expenses, 0), profit tax = profit × standard rate, which one is cheaper and by how much, and the **break-even** expenses `income − lump-sum tax / rate` (above it the books pay less). Contributions are the same in both categories (Q-BK-03) and left out; the cost of keeping books is not included.
6. **Porez na dobit** (`profit_tax`): inputs income and recognised expenses year to date (a bigger SP: KPR col. 10 and KR col. 14 from `taxes.summary.standard`), the last month they cover, advances paid. Outputs: profit and tax so far, the profit projected linearly to December and its tax, the balance (tax − advances; owed or overpaid), the monthly advance that would cover the balance over the months left, and next year's advance = projected tax / 12 (the Q-BK-02 default).
7. **Iznos sa PDV-om** (`vat_amount`): an amount entered net or gross → net, PDV at `bih.pdv.rate`, gross (from gross: net = round2(gross / (1 + rate)), PDV = gross − net).
8. **Mjesečni PDV** (`vat_month`): output PDV, input PDV, a signed correction and the credit carried in → PDV to pay, or the credit carried to the next period (26.5.5, same function as the obligations).
9. **Prag za PDV** (`vat_threshold`): collected income and planned income against `bih.pdv.threshold`, like the Limit tab (red bar above 90 %, "threshold crossed").
10. **Amortizacija** (`depreciation`): acquisition value, month and year, useful life (or an explicit rate %, 0-100) → the straight-line schedule of 26.8 (from the month after acquisition, never below zero), one row per year with months, amount, accumulated and written-down value; a value under the small-value limit shows "expensed directly".

**Which calculators are shown** (`calculatorsFor` in `packages/contracts`, decided by the product owner 2026-12-15):
| Page | Tabs |
|---|---|
| Firm (`/calculators`, the accountant) | All ten, one group at a time behind a group switcher: Mali preduzetnik (Limit, Neto, Razredi) · Svi preduzetnici (Doprinosi, Paušal ili knjige) · Veći preduzetnik (Porez na dobit, Amortizacija) · PDV (Iznos, Mjesečni PDV, Prag) |
| SP, `SMALL_LUMP_SUM` | Limit, Doprinosi, Neto, Razredi, Paušal ili knjige |
| SP, `STANDARD`, not in PDV | Doprinosi, Porez na dobit, Paušal ili knjige, Prag za PDV, Amortizacija |
| SP, `STANDARD`, in PDV | Doprinosi, Porez na dobit, Iznos sa PDV-om, Mjesečni PDV, Amortizacija |

A `?tab=` the SP does not have opens its first tab.

**Not built:** an employee salary calculator (gross ↔ net, employer cost) for bigger SPs with staff, until the 2026 personal deduction is confirmed (Q-CA-01), and a late-payment interest calculator (Q-CA-02).
