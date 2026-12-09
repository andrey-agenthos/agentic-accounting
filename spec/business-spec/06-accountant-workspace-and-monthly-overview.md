# 06 · Accountant workspace: monthly overview, questions inbox, SP switcher

> Depends on: 05, 12, 13, 15, 08, 10.

## 6.1 Navigation (accountant)
Firm-level menu: **Čeka vas** (everything waiting for a person, with a count badge; replaces "Pitanja", see 6.3) · **Pregled** (monthly overview, the home page) · **Preduzetnici** (SP list and management) · **Izvodi** (bulk statement upload and coverage) · **Slanje obaveza** (slice 08) · **Kalkulatori** · **Podešavanja biroa**.
SP-level menu (inside an SP; the switcher is always at the top: search by name or JIB, recent SPs, ⌘K): Kontrolna tabla · Kupci · Fakture · Troškovi · Izvodi · Za potvrdu · Knjiga prihoda · Porezi i doprinosi · Kalkulatori · Podešavanja SP-a.

**SP user navigation (new, decided 2026-12-07):** an SP who logs in sees only the SP-level menu above for their own SP, with no firm-level menu and no SP switcher; "Za potvrdu" shows only items addressed to the SP (Q-T-01, default: accountant-only items and internal notes are hidden). Settings show the SP's own data, security and notification preferences; business data, bank accounts, activity type and the service fee are read-only for them.

## 6.2 Monthly overview ("Pregled")
Month selector (default: **the previous month** until its obligations email is sent, then the current month; decided Q-AW-01). Scope: the SPs the member can see. Assignee filter (OWNER).

**Table, one row per SP:**
| Column | Definition |
|---|---|
| Preduzetnik | Name, JIB (muted), assignee avatar, status flags (small/over-limit, paused) |
| Prihodi | Collected income of the month (income book), BAM |
| Rashodi | Expenses of the month (all classes except transfers and owner withdrawals) |
| Razlika | Prihodi − Rashodi |
| Fakture izdate / plaćene | Count issued in the month / count paid in the month (with amounts on hover) |
| Limit | YTD % of 100k (mini bar; amber ≥ 80%, red ≥ 90%) |
| Porez | Income tax for the month, status chip |
| Doprinosi | Contributions for the month, status chip |
| Naknada | Service fee for the month, status chip |
| Ukupno za uplatu | Unpaid tax + contributions + fee (this month + earlier unpaid, shown as "+ 120,00 ranije") |
| Izvodi | Coverage: "Do 31.10. ✓" or "Nedostaje" |
| Pitanja | Count of open review items (click → that SP's queue) |
| Email | Obligations email status for the month: not sent / queued / sent (date) / failed / opened (if tracked) |
| Mjesec | Close checklist progress "3/4", or ✓ closed |
| ⋯ | Open SP · Slip PDF · 1002 PDF · **XML 1002** · 1007 PDF · Send email to this SP only · Mark fee paid |

- Footer totals for every numeric column.
- Sort on every column. Filters: has questions, missing statements, email not sent, late obligations, near limit, assignee.
- Bulk selection → Send email (slice 08), XML ZIP, PDF ZIP (slips + forms), Mark fee paid.
- Export CSV/XLSX of the table.
- Row click → expands an inline detail: obligations breakdown, last statement, top 3 questions with one-click answers (the same as 12.5).

## 6.3 Waiting for you ("Čeka vas", decided 2026-12-09)
The firm-level inbox, first row of the menu, with a badge of open items. Scope: the SPs the member can see.
- **Figure strip on top:** one tile per group with its count (click opens that tab): **Za potvrdu** (matching questions: `IN_MATCH`, `IN_UNKNOWN`, `IN_DIFF`, `OUT_CATEGORY`, `OUT_OBLIGATION`, `OUT_OBLIGATION_DIFF`, `OUT_DOCUMENT`), **Duplikati** (`OUT_DUPLICATE`), **Nedostaje** (`STMT_GAP`, `RATE_MISSING`), **Čeka preduzetnika** (opens the firm "Izvodi" list on that state). When nothing is open the strip says so.
- **Tabs below** (`?tab=`): Sve, and one per group. Each is the firm-wide line list with the same review sheet, one-click answers and bulk actions as 12.5; only lines that block the monthly send are listed.
- **Planned groups** (added as their data exists): unapproved email senders ("Na čekanju", business 25), duplicate invoices, failed obligations emails, SPs near the 100k limit.
- Keyboard flow and "Prihvati sve predložene" work as in 12.5.
- SP users do not see this screen (they keep "Za potvrdu" with their own questions).

## 6.4 SP list ("Preduzetnici")
Table: name, JIB, activity code, status, assignee, monthly fee, onboarding date, last activity. Actions: open, edit data, change fee (dated: "od mjeseca"), assign, pause, close, end collaboration (OWNER), export data.
"Dodaj preduzetnika" → wizard (05.3). "Uvezi" → bulk (05.4).

## 6.5 Activity log
Per firm and per SP: who did what and when (including `system`). Filters by member, SP, action type, and date. Kept `audit.retention_years` = 10.

## 6.6 Acceptance
- AC-6.1 The overview for 100 SPs loads in < 2 s (server-side aggregation).
- AC-6.2 The totals row equals the sum of the visible rows under any filter.
- AC-6.3 An ACCOUNTANT sees only assigned SPs. The totals reflect only them.
- AC-6.4 The XML 1002 action is disabled with a tooltip listing the missing data when the SP has no JMBG.
