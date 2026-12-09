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

## 6.3 Waiting for you ("Čeka vas", decided 2026-12-09, reworked the same day)
**The one place for everything that needs a person to do something.** First row of the firm menu, with a badge. Scope: the SPs the member can see, and only what the member's role may resolve. SP users do not see it (they keep "Za potvrdu" with their own questions).

### 6.3.1 What belongs here (the inclusion rule)
An **action item** is a *state*, not an event: something is open, a person has to act, and the app cannot go on, or a deadline or a loss follows, until they do. It appears when the state starts and **disappears by itself when the cause is gone** (a statement is uploaded, a sender is approved, the obligation is paid). There is no dismiss and no snooze (Q-CV-02).
- **In:** decisions only a person can make, missing input, things blocking the monthly send, deadlines that need a filing or a payment, limits crossed, firm-account problems that stop a feature.
- **Out:** information that needs no action (`invoice_paid`, `invoice_overdue`, `email_imported`, `statement_parsed`, `config_changed`). They stay in the notification centre (18), which is a log of events; "Čeka vas" is a list of open tasks. A rule of thumb for new items: if it can be "read" and then forgotten without harm, it is a notification.
- **Waiting on someone else is not a task for the member.** Lines forwarded to the entrepreneur ("Čeka preduzetnika") are shown as a separate, muted tile that opens the "Izvodi" list; they are not in the badge or the counts below. (Q-CV-01)

### 6.3.2 Groups and sources
Each group is a tab (`?tab=`). A group has a severity tone (danger, warning, info) used by its tile and rows. Counts are in **units of work** (one line, one email, one missing statement), so the badge says how much there is to do.

| Group (tab) | What is in it | Who can resolve | Resolves by |
|---|---|---|---|
| **Za potvrdu** (`confirm`) | Matching questions `IN_MATCH`, `IN_UNKNOWN`, `IN_DIFF`, `OUT_CATEGORY`, `OUT_OBLIGATION`, `OUT_OBLIGATION_DIFF`, `OUT_DOCUMENT` that are open and not forwarded (12.5) | OWNER, ACCOUNTANT | Answering the line in the review sheet |
| **Duplikati** (`duplicates`) | `OUT_DUPLICATE` | same | same |
| **Nedostaje** (`missing`) | `STMT_GAP`, `RATE_MISSING`; a month with no statement covering it by `notify.stmt_missing_day`; an SP missing data the slips or forms need (JMBG, municipality, treasury account, contact email) | same; SP data: whoever may edit the SP | Uploading the statement, entering the rate or the data |
| **Pošta** (`email`) | Held email ("Na čekanju", 25.4), documents that could not be attributed (Unassigned, 25.6), emailed bills "Čeka skeniranje" (auto-scan off, AC-25.12), email held for lack of credits or quota | OWNER, ACCOUNTANT (credits: OWNER) | Approve or decline, assign to an SP, confirm the scan cost, add credits |
| **Slanje** (`send`) | The obligations email run for month M not done by `notify.email_run_reminder_day`; a send that failed after retries; an obligation that changed after its email was sent | OWNER, ACCOUNTANT | Running or retrying the send (08) |
| **Rokovi** (`deadlines`) | An obligation due within `notify.due_days_before` or late and unpaid; Obrazac 1011 (January) and the annual return (by 31 March) not yet filed ("Predato", 91.1 #5) | OWNER, ACCOUNTANT | Marking paid, filing, marking submitted |
| **Limit** (`limit`) | An SP at 80 or 90 percent of the limit, projected over it, or over it (22) | OWNER, ACCOUNTANT | Leaves when the year ends or the SP is closed; the item is a prompt to talk to the SP, so it clears only when the cause does (Q-CV-03) |
| **Biro** (`account`) | Email import not set up to the end (replaces the monthly-overview banner), OCR credits low or empty, statement quota low, trial ending, payment failed, salary average missing for the new year | OWNER only | Fixing it in Postavke, buying credits, paying |

Items keep their own rules from their slices; this file only says that they appear here. New groups and sources are added by extending the registry in tech 13, and by a row in this table.

### 6.3.3 Layout
- **Figure strip on top:** one tile per group that has at least one item, with its count and tone (click opens the tab); the muted "Čeka preduzetnika" tile only when it has lines. When nothing is open the strip is replaced by the empty state: "Sve je riješeno".
- **Tabs below:** **Sve** and one tab per group **that has items**. Each tab carries its count as a number badge (tone of the group). A group with nothing open has **no tab and no tile**, so the user sees only what needs doing and the row shrinks as work gets done. If the member is inside a tab when its last item is resolved, the tab stays for as long as they are on it and shows the empty state ("Sve je riješeno u ovoj grupi"); it disappears when they leave it. A `?tab=` link to a group with no items opens **Sve**.
- **Sve** is a list of items, one row per *item*: severity dot, what ("Za potvrdu · 12 stavki", "Na čekanju · ana@lanaco.ba", "Izvod za oktobar nedostaje"), entrepreneur (empty for firm-wide items), group, since or due date, and the whole row opens the place where it is fixed. Matching lines are rolled up per entrepreneur and group, so 40 open lines are a few rows, not 40; the row's button opens the group's tab filtered to that entrepreneur.
- **A group tab** shows the screen best suited to resolving that group: `confirm`, `duplicates` and `missing` show the firm-wide line list with the review sheet, one-click answers, bulk actions and keyboard flow of 12.5; `email` shows the held-email list with its four actions (25); the others show the item list filtered to the group. Every group tab carries the filters entrepreneur, severity and (where it has one) due date.
- **Badge** on the menu row: the total of units in all groups the member sees (99+ above 99), tone warning, or danger when any danger item is open.
- Freshness: the page and the badge refetch every minute and on window focus; resolving an item removes it at once (optimistic) and the counts follow the server.
- Phones: the same definitions as cards (11.11); tiles scroll horizontally.

### 6.3.4 Rules
- An item is shown to a member only if the member can see its SP (assigned, or OWNER) **and** holds the permission that resolves it. A member who cannot resolve a group does not see its tile, tab or count; the badge never counts what they cannot open.
- Sources never disagree with their own screens: the count of a group equals the count the source screen shows for the same filter (for lines: the overview's "review" and the send run's OPEN_QUESTIONS, 12.5.5).
- Each item links to the exact place where it is fixed (a sheet, a filtered list or a settings page), never just to a section.
- Notifications (18) and action items share causes: when a notification type of 18 describes an open state (`statement_missing`, `obligation_late`, `email_held`, ...), the same state is an action item here, and the notification's `action_url` is this item's link. Marking the notification read does not touch the item.

### 6.3.5 Acceptance
- AC-6.7 An OWNER with 3 held emails, 5 open matching lines and email import not set up sees the badge 9 (3 + 5 + 1), tiles Pošta 3, Za potvrdu 5, Biro 1, and the tab Sve lists the three groups' rows.
- AC-6.8 Approving a held email in Pristigla pošta lowers the Pošta tile and the badge by one without a reload of the page the user is on.
- AC-6.9 An ACCOUNTANT never sees the Biro tile, its count or its rows; the same account sees Pošta only for held email they may decide.
- AC-6.10 A line forwarded with "Pitaj preduzetnika" leaves the badge and appears in the "Čeka preduzetnika" tile; when the entrepreneur answers it does not return, and when the answer is rejected it returns to Za potvrdu.
- AC-6.13 With only 3 held emails open, the tabs are Sve and Pošta (3); resolving the last one while on Pošta keeps the tab with its empty state until the user leaves it, then it is gone.
- AC-6.11 With nothing open, the page shows "Sve je riješeno" and the menu row has no badge.
- AC-6.12 Paying an obligation removes its Rokovi item; deleting it from the notification centre does not.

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
