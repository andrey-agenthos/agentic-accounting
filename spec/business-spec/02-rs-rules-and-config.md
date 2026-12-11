# 02 · RS rules and the configuration catalogue

> Slice owner: platform. Depends on: 01. Used by: 05, 09, 10, 13, 14, 15, 16, 18.
> Rule: **no RS legal number may live in code.** Every rate, limit, bracket, salary, due day, revenue code, account and text template below is a config row with an effective-date range. Code reads "the value valid on date D".

## 2.1 Config model

| Concept | Definition |
|---|---|
| Config key | Dotted name, e.g. `rs.contributions.rate.pio`. Unique per (key, jurisdiction). |
| Jurisdiction | `RS` for the MVP. `FBIH` and `BD` are reserved names and are not used in the MVP. |
| Value type | `decimal`, `integer`, `money`, `date`, `day_of_month`, `string`, `json`, `list`. |
| Validity | `valid_from` (inclusive date) and `valid_to` (inclusive date or open). Two rows of the same key may not overlap. |
| Resolution | `get(key, on_date)` returns the row whose range contains `on_date`. If none exists, the operation fails with `CONFIG_MISSING(key, date)`. **It never falls back to a hardcoded value or to an older year.** |
| Edit | Platform admin only (screen "Konfiguracija"). Each change is audit-logged with who, when, old and new value. A value that already produced stored obligations is not rewritten; it is closed (`valid_to`) and a new row is opened. |
| Seeding | The new app ships with the seed values in this file. |

**Acceptance**
- AC-2.1.1 With `rs.salary.avg_gross_monthly` missing for reference year 2026, computing contributions for any month of 2027 fails with a visible admin alert "Nedostaje prosječna bruto plata za 2026". It does not silently use 2025.
- AC-2.1.2 Changing a rate with `valid_from = 2027-01-01` does not change any stored obligation for 2026.
- AC-2.1.3 Every config screen shows the effective range and the change history.

## 2.2 Small entrepreneur (mali preduzetnik) status and limits

| Key | Seed | Meaning |
|---|---|---|
| `rs.small_sp.annual_limit` | `100000.00` (BAM) | Collected income in a calendar year above which the SP loses small-entrepreneur status. |
| `rs.small_sp.limit_basis` | `collected` | Income is counted when collected (bank or cash receipt date), not when invoiced. |
| `rs.small_sp.warning_thresholds` | `[0.80, 0.90, 1.00]` | Shares of the limit that raise notifications (slice 18). |
| `rs.small_sp.projection_min_days` | `31` | Days into the year before a year-end projection is shown. |
| `rs.small_sp.near_limit_share` | `0.90` | Projection at or above this share shows "near the limit". |
| `rs.small_sp.bands` | `[{from:0,to:50000,label:"do 50.000"},{from:50000.01,to:100000,label:"50.000-100.000"}]` | Display bands only. The bands carry no legal effect beyond the tax brackets in 2.4. |

Status values on an SP (derived, never typed by hand):
- `SMALL` (the YTD collected income ≤ limit),
- `OVER_LIMIT` (the YTD collected income > limit). This status triggers the placeholder flow in slice 22. **The MVP does not process over-limit SPs beyond detection, warnings and a lock.**

Rules
- R-2.2.1 Status is recalculated every time collected income changes (income book entry created, edited or deleted).
- R-2.2.2 Status is per calendar year. On 1 January every SP starts the new year as `SMALL`. **Changed by 26 (proposal):** an SP that keeps business books or is in PDV is not marked `NOT_SMALL_REGISTERED`; it has the category `STANDARD` (26.1), the limit and this status do not apply to it, and it is onboarded normally.
- R-2.2.3 Crossing the limit within a year is an event: notification to the accountant and the SP, a banner on every screen of that SP, and the over-100k placeholder (slice 22) becomes active.

**Acceptance**
- AC-2.2.1 YTD 33,000.00 with limit 100,000.00 displays "33% od 100.000 KM".
- AC-2.2.2 YTD 100,000.00 is still `SMALL`. YTD 100,000.01 is `OVER_LIMIT`.

## 2.3 Contributions (doprinosi) for an SP

### Keys
| Key | Seed | Note |
|---|---|---|
| `rs.contributions.rate.pio` | `0.185` | Pension and disability (PIO). |
| `rs.contributions.rate.zo` | `0.102` | Health (zdravstveno osiguranje). |
| `rs.contributions.rate.zz` | `0.006` | Unemployment (printed as column "ZN" on DL6). |
| `rs.contributions.rate.dz` | `0.017` | Child protection (dječija zaštita). |
| `rs.contributions.base_share.PRIMARY` | `0.70` | Osnovna djelatnost: base = 70% of the average gross salary. |
| `rs.contributions.base_share.SUPPLEMENTARY` | `0.30` | Dopunska djelatnost. |
| `rs.contributions.base_share.ADDITIONAL` | `0.30` | Dodatna djelatnost. |
| `rs.contributions.base_share.ADDITIONAL_EMPLOYED` | `0.00` | Dodatna djelatnost where the owner is employed full time elsewhere and insured there: no contributions (decided Q-RS-04). Onboarding asks "Vlasnik je zaposlen kod drugog poslodavca" when ADDITIONAL is chosen. |
| `rs.contributions.lines.ADDITIONAL_EMPLOYED` | `[]` | No lines, no 1002 contribution rows, no slips. The month still shows "0,00 KM – zaposlen kod drugog poslodavca". |
| `rs.contributions.lines.PRIMARY` | `["PIO","ZO","ZZ","DZ"]` | Which contribution lines apply. |
| `rs.contributions.lines.SUPPLEMENTARY` | `["PIO"]` | Current behaviour, decided Q-RS-03. |
| `rs.contributions.lines.ADDITIONAL` | `["PIO"]` | Same. |
| `rs.contributions.due_day` | `20` | Due on day 20 of the month after the period. |
| `rs.contributions.due_shift` | `next_business_day` | Values: `none`, `next_business_day`. Decided Q-RS-06 (the current app uses `none`). Applies to tax and contributions alike. |
| `rs.salary.avg_gross_monthly.<YEAR>` | 2020: `1485`, 2021: `1546`, 2022: `1730`, 2023: `1937`, 2024: `2146`, 2025: `2349` | Average **monthly** gross salary in RS for a year (published by the RS statistics institute, RZS). The current app's key is wrongly named "yearly". |
| `rs.salary.reference_year_offset` | `-1` | Tax year Y uses the salary of year Y-1. |

### Formula (keep exactly; this is the current formula)
Inputs: tax year `Y`, month `M`, activity type `A` valid for that month, salary `S = rs.salary.avg_gross_monthly.<Y-1>`, optional proration.

1. `share = base_share[A]`.
2. `full_base = round2(S × share)`.
3. Proration by days applies to every **partial month** (2.3a): the registration month, the closing month, a month where a pause starts or ends, and a month where the activity type changes. For each segment: `base = round2(full_base[A_segment] × segment_days / days_in_month)`. A full month uses `base = full_base`. Proration happens after rounding `full_base`.
4. For each line `L` in `lines[A]`: `amount_L = round2(base × rate_L)`.
5. `total = round2(Σ amount_L)`, the sum of the rounded lines (not `round2(base × 0.31)`).
6. Rounding: half away from zero on exact decimals (a decimal type, never binary float).

Worked example (must be a unit test): Y = 2026, S = 2349, PRIMARY, full month → base 1644.30; PIO 304.20; ZO 167.72; ZZ 9.87; DZ 27.95; **total 509.74**. SUPPLEMENTARY → base 704.70; PIO 130.37; total 130.37.

### Rules
- R-2.3.1 Contributions are owed **every month** from the registration month to the closing month, regardless of income.
- R-2.3.2 **Changed (user decision 2026-12-07):** activity-type changes have a `valid_from` **day**. A change in the middle of a month splits that month into two segments by days (2.3a). The current app applies a change to the whole month; the new app does not.
- R-2.3.3 A month's obligation is created on the 1st of the following month (the month must be over). It is shown as "upcoming" while the month runs.
- R-2.3.4 If the SP has a closing date (odjava) in month M, month M is prorated with `active_days = closing_day` (decided Q-RS-07).
- R-2.3.4a No contributions for the days the SP is paused (mirovanje, decided Q-RS-09). A pause that starts or ends mid-month prorates that month by the active days.
- R-2.3.5 Unpaid obligations are recalculated when salary, activity type or registration date changes. Paid obligations are frozen and never rewritten.
- R-2.3.6 Paid status comes from the bank statement (slice 15) or a manual "mark as paid" (slice 15.6).

**Acceptance**
- AC-2.3.1 Registration on 2026-03-15 makes the March 2026 base `round2(1644.30 × 17/31) = 901.71` and creates no obligation for January or February.
- AC-2.3.3 PRIMARY until 2026-06-10, SUPPLEMENTARY from 2026-06-11 (salary 2349): June has segment A = 10 days PRIMARY, base `round2(1644.30 × 10/30) = 548.10`, lines PIO 101.40, ZO 55.91, ZZ 3.29, DZ 9.32; segment B = 20 days SUPPLEMENTARY, base `round2(704.70 × 20/30) = 469.80`, PIO 86.91. June total = 256.83. July is a full SUPPLEMENTARY month (130.37).
- AC-2.3.4 A pause from 2026-08-21 with no end: August is prorated to 20 days; September has no obligation.
- AC-2.3.2 The due date of the March 2026 contributions is 2026-04-20.

## 2.3a Partial months (registration, activity change, pause, closing)
Decided by the user on 2026-12-07: the first month and every change of activity type are calculated **by days**, for contributions and for taxes.

A month is cut into **segments** at every event that happens inside it: registration day, activity-type `valid_from`, pause start/end, closing day. Each segment has its activity type and its day count (both ends inclusive). Days before registration, after closing or inside a pause are not part of any segment.

**Contributions:** one calculation per segment (2.3 formula, step 3); the month's obligation is the sum of the segments and lists them ("01.06–10.06 osnovna 169,92 · 11.06–30.06 dopunska 86,91"). Segments with different revenue codes (PRIMARY vs SUPPLEMENTARY/ADDITIONAL, 2.6) produce **separate payment slips** for the same month.

**Form 1002 (slice 10):** one DL6 row per segment. Each row has its own period from/to (the segment dates), its own base, and hours = the segment's working days × 8 (the current app already does this for the first month).

**Income tax:** income tax is based on collected income, not on days, so it is not divided by days. In a partial month, only income collected **on or after the registration day** (and before the closing day) counts. The yearly brackets are not reduced for a short first year. A change of activity type does not change the income tax calculation; it only splits the contributions. Form 1007 for the first month shows the period from the registration day.

**Rules:**
- R-2.3a.1 Segments are recomputed whenever a dated event is added, moved or removed. Unpaid months are recalculated; paid months stay frozen (R-2.3.5) and show the difference.
- R-2.3a.2 Two events on the same day: the later-entered one wins, and the history shows both.
- R-2.3a.3 Onboarding (05, step 1) and the SP settings record activity history as dated rows; editing the current type asks for "Od kog datuma?" and never rewrites the past silently.
- Accountant sign-off item: that the income tax brackets are not prorated for a first year that starts mid-year.

## 2.4 Income tax (porez na dohodak, small-entrepreneur regime)

### Keys
| Key | Seed |
|---|---|
| `rs.income_tax.brackets` | `[{"from":0,"to":30000,"fixed":600},{"from":30000,"to":50000,"rate":0.02},{"from":50000,"to":60000,"fixed":1200},{"from":60000,"to":100000,"rate":0.02}]` |
| `rs.income_tax.bracket_bounds` | `lower_exclusive` (a bracket covers `from < x ≤ to`, except the first, which covers `0 ≤ x ≤ to`). **This fixes the current gap bug** (30,000.50 fell between brackets and threw an error). |
| `rs.income_tax.due_day` | `10` (form 1007 and payment by day 10 of the following month) |
| `rs.income_tax.apply_annual_minimum` | `false` (current behaviour, decided Q-RS-01) |
| `rs.income_tax.monthly_minimum` | `0` (current behaviour; the old 50 BAM monthly minimum was removed) |
| `rs.income_tax.expected_income_options` | derived from the bracket `to` values: `[30000, 50000, 60000, 100000]` (never hardcoded) |

### Formula (keep exactly: YTD incremental)
For month M of year Y:
- `ytd = Σ collected income Jan..M`, `prev = Σ Jan..M−1` (both from the income book, slice 13, round2).
- `cum(x)`:
  - `x ≤ 0` → 0,
  - the bracket `b` containing `x`,
  - `b.fixed` and `b.from == 0` → `round2(min(b.fixed, b.fixed × x / b.to))` (a linear ramp, equal to 2% of x up to 600),
  - `b.fixed` and `b.from > 0` → `b.fixed`,
  - `b.rate` → `round2(x × b.rate)`,
  - `x > max(to)` → **over-limit:** the MVP stops calculating and raises the over-limit placeholder (slice 22).
- `monthly_tax = max(0, round2(cum(ytd) − cum(prev)))`.
- Zero income in a month → tax 0 (no obligation row is created, and an existing unpaid row becomes 0).

Worked example (unit test): monthly incomes 300, 1200, 5000, 400 → YTD 300, 1500, 6500, 6900 → cum 6, 30, 130, 138 → monthly 6, 24, 100, 8. Crossing 50,000 in a month adds the jump from 1000.00 to 1200.00.

### Rules
- R-2.4.1 Any change of collected income in month M recalculates tax for M through December of that year. Paid months keep `paid_amount`. The difference `paid_amount − monthly_tax` is shown as overpaid (>0) or still owed (<0) when |diff| ≥ 0.01.
- R-2.4.2 Obligation rows are created when a month has income > 0 and the month has ended. A preview is shown for the running month.
- R-2.4.3 `expected_income` on the SP profile is planning-only. It never changes the calculation.
- R-2.4.4 The per-invoice "informational tax" shows `invoice amount in BAM × first rate bracket`. Display only.

## 2.5 Due dates and obligation states
`due(period, kind) = day due_day of month period+1` (December → January of next year), shifted per `due_shift`: with `next_business_day`, a due date on a Saturday, Sunday or a day in `rs.holidays` (a dated list of RS public holidays, maintained in config per year, including Orthodox Easter and the movable days) moves to the next working day. Slips, emails, reminders and the LATE state all use the shifted date. Missing holiday data for the year raises CONFIG_MISSING in the admin, not a silent fallback.
States, evaluated against "today" (Europe/Sarajevo):

| State | Condition |
|---|---|
| `UPCOMING` | Month not ended yet. |
| `OPEN` | Month ended, unpaid, more than `rs.obligations.due_soon_days` (seed `15`) days before due. |
| `DUE_SOON` | Unpaid, due within `due_soon_days` days. |
| `LATE` | Unpaid and today > due. Show days late. |
| `PAID` | Paid (bank-detected or manual). |
| `PAID_PARTLY` | **New:** bank payments found but their sum < amount − tolerance (slice 15). |

## 2.6 Payment slips (uplatnice) and revenue codes

| Key | Seed | Note |
|---|---|---|
| `rs.revenue_code.contributions.PRIMARY` | `712199` | Vrsta prihoda for SP primary activity contributions. |
| `rs.revenue_code.contributions.OTHER` | `712129` | Supplementary and additional activity. Keep the current app's values. An accountant signs off before go-live (decided Q-RS-05). |
| `rs.revenue_code.income_tax` | `713111` | Small-entrepreneur income tax. |
| `rs.slip.budget_org` | `9999999` | Budžetska organizacija. |
| `rs.slip.reference` | `0000000000` | Poziv na broj. |
| `rs.slip.recipient_name` | `Budžet Republike Srpske` | Current code prints "Budžet RS". |
| `rs.slip.purpose.contributions` | `Uplata doprinosa za {month} {year}` | Template. |
| `rs.slip.purpose.income_tax` | `Porez za {month} {year}` | Template. |
| `rs.treasury_accounts` | list of 8 `{order, bank_name, account_number}` | Public-revenue accounts at RS banks (seed in 2.6.1). |
| `rs.revenue_code_kinds` | `[{prefix:"712",kind:"CONTRIBUTION"},{prefix:"713",kind:"INCOME_TAX"},{prefix:"714",kind:"OTHER"},{prefix:"715",kind:"OTHER"},{prefix:"716",kind:"OTHER"}]` | Used by the matching engine (slice 12). |

### 2.6.1 Treasury accounts (seed, from the current DB)
1. „ATOS BANK" a.d. Banja Luka: 567-241-82000004-96
2. „NLB Banka" a.d. Banja Luka: 562-099-00000556-87
3. UniCredit Bank a.d. Banja Luka: 551-001-00008915-56
4. Banka Poštanska štedionica a.d. Banja Luka: 571-010-00002020-18
5. Addiko Bank a.d. Banja Luka: 552-000-00026269-20
6. Naša banka a.d. Bijeljina, Filijala Banja Luka: 554-004-00000192-37
7. „NOVA BANKA" a.d. Banja Luka: 555-000-08053684-17
8. MF banka a.d. Banjaluka: 572-103-00000090-72

Recipient account rule: the SP's slip uses the treasury account **at the same bank as the SP's default business account** (match by bank name, normalized; generic tokens such as "banka", "a.d.", "Banja Luka" ignored). Without a match, the accountant must pick one in the SP's settings ("Račun za javne prihode"). A slip is never generated with an empty account. It shows a blocking "missing account" state instead.

### 2.6.2 Slip fields (one slip = one payment)
`payer` (SP business name, street address, phone), `purpose` (template), `recipient` (`rs.slip.recipient_name`), `recipient_account`, `amount`, `payer_id_number` (13 digits: JIB, else JMBG), `revenue_code`, `municipality_code` (3 digits, slice 2.7), `budget_org`, `reference`, `tax_period_from` (01/MM/YY), `tax_period_to` (last day/MM/YY), `payment_date` (blank on emailed slips; the current app prints today).
Slips per month: one for contributions (if total > 0) and one for income tax (if > 0). The service-fee slip is a plain payment order to the firm's account (slice 08).

## 2.7 Municipalities (opštine)
- Table `municipality(code 3-digit, name, entity)`. Seed: the RS municipalities from the current `location_communities` (142 rows mixed FBiH/RS in the current DB; the RS subset is cleaned and reviewed by the accountant, decided Q-RS-08).
- An SP has exactly one municipality (the seat of the business). It is required at onboarding. Fuzzy city matching is not used in the new app.

## 2.8 Exchange rates
- `fx.source` = `CBBH` (Central Bank of BiH middle rate). The daily import job stores `(date, currency, units, middle_rate)`.
- `fx.rate_type` = `middle`.
- Conversion of a foreign-currency amount uses **the rate of the transaction date** (bank posting date for collected income, issue date for invoice display). This changes the current behaviour, which used the latest rate at save time. If no rate exists for that date, the latest earlier rate is used, at most `fx.max_staleness_days` (seed `7`) days old. Otherwise the item is flagged "no rate" and blocked from the income book until resolved.
- BAM is pegged to EUR (1 EUR = 1.95583 BAM). Config `fx.fixed.EUR = 1.95583`.

## 2.9 Activity codes
See slice 03.

## 2.10 Full key index (for the builder)
`rs.small_sp.*`, `rs.contributions.*`, `rs.salary.*`, `rs.income_tax.*`, `rs.obligations.due_soon_days`, `rs.revenue_code.*`, `rs.revenue_code_kinds`, `rs.slip.*`, `rs.treasury_accounts`, `rs.forms.1002.*` (slice 10), `rs.forms.1007.*` (slice 10), `rs.income_tax.standard_rate`, `bih.pdv.*`, `books.*` (slice 26), `matching.*` (slice 12), `ocr.*` (slice 09), `notify.*` (slice 18), `fx.*`, `billing.*` (slice 19), `app.locale.*`.
