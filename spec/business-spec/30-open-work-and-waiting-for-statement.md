# 30 · "Otvoreno": whose move it is, and a statement that is on its way

> **Status: built 2026-12-23 on `claude/open-work-spec-30`, both slices (tech 13.10), merged to `main` the same day. The direction is approved by the product owner (menu group "Otvoreno" with three children; a statement that arrives by itself is not the member's task). The defaults of Q-OW-01 to Q-OW-05 (30.9) are proposals: built as written, still to be confirmed.** Depends on: 28 (steps, tasks, buckets), 06 (6.3 hub), 25 (email import), 18 (`notify.stmt_missing_day`). Build notes go to tech 13 (new section 13.10) and 11.
> Where this file and 28 disagree, this file wins. It amends 28.5.2 (`missing_statement`), 28.7 (vocabulary), 28.13.6 (buckets) and tech 13.5 (menu row).

## 30.1 What is wrong today
Seen in "Čeka vas" → month tab: rows "Izvod za Novembar 2026. nije stigao" for entrepreneurs whose bank statement reaches the firm address by email on its own (25). In the first days of a month the statement is simply not there yet; it arrives the next day or two and the row disappears without anyone doing anything.

1. **"Čeka vas" lists work that is nobody's.** The list promises "what you do" (28.13.2). A row that resolves itself teaches the member to ignore rows.
2. **The count cannot reach zero.** The progress line reads "24 čeka vas · 0 čeka preduzetnika" while most of the 24 are waiting for a file in transit.
3. **There is no place for "waiting, not on me".** The work waiting for the entrepreneur is split between a bucket of the progress line and a built-in view of "Stavke"; the statement in transit has no state at all.

## 30.2 The principle
Open work is sorted by **whose move it is**. Three answers, three places, one name each:

| Whose move | Name (`ba`) | Meaning |
|---|---|---|
| The member | **Čeka vas** | A task: the member can act now (28.5). Unchanged |
| The entrepreneur | **Čeka preduzetnika** | Notified and not yet due; lines forwarded to the entrepreneur (28.5.2, last bullet) |
| Nobody: it arrives by itself | **Čeka izvod** | The month's statement is expected by email and its arrival window has not passed |

- **R-30.1** An item is in exactly one of the three. When the window of "Čeka izvod" passes without a statement, the item moves to "Čeka vas" by itself (it is computed, tech 13.1; nothing is stored or migrated).
- **R-30.2** Only "Čeka vas" is counted in a toned badge. The other two show a plain, muted number: they are there to be looked at, not worked off.

## 30.3 The menu: "Otvoreno"
- **R-30.3** The first row of the firm menu becomes a group **"Otvoreno"** (a pure group, always open, like "Prijem"; icon as "Čeka vas" has today) with three children, in this order:

  | Child | Route | Count |
  |---|---|---|
  | Čeka vas | `/attention` (unchanged, with its tabs) | The existing menu badge (`badgeCount`), in its tone |
  | Čeka preduzetnika | `/waiting-entrepreneur` | Rows of the page, muted, no tone |
  | Čeka izvod | `/waiting-statement` | Rows of the page, muted, no tone |

- **R-30.4** The staff home page stays `/attention`; `/` redirects as today. On phones the bottom tab stays "Čeka vas"; the other two are behind "More" under the same group.
- **R-30.5** A child with nothing in it stays in the menu with no number (the menu does not jump). Its page shows the standard empty state.
- **R-30.6 Vocabulary (amends 28.7).** "Otvoreno" is allowed as the name of this group only: all open work, whoever has the move. It is still not a synonym of "Čeka vas" and is not used for a task, a tab, a column or a filter of work. New row of the table: *a statement expected by email, not yet arrived* → **Čeka izvod**. The messages test (28.7) allows the one new key.

## 30.4 "Čeka izvod": the statement is on its way
- **R-30.7 Who expects a statement automatically.** An entrepreneur for whom at least one statement has already been imported through the firm address (a completed `statement_upload` with `source = 'EMAIL'`). Everyone else has no automatic channel: for them nothing changes, `missing_statement` is a task from the first day of the next month as today (AC-28.2 still holds for them).
- **R-30.8 The arrival window.** For month M it runs from the first day of M+1 to the end of day `notify.stmt_missing_day` (seed 5) of M+1, the same day the `statement_missing` notification fires (18). It ends earlier when a legal date is close: never later than `notify.due_days_before` (first value) days before the earliest legal date the missing statement puts at risk (R-28.19). The last day of the window is the **expected-by date**.
- **R-30.9 Inside the window** (the entrepreneur expects a statement automatically, the statement does not cover M, today is within the window):
  - there is **no `missing_statement` task**: not in "Čeka vas", not in its badges, not in the tracker's task count;
  - the Priprema step is `waiting` (when it has no other open task), second line **"Čeka izvod"**; with other Priprema tasks the step is `yours`/`late` by those tasks, as today;
  - the entrepreneur's bucket (28.13.6) is the new **`waiting_statement`** when no task is open; with any other task it stays `yours`;
  - sending stays blocked exactly as today (no statement, no figures); only the wording and the place change;
  - the panel shows, under Priprema, one plain line: **"Izvod za {mjesec} se očekuje e-poštom do {datum}"** with the secondary button "Otpremi izvod" (the existing upload task), so a member who has the file can still upload it. It is not a task row: no deadline pill, no red or amber.
- **R-30.10 After the window** nothing is special: the `missing_statement` task appears with the deadline, tone and button of 28.13. Its sentence gains one clause for these entrepreneurs: **"Izvod za {mjesec} nije stigao · očekivan do {datum}"** (an ICU select inside the same key, R-28.29).
- **R-30.17 The contributions return waits with the statement** (decided 2026-12-23). Inside the window "prijava 1002" (`contributions_unfiled`) is no task; Prijava is `not_yet` ("Nakon pripreme"). It becomes a task when the statement arrives or the window passes, whichever is first. It can still be marked filed in the panel. The other returns are not affected.
- **R-30.11 The pill** (R-28.6, where there is room for one): first open step Priprema in state `waiting` because of the statement → **"Čeka izvod"**, in the `waiting` tone. No new tone or icon: `waiting` already means "not your move".
- **R-30.12 The progress line** (R-28.28) gains the bucket between "spremno za slanje" and "čeka preduzetnika": **"{N} čeka izvod"**. Buckets stay exclusive and add up to the active entrepreneurs. "čeka izvod" and "čeka preduzetnika" link to their pages; the others filter as today.

### The page `/waiting-statement`
- **R-30.13** A standard list page (`ListDefinition`, table on desktop, cards below 768 px), one row per active entrepreneur of the working month in the bucket `waiting_statement` (in the window, with no other task, so that the page, the bucket and the menu number are one figure, AC-30.6; one with another task is in "Čeka vas" and the panel says until when the statement is expected):

  | Column | Content |
  |---|---|
  | Očekuje se do | The expected-by date, plain text (never a red or amber pill) |
  | Preduzetnik | Name |
  | Mjesec | The month the statement is for |
  | Posljednji izvod | The date the statements reach (`statements_through`), a dash when none |
  | Radnja | "Otpremi izvod" (opens the upload task in place, tech 13.3) |

  Default sort: expected-by ascending, then name. Search by entrepreneur. A row opens the entrepreneur's panel in place, as rows of the month tab do. No bulk actions. Empty state: "Nijedan izvod nije na čekanju".

## 30.5 "Čeka preduzetnika": the page `/waiting-entrepreneur`
What is already computed, in one place. Two tabs (`?tab=payments|lines`), the first with rows opens:
- **R-30.14 "Uplate"**: the entrepreneurs of the working month in the bucket `waiting_sp` whose Uplata step is `waiting` (notified, nothing due within `notify.due_days_before`). Columns: Rok (earliest unpaid due date, plain), Iznos (unpaid sum), Preduzetnik, Poslano (date of the email). A row opens the panel. No action button: there is nothing for the member to do, and a reminder email is still out of scope (Q-ST-12).
- **R-30.15 "Stavke"**: the statement lines forwarded to the entrepreneur (queue `WAITING_SP`), the existing line list with that filter. They **leave** the "Stavke" tab of "Čeka vas", which then shows the member's lines only (`NEEDS_REVIEW`); its built-in view "waiting-sp" is removed. `waiting_others` no longer keeps the tabs of "Čeka vas" visible on its own.
- **R-30.16** The menu number of "Čeka preduzetnika" is the rows of both tabs.

## 30.6 What does not change
The task catalog (28.5.2) apart from R-30.9/R-30.10; deadlines, amounts and tones (28.13); the "ready to send" notice line; the `statement_missing` notification; the SP workspace; the API links of action items.

## 30.7 Acceptance
- **AC-30.1** On 2.12.2026 an entrepreneur with an earlier email statement and no November statement has no row in "Čeka vas", is counted in "čeka izvod" in the progress line and in the menu, and is a row of `/waiting-statement` with "Očekuje se do 5.12.". The tracker shows "1 Priprema · Čeka izvod" in the waiting tone.
- **AC-30.2** The same entrepreneur on 6.12.2026 has left `/waiting-statement` and is a `missing_statement` task in "Čeka vas" ("… nije stigao · očekivan do 5.12."), amber, with the legal date in "Rok" (AC-28.13 unchanged from here on).
- **AC-30.3** An entrepreneur with no earlier email statement is a `missing_statement` task on 2.12.2026, as before this slice.
- **AC-30.4** When the statement arrives (or is uploaded from the "Čeka izvod" row) the row disappears from `/waiting-statement` and no task was ever shown.
- **AC-30.5** An entrepreneur in the window who also lacks a JMBG is one task in "Čeka vas" (`missing_data`), bucket "čeka vas"; the panel shows that task and the "se očekuje" line.
- **AC-30.6** The buckets of the progress line, the new one included, add up to the active entrepreneurs; "čeka izvod" equals the rows of `/waiting-statement` and the menu number.
- **AC-30.7** The menu shows the group "Otvoreno" with the three children; only "Čeka vas" has a toned badge; `/` still opens `/attention`.
- **AC-30.8** A line forwarded to the entrepreneur is on `/waiting-entrepreneur?tab=lines` and not in "Čeka vas" → "Stavke"; a notified entrepreneur due in 12 days is on `?tab=payments` and has no task (AC-28.6).
- **AC-30.9** With a legal date 3 days after the first of the month, the window ends before `notify.stmt_missing_day` (R-30.8) and the task is in "Čeka vas" from that day.

## 30.8 Build notes
- **One place computes it.** The window and "expects automatically" are derived in `overviewFrom` (`apps/api/src/obligations/overview.repository.ts`, tech 13.8): a column for the expected-by date (null outside the window), `f_missing_statement` false inside it, `prep_count`, `prep_state` and `bucket` following R-30.9. `f_blocked` and `readiness` keep using `statements_ok`. The `month` action source and `monthIssues` then need no rule of their own.
- **Contract** (`packages/contracts`): `OverviewRow` gains `statement_expected_until` (date or null); `MONTH_BUCKETS` gains `waiting_statement` (also in `ActionItemsSummary.month.buckets`); `DEFAULT_STMT_MISSING_DAY = 5` next to the other seeds, read through `ObligationSettings` like the send day (28.11).
- **Web.** Menu: `FIRM_NAV` in `apps/web/src/app/nav.ts` (a group with `children`), the badge and the muted numbers in `app/shell.tsx`. Pages are vertical slices in `src/features/*` with thin route files; the two lists are `ListDefinition`s rendered by `ListView`. Any new piece of UI goes to `packages/ui` first and into tech 11.
- **Messages**: new keys in `ba` and `en`; the vocabulary test in `packages/messages/src/messages.test.ts` allows "Otvoreno" for the one nav key.
- **Order of work.** Slice A: 30.4 and 30.3 (the state, the bucket, the menu group, `/waiting-statement`). Slice B: 30.5 (`/waiting-entrepreneur`, moving the forwarded lines). A is useful alone; B must not start before A's tests pass.
- **Tests.** Contract and repository: AC-30.1 to AC-30.6 and AC-30.9 with a fixed clock (the existing month-state and action-items e2e fixtures); the bucket-sum test of 28.13 extended. Web: the nav definition and the two list definitions. AC-30.7 and AC-30.8 checked in a browser.

### Found while building (2026-12-23)
- **The contributions return would have kept most entrepreneurs in "Čeka vas" during the window**: obligations are created on day 1, so "prijava 1002" was a task from day 1. Decided by the product owner 2026-12-23: it waits with the statement, R-30.17.
- **The tab "Čeka vas" of the monthly overview** filters by the state `blocked`, which this file does not change (30.8: `f_blocked` stays). An entrepreneur with the pill "Čeka izvod" is therefore still under that tab.

## 30.9 Decisions (defaults in bold)
| ID | Question | Default |
|---|---|---|
| Q-OW-01 | When does the arrival window end? | **`notify.stmt_missing_day` (5) of the next month, or `notify.due_days_before` before the legal date at risk, whichever is first** |
| Q-OW-02 | Who "expects a statement automatically"? | **Any entrepreneur with at least one earlier statement imported by email**; no per-entrepreneur switch |
| Q-OW-03 | Tone of "Čeka izvod"? | **The existing `waiting` tone; no new tone** |
| Q-OW-04 | Do forwarded lines move out of "Čeka vas" → "Stavke"? | **Yes, to "Čeka preduzetnika" → "Stavke"** |
| Q-OW-05 | Do the two new children show a number in the menu? | **Yes, muted; only "Čeka vas" is toned** |
