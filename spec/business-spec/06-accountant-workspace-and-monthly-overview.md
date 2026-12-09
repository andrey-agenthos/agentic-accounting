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
- Row click → expands an inline detail: obligations breakdown, last statement, top 3 questions with one-click answers (the same as 12.5). *Approved 2026-12-09 (6.7.2): the row opens the entrepreneur panel instead, where every action for that entrepreneur is done without leaving Pregled; "Open SP" in the ⋯ menu stays as the one deliberate way into the SP workspace.*

## 6.3 Waiting for you ("Čeka vas", decided 2026-12-09, reworked the same day)
**The one place for everything that needs a person to do something.** First row of the firm menu, with a badge. Scope: the SPs the member can see, and only what the member's role may resolve. SP users do not see it (they keep "Za potvrdu" with their own questions).

### 6.3.1 What belongs here (the inclusion rule)
An **action item** is a *state*, not an event: something is open, a person has to act, and the app cannot go on, or a deadline or a loss follows, until they do. It appears when the state starts and **disappears by itself when the cause is gone** (a statement is uploaded, a sender is approved, the obligation is paid). There is no dismiss and no snooze (Q-CV-02).
- **In:** decisions only a person can make, missing input, things blocking the monthly send, deadlines that need a filing or a payment, limits crossed, firm-account problems that stop a feature.
- **Out:** information that needs no action (`invoice_paid`, `invoice_overdue`, `email_imported`, `statement_parsed`, `config_changed`). They stay in the notification centre (18), which is a log of events; "Čeka vas" is a list of open tasks. A rule of thumb for new items: if it can be "read" and then forgotten without harm, it is a notification.
- **Waiting on someone else is not a task for the member.** Lines forwarded to the entrepreneur ("Čeka preduzetnika") are listed inside the **Izvodi** tab, after the member's own lines and with their status, so the member never leaves the page to see them; they are not in the badge or the counts below. (Q-CV-01)

### 6.3.2 Groups and sources
Groups are gathered into **modules**, and each module is one tab (`?tab=statements|email|send|deadlines|limit|account`): **Izvodi** holds the three line groups (Za potvrdu, Duplikati, Nedostaje), every other group is its own module. A group has a severity tone (danger, warning, info) used by its tile and rows. Counts are in **units of work** (one line, one email, one missing statement), so the badge says how much there is to do.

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
- **No figure strip, one tab row.** The module tabs sit next to the page title, after a vertical separator, as on every list page. Nothing else sits in that row and nothing on the page navigates away from it. When nothing is open there are no tabs and the list shows the empty state: "Sve je riješeno".
- **Tabs:** one tab per module **that has items**, in the order Izvodi, Pošta, Slanje, Rokovi, Limit, Biro; there is no "Sve" tab. Each tab carries its count as a coloured number badge (the worst open tone of its groups). A module with nothing open has **no tab**; Izvodi also shows (with a muted 0) when only forwarded lines are open. If the member is inside a tab when its last item is resolved, the tab stays for as long as they are on it and shows the empty state; it disappears when they leave it. With no `?tab=`, or a `?tab=` of a module with no items, the first module with items opens. Older links to a group (`?tab=confirm`) open its module.
- **The module's own list says what to do.** Each row carries what it needs (the line's review type, the email's status, the item's text), so there are no sub-tabs. **Izvodi** shows every open line, firm-wide, with the review sheet, one-click answers, bulk actions and keyboard flow of 12.5: the member's lines first ("Za pregled"), then the ones forwarded to the entrepreneur ("Čeka preduzetnika"); the two built-in views and the Status filter narrow to either. **Pošta** shows the held-email list with its four actions (25). The other modules show the item list for their group: severity dot, what, entrepreneur, since or due date; the whole row opens the place where it is fixed, as a layer over this page (6.7).
- **Badge** on the menu row: the total of units in all groups the member sees (99+ above 99), tone warning, or danger when any danger item is open.
- Freshness: the page and the badge refetch every minute and on window focus; resolving an item removes it at once (optimistic) and the counts follow the server.
- Phones: the same definitions as cards (11.11); the tabs scroll horizontally below the title.

### 6.3.4 Rules
- An item is shown to a member only if the member can see its SP (assigned, or OWNER) **and** holds the permission that resolves it. A member who cannot resolve a group does not see its tile, tab or count; the badge never counts what they cannot open.
- Sources never disagree with their own screens: the count of a group equals the count the source screen shows for the same filter (for lines: the overview's "review" and the send run's OPEN_QUESTIONS, 12.5.5).
- Each item links to the exact place where it is fixed (a sheet, a filtered list or a settings page), never just to a section. *Approved 2026-12-09 (6.7): for an item of one entrepreneur that place is always a drawer or dialog opened on "Čeka vas" itself, never a screen of the SP workspace.*
- Notifications (18) and action items share causes: when a notification type of 18 describes an open state (`statement_missing`, `obligation_late`, `email_held`, ...), the same state is an action item here, and the notification's `action_url` is this item's link. Marking the notification read does not touch the item.

### 6.3.5 Acceptance
- AC-6.7 An OWNER with 3 held emails, 5 open matching lines and email import not set up sees the badge 9 (3 + 5 + 1), tiles Pošta 3, Za potvrdu 5, Biro 1, and the tabs Izvodi 5, Pošta 3, Biro 1; the page opens on Izvodi.
- AC-6.8 Approving a held email in Pristigla pošta lowers the Pošta tile and the badge by one without a reload of the page the user is on.
- AC-6.9 An ACCOUNTANT never sees the Biro tile, its count or its rows; the same account sees Pošta only for held email they may decide.
- AC-6.10 A line forwarded with "Pitaj preduzetnika" leaves the badge and stays in the Izvodi list with the status "Čeka preduzetnika"; when the entrepreneur answers it does not return, and when the answer is rejected it returns to Za potvrdu.
- AC-6.13 With only 3 held emails open, the only tab is Pošta (3); resolving the last one while on Pošta keeps the tab with its empty state until the user leaves it, then it is gone.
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

## 6.7 Working in place ("Rad na mjestu")
> **Status: approved 2026-12-09 (all defaults of Q-WP-01 to Q-WP-06 accepted, see 90). Not built yet.** Build notes: tech 11.15.

### 6.7.1 The rule
- **R-6.7.1** A member on a firm screen (Čeka vas, Pregled, Izvodi, Slanje obaveza, Pristigla pošta, Preduzetnici) finishes the job on that screen. **No action started there moves them into an SP workspace.** The action opens on top of the firm page, for that entrepreneur, and saving or closing it leaves the page exactly as it was: same month, tab, filters, sort, scroll position and selected rows.
- **R-6.7.2** The SP workspace stays, for working through one entrepreneur in depth (income book, rules, customers, SP settings, history). It is reached only on purpose: the switcher in the menu, or the link "Otvori preduzetnika". That link is always a secondary link, never what an action button does.
- **R-6.7.3** An SP screen opened with "Otvori preduzetnika" shows a way back ("← Mjesečni pregled") that restores the firm page as it was left.

### 6.7.2 The entrepreneur panel
One drawer for one entrepreneur, the same on every firm screen. It opens from a row click on Pregled (it replaces the inline detail of 6.2) and from the entrepreneur's name anywhere else on a firm screen (a line on Izvodi, a row of Čeka vas, Slanje obaveza, Pristigla pošta). Top to bottom:
1. **Header:** name, JIB, flags (paused, over the limit), and the month (the page's month where the page has one, otherwise the default of Q-AW-01).
2. **Total for payment** and the state of the month (ready, to review, statement missing, emailed).
3. **Čeka vas, for this entrepreneur:** their open action items (the rows of 6.3, narrowed to this SP), each with its one-step fix. The first three open lines show their one-click answers right here (12.5.2); "Sve stavke (N)" steps through all of them without leaving the panel.
4. **Radnje** (shown by permission): Nova faktura · Novi trošak · Učitaj izvod · Učitaj dokument · Pošalji obaveze ovom preduzetniku · Obrasci (uplatnice PDF, 1002 PDF, XML 1002, 1007 PDF).
5. Month figures, obligations with "Označi plaćeno", statement coverage, email status, limit bar.
6. **Footer:** the link "Otvori preduzetnika".

### 6.7.3 Tasks that run in place
| Task | Opens as | Started from | When done |
|---|---|---|---|
| New invoice, also "from this payment" (customer, amount, date and currency taken from the bank line) | Invoice dialog (17.2) | Panel; an inflow line in the review sheet | Invoice saved. Started from a line: the line is matched to it at once (the answer "Nova faktura iz uplate", 12.5.2) and the next line gets focus |
| New expense, also from an outflow line | Expense dialog (14) | Panel; an outflow line | Expense saved; the line is linked to it |
| New customer | Customer dialog over the invoice dialog (Q-WP-03) | "+ Novi kupac" in the invoice's customer field | The new customer is selected in the invoice |
| Upload a statement | Statement upload dialog (11), entrepreneur already chosen | Panel; "Nedostaje" items; a `STMT_GAP` line | The item clears when the statement covers the gap |
| Upload a document | Document upload dialog (9) | Panel | As in 9 |
| Answer a line | Review sheet (12.5) | Every list of lines; the panel | The line leaves the open set; next line gets focus |
| Obligation: see it, mark paid, download slip or form | Obligation drawer (15) | Panel; "Rokovi" items | The item clears when paid |
| Send obligations to this entrepreneur | Email preview with "Pošalji" (8) | Panel; "Slanje" items | Email status of the row changes |
| Open a record a task made or touched (invoice, expense) | Its own detail drawer, with its usual actions (send, mark paid, credit note, edit) | "Otvori" in the toast after saving; "upareno sa" on a line | Stays on the firm page |
| Fill in SP data the slips and forms need (JMBG, municipality, treasury account, contact email) | The SP edit dialog on that step (05.3) | "Nedostaje" SP-data items; the tooltip of a disabled XML action | The item clears |

### 6.7.4 How it behaves
- **Layers:** firm page, then one drawer, then one dialog. A task that is itself a drawer (a line, an obligation, an invoice) takes the panel's place and has a back arrow to the panel; two drawers are never shown side by side.
- **Whose record it is:** every in-place drawer and dialog names the entrepreneur in its header, because the page behind it shows many of them.
- **After saving** the member stays where they were. A toast confirms, with "Otvori" for the new record. The row, the panel, the figures and the "Čeka vas" badge update without a reload.
- **Closing a form with unsaved input** asks before discarding, the same as in the SP workspace.
- **The side menu does not change:** the "Preduzetnik" group keeps the entrepreneur it showed before; opening a panel does not switch it.
- **The address bar keeps the open panel and task**, so a reload restores them and the browser's Back closes the top layer first (Q-WP-05).
- **Permissions** are those of the SP workspace: an action the member may not do is not shown, and an ACCOUNTANT can open the panel only for assigned entrepreneurs.
- **Phones:** the panel and task drawers are bottom sheets, dialogs near full screen; the same rules.
- SP users are not affected; they have no firm screens.

### 6.7.5 What changes on today's screens
| Screen | Today | With this rule |
|---|---|---|
| Pregled, row drawer | Two buttons: "Slanje obaveza" (goes to the send page) and "Otvori preduzetnika" (goes to the SP dashboard). "Riješi" goes to Izvodi | The entrepreneur panel (6.7.2). Sending, lines, invoices, expenses and statements are done in it |
| Izvodi (firm), line sheet | "Napravi fakturu" and "Unesi trošak" go to the SP's Fakture and Troškovi with an empty form; the member then returns and picks the invoice by hand | Both open in place, prefilled from the line, and link the line when saved. "Otvori izvode" stays as a secondary link |
| Čeka vas | "Rokovi" rows go to the SP's Doprinosi; "Limit" rows go to the SP dashboard | "Rokovi" rows open the obligation drawer; "Limit" and SP-data rows open the panel. No row leads into an SP workspace (6.3.4) |
| Slanje obaveza | An entrepreneur not ready because of open questions sends the member to Izvodi | "Riješi otvorena pitanja" steps through the lines in place; the readiness updates |
| Notifications | Open the `action_url` | A notification of a state that is an action item opens the same in-place fix. Event notifications (invoice paid) still open the record in the SP workspace (Q-WP-04) |

### 6.7.6 Not in place (SP workspace only)
Income book, rules, the customers list, SP settings, the SP dashboard, calculators with the SP's figures. These are for studying one entrepreneur, not for clearing a firm-wide list.

### 6.7.7 Acceptance
- AC-6.14 On Pregled with a filter, a sort and row 40 scrolled into view: open the panel, "Nova faktura", save. The member is still on Pregled with the same filter, sort and scroll, the panel is open, and the row's issued count is one higher. The address never left `/overview`.
- AC-6.15 On Izvodi, an `IN_UNKNOWN` line of 350,00 from UPWORK: "Napravi fakturu" opens the invoice dialog with the amount, the line's date and the customer when the counterparty is known. Saving matches the line, removes it from the open set, moves focus to the next line, and lowers the "Čeka vas" badge by one.
- AC-6.16 On Čeka vas, tab Rokovi: a row opens the obligation drawer; "Označi plaćeno" removes the row; the member is still on Rokovi.
- AC-6.17 A reload with the panel and the invoice dialog open restores both. Back closes the dialog, then the panel, then leaves the page.
- AC-6.18 An ACCOUNTANT who opens a panel address for an entrepreneur not assigned to them gets "not found", and no data.
- AC-6.19 No button on any firm screen leads to an SP workspace address. Only the link "Otvori preduzetnika" and the switcher do.
- AC-6.20 Every drawer and dialog opened in place shows the entrepreneur's name in its header.
- AC-6.21 Opening a panel for entrepreneur B while the side menu shows entrepreneur A leaves the menu on A.
