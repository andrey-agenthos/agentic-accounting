# 28 · Statuses, badges and action items: one language

> **Status: approved 2026-12-17 (all defaults of Q-ST-01 to Q-ST-06 accepted, see 28.10 and 90). Built on branch `claude/statuses-action-items` (2026-12-18, not merged); findings in 28.11. Section 28.13 (legal deadlines, amounts, routine in one line) proposed 2026-12-18 and approved 2026-12-20 with all defaults of Q-ST-07 to Q-ST-12; built on the same branch.** Depends on: 06 (6.2.1, 6.3, 6.7), 21.3. Build notes: tech 11.7 and 13.9.
> It replaces the state names and tones of 6.2.1, the "Hitnost" column and the group names of 6.3, and the "Otvoreno" block of 6.7.2. Where those sections and this file disagree, this file wins.

## 28.1 What is wrong today
The same entrepreneur and month is described by four vocabularies that do not agree:

| Where | What it shows | Words |
|---|---|---|
| Čeka vas, column "Hitnost" | Severity of one item, fixed per item type | Hitno · Treba uraditi · Za pregled |
| Panel and Pregled, "Stanje" | The first unfinished step of the month | Treba riješiti · Spremno za slanje · Kasni uplata · Obaviješten · Nije prijavljeno · Završeno |
| Panel, item rows | Icon colour, plus the note "blokira slanje" | (colour only) |
| Čeka vas, column "Grupa" | The source group | Slanje · Rokovi · Limit |

What the member then meets:
1. **A row and the panel it opens contradict each other.** "Treba uraditi: Porez nije prijavljen" opens a panel whose badge says "Spremno za slanje". "Hitno: 2 obaveze kasne" can open the same badge. Both are correct by today's rules: the row is one item, the badge is the first unfinished step, and a month has several things open at once. The member cannot know that.
2. **Everything is "Hitno".** Severity is fixed per type, so a missing statement is red from the first day of the month. Twenty red rows say nothing about what to do first.
3. **One word, several meanings.** "Za pregled" is a severity, a line queue and a matching resolution. "Needs action" is said six ways: Čeka vas, Otvoreno, Treba akcija, Traže pažnju, Treba riješiti, Treba uraditi. "Notified" is said three ways: Obaviješten, Čeka uplatu, Čeka se uplata.
4. **The same item is worded twice.** "Nedostaju podaci za uplatnice i obrasce (2026-11)" in the list, "Nedostaju podaci (JMBG, opština)" in the panel.
5. **One fix, two rows.** Missing data and missing contact are two red rows for one entrepreneur, fixed in the same dialog.
6. **Group names describe our code.** A missing JMBG sits in "Slanje"; the member does not send anything to fix it.
7. **Items lose their tone in the panel.** "1 obaveza dospijeva uskoro" is amber in the list and a grey arrow row in the panel.
8. **The numbers disagree.** The tab badge counts units (61), the footer counts rows (45).

## 28.2 Three things, never mixed
Everything a member sees is exactly one of these. Each has one name, one visual form and one place.

| Thing | Belongs to | Answers | Form | Bosnian name |
|---|---|---|---|---|
| **Step state** | One entrepreneur and month | Where is this month? | The four-step tracker (28.4); one pill in tables | Stanje mjeseca |
| **Task** | One thing a person must do | What do I do, and by when? | A row: deadline, sentence, one action button | Zadatak (the list is "Čeka vas") |
| **Record status** | One record (invoice, obligation, email, line) | What happened to this record? | A status pill of 21.3 | Status |

- **R-28.1** A task never carries a severity adjective. Its urgency is its **deadline** (28.5).
- **R-28.2** A step state is never shown as a single pill next to a list of tasks. Where tasks are listed for one entrepreneur (the panel), the tracker shows all four steps, so every task visibly belongs to a step.
- **R-28.3** A record status is never used to say that work is waiting. "Neplaćeno" is a status; "Unesi uplatu do 20.12." is a task.

## 28.3 The month has four steps
The member already works in this order. Every task of an entrepreneur's month belongs to exactly one step.

| Step | Key | Done when | Deadline of the step |
|---|---|---|---|
| **Priprema** | `prepare` | The statement covers the month, the member's lines are answered, the data the slips and forms need is filled in | The firm's send day (`notify.email_run_reminder_day` of the next month) |
| **Slanje** | `send` | The entrepreneur is notified of the current figures | The same send day |
| **Uplata** | `pay` | Every obligation of this and earlier months is paid or waived | The earliest unpaid `due_date` |
| **Prijava** | `file` | Each return the month owes (1007, 1002, PDV) is marked filed | The earliest unfiled return's due date |

Steps are not strictly sequential: a return can be filed before the entrepreneur pays. That is why one pill cannot describe the month, and why the panel shows all four.

Outside the month: **Limit** (over or near the limit) is a task with no step and no deadline. It is shown under the tracker as a notice.

## 28.4 Step state
Each step has one of five states. The colour says **whose move it is and whether it is late**, and means the same on every screen.

| State | Meaning | Tone | Icon |
|---|---|---|---|
| `done` | Nothing left | success (green) | check |
| `yours` | The member has to act, in time | warning (amber) | dot |
| `late` | The member has to act, and the step's deadline has passed, or an operation failed | danger (red) | alert |
| `waiting` | Someone else has to act (the entrepreneur pays or answers) | sent (violet) | clock |
| `not_yet` | Cannot start, or nothing is owed | muted (grey) | none |

- **R-28.4 Red means late or failed, nothing else.** A blocked month is amber until the send day passes. This removes the wall of red at the start of a month.
- **R-28.5 The tracker.** A new primitive `MonthSteps` in `packages/ui`: four labelled segments in the order of 28.3, each in the tone of its state, with the count of open tasks when there are any ("Priprema 2"). It replaces the single state badge in the panel header. Clicking a segment scrolls to its tasks.
- **R-28.6 The pill, where there is room for one** (the "Stanje" column of Pregled, cards on phones): the **first step that is not `done`**, worded as below and in that step's tone. It is a summary; the tracker is the truth.

| First open step | State | Pill | Replaces |
|---|---|---|---|
| Priprema | yours / late | **Nije spremno** | Treba riješiti |
| Slanje | yours / late | **Spremno za slanje** | (same) |
| Uplata | waiting | **Čeka uplatu** | Obaviješten |
| Uplata | late | **Kasni uplata** | (same) |
| Prijava | yours / late | **Čeka prijavu** | Nije prijavljeno |
| none | done | **Završeno** | (same) |

"Nije spremno" pairs with "Spremno za slanje": the member reads the first as "I have work before I can send", the second as "one click". "Treba riješiti" goes, because everything in "Čeka vas" needs resolving.

## 28.5 Tasks
### 28.5.1 Anatomy
A task is shown the same way in the "Čeka vas" list and in the panel:

| Part | Rule |
|---|---|
| **Rok** | The deadline, as the urgency. "Kasni 7 dana" (red pill) · "Za 3 dana" (amber pill, within `notify.due_days_before`) · "20.12." (plain text). A task with no deadline shows a dash and sorts last |
| **Šta** | One sentence that states the problem. **The same message key in the list and the panel.** It names what is missing ("Nedostaje JMBG i opština"), never the internal reason ("za uplatnice i obrasce") |
| **Preduzetnik** | Name (list only; the panel is already about one) |
| **Korak** | Priprema · Slanje · Uplata · Prijava · Limit. Replaces "Grupa" |
| **Radnja** | **One button, a verb, the same label in the list and the panel.** It either resolves the task in one click, or opens the dialog where it is resolved |

- **R-28.7** The column "Hitnost" and the labels Hitno / Treba uraditi / Za pregled are removed. Default sort: deadline ascending, late first, no deadline last.
- **R-28.8** The note "blokira slanje" is removed. Blocking is expressed by the step: everything under Priprema blocks sending, by definition.
- **R-28.9** One fix is one task. Missing JMBG, municipality, PDV number and contact are **one** task, "Nedostaju podaci preduzetnika", whose sentence lists what is missing and whose button opens the data dialog.
- **R-28.10** In the panel, tasks are grouped under their step, late first. There is no second, greyed list of "other" items: a task about another month is shown in its step with the month named ("Doprinosi za 10/2026 kasne").
- **R-28.11** Opening the panel from a task row opens it **on that task**: its step is scrolled into view and the row is highlighted. The member sees what they clicked before anything else.
- **R-28.12** Filing tasks appear in the panel's Prijava step like every other task. Their button is the same switch the panel has today; they are no longer a special case that is missing from the list.

### 28.5.2 The catalog
The only list of month tasks. Adding one means adding a row here.

| Task (`code`) | Sentence | Step | Deadline | Button |
|---|---|---|---|---|
| `missing_statement` (no task while the statement is expected by email, [30.4](30-open-work-and-waiting-for-statement.md)) | Nedostaje izvod za {mjesec} | Priprema | Send day | Otpremi izvod |
| `open_lines` | {N} stavki čeka vašu odluku | Priprema | Send day | Riješi stavke |
| `missing_data` | Nedostaje: {JMBG, opština, kontakt, PDV broj} | Priprema | Send day | Dopuni podatke |
| `ready_to_send` (new) | Obaveze za {mjesec} nisu poslane | Slanje | Send day | Pošalji obaveze |
| `send_failed` | Slanje za {mjesec} nije uspjelo | Slanje | Already late | Pošalji ponovo |
| `changed_after_send` | Iznosi su promijenjeni nakon slanja | Slanje | Send day | Pošalji ispravku |
| `obligations_due` | {N} obaveza za uplatu, {iznos} | Uplata | Earliest `due_date` | Označi plaćeno |
| `tax_unfiled` | Porez za {mjesec} nije prijavljen (1007) | Prijava | Return due date | Označi prijavljeno |
| `contributions_unfiled` | Doprinosi za {mjesec} nisu prijavljeni (1002) | Prijava | Return due date | Označi prijavljeno |
| `vat_unfiled` | PDV prijava za {mjesec} nije predata | Prijava | Return due date | Označi prijavljeno |
| `over_limit` | Preduzetnik je prešao limit | Limit | None | Otvori |

- `ready_to_send` is new. Today a month that is ready has a state and no task, so "Čeka vas" says nothing while the panel says "Spremno za slanje". If the member must click, it is a task.
- `obligations_due` and `obligations_late` become one task; the deadline says which it is.
- **Waiting on the entrepreneur is not a task.** Unpaid obligations before their due date, after the entrepreneur was notified, are the `waiting` state of Uplata. They become a task (`obligations_due`) within `notify.due_days_before` of the due date. Forwarded lines stay out, as today (Q-CV-01).

## 28.6 Counts
- **R-28.13 A count badge equals the number of rows the member sees when they click it.** The "Mjesec" tab badge, the menu badge, the "Čeka vas" column of Pregled and the tracker segments count tasks, not units. "3 obaveze kasne" is one task. In "Stavke" and "Dokumenti" a row is already one unit, so nothing changes there. This reverses Q-CV-04.
- A count badge takes the tone of its worst task: red when any is late, otherwise amber. Never blue, never green.

## 28.7 Vocabulary
One word per meaning. The left column is the only form allowed in the catalogs.

| Meaning | Use | Do not use |
|---|---|---|
| All open work, whoever has the move (the menu group only, R-30.6) | **Otvoreno** | as a task, tab, column or filter |
| Work waiting for the member | **Čeka vas** | Otvoreno, Treba akcija, Traže pažnju, Treba riješiti, Treba uraditi |
| Work waiting for the entrepreneur | **Čeka preduzetnika** | (as today) |
| A statement expected by email, not yet arrived ([30](30-open-work-and-waiting-for-statement.md)) | **Čeka izvod** | Na čekanju |
| Past its deadline | **Kasni** | Hitno |
| Entrepreneur notified, not paid | **Čeka uplatu** | Obaviješten, Čeka se uplata |
| A statement line needing a decision | **Za odluku** (line queue only) | Za pregled as a severity |
| Month of the task | **Novembar 2026** / **11/2026** (21.2) | 2026-11 |

Consequences on today's screens: the Pregled tab "Treba akcija" and the column "Otvoreno" become "Čeka vas"; the panel section "Otvoreno za 2026-11" becomes the tracker with its tasks; the built-in view "Traže pažnju" becomes "Čeka vas".

## 28.8 Tech notes (build rules in tech 13.9 and 11.7)
- The steps and their states are derived in the one month query (`overviewFrom`, tech 13.8), as `steps: { prepare, send, pay, file }`, next to `issues`. `state` stays as the first step not done, so filtering and sorting on "Stanje" do not change.
- `OverviewIssue` and `ActionItemRow` gain `step` and `due`; `severity` stays in the contract and is **derived from `due`** (`danger` past it, `warning` within `notify.due_days_before`, `info` otherwise), so tones need no new code path. `blocks` is dropped; `step = 'prepare'` says the same.
- One message key per task sentence and one per button, used by both the list and the panel (`task.<code>.title`, `task.<code>.action`). The `attention.item.*` and `overview_issue.*` pairs are merged.
- `ACTION_GROUPS` `send`, `deadlines`, `limit` map to steps for old links (`?tab=deadlines` still opens "Mjesec").
- The registry test gains: every month task has a `step`, a `due` rule and both keys; no message value contains a word from the right column of 28.7.

## 28.9 Acceptance
- AC-28.1 For any row of "Čeka vas" → "Mjesec", the panel it opens shows the same sentence, the same deadline tone and the same button label, highlighted and in view.
- AC-28.2 On the first day of a month, 100 entrepreneurs with no statement produce 100 tasks with a plain-text deadline and an amber count badge. None is red until the send day passes.
- AC-28.3 An entrepreneur who is ready to send and has an unfiled, overdue tax return shows: tracker Priprema done, Slanje amber, Uplata grey, Prijava red; pill "Spremno za slanje"; two tasks in the list, the filing one first.
- AC-28.4 An entrepreneur with no JMBG and no contact has one task. Filling in both in the dialog removes it.
- AC-28.5 The "Mjesec" tab badge, the footer count and the number of rows are the same number under no filter.
- AC-28.6 A notified entrepreneur whose obligations are due in 12 days has no task; the Uplata segment is violet "Čeka uplatu". Five days before the due date one task appears, amber.
- AC-28.7 No screen shows the words Hitno, Treba uraditi, Treba riješiti or Obaviješten.

## 28.10 Decisions (approved 2026-12-17)
| ID | Question | Decision |
|---|---|---|
| Q-ST-01 | Is urgency the deadline (28.5), or do we keep three severity words with better names? | The deadline. A date is the one thing an accountant already prioritises by |
| Q-ST-02 | Does the panel get the four-step tracker (a new primitive), or keep one pill? | The tracker. One pill is what produced the contradiction |
| Q-ST-03 | Do counts move from units to tasks (reverses Q-CV-04)? | Yes, so a badge always matches its list |
| Q-ST-04 | Is "ready to send" a task in "Čeka vas"? | Yes, one row per entrepreneur, with bulk "Pošalji obaveze" on selection |
| Q-ST-05 | Is the deadline of Priprema and Slanje the existing `notify.email_run_reminder_day`, or a new firm setting "Dan slanja"? | The existing key, shown in firm settings as "Dan slanja obaveza" |
| Q-ST-06 | "Nije spremno" and "Čeka prijavu" as the new pill names? | As proposed; wording is the firm owner's call |

## 28.11 Build findings (2026-12-18)

- **The settings do not exist yet.** `notify.email_run_reminder_day` (5) and `notify.due_days_before` (first value, 5) are only seeds in spec 18; the code had a hard-coded `DUE_SOON_DAYS = 5`. The build reads both from `ObligationSettings` (defaults 5 and 5) and `DEFAULT_SEND_DAY` / `DEFAULT_DUE_SOON_DAYS` in `@sp/contracts`; the settings slice only has to feed the provider.
- **One task beyond the catalog of 28.5.2: resolved (2026-12-18, product owner), removed.** The build had kept `supplier_unpaid` (unpaid purchase invoice, step Uplata) from the old "Rokovi" tab. Unpaid supplier bills are not part of the accountant's monthly cycle, and as an Uplata task they could make the step look unfinished although the tax payment was done. The task, its source and messages are gone; the bills stay visible on the supplier-invoice screens. The catalog of 28.5.2 is the whole list again.
- **Open lines were counted twice. Resolved (2026-12-18, product owner).** `open_lines` stays a Priprema task: it is in the tracker, the panel and the "Mjesec" list, and the "Mjesec" tab badge still equals its rows (AC-28.5). What changed is the sum: each group of the summary carries `also_listed` (its `open_lines` rows), and the menu badge and `total` are `count - also_listed`, so the lines are counted once, in "Stavke". The fallback (dropping the month task when "Stavke" has the lines) was not needed.
- **Ordering by deadline can put "ready to send" (due on the send day) before or after a filing task**, depending on the dates; AC-28.3's "filing one first" holds when the return is due earlier than the send day, which is how its test is set up.
- **A filed-nothing return is a task even when its charge is not yet paid or due** (existing rule of 6.2.1, kept): its step state is `not_yet` only while the month is still open.
- AC-28.2 and AC-28.3 depend on today against the send day (the 5th); the tests compute their expectations from the clock.

## 28.12 The tracker explains itself (approved and built 2026-12-18)

**Problem.** The tracker reads as four coloured tabs. Nothing says the four words are a sequence, what each covers, or what grey means ("Slanje" in grey looks disabled, not "waiting for the step before it"). Build rules: tech 11.7.

- **R-28.14 It is a numbered sequence with a heading.** Above the segments, a small heading: "Koraci za {month}" ("Koraci za novembar 2026."; `en`: "Steps for November 2026"). Each segment starts with its number: "1 Priprema", "2 Slanje", "3 Uplata", "4 Prijava". The state icon and the count of open tasks stay. No arrows, no legend, no help text under the tracker.
- **R-28.15 Every segment says its state in words.** A second, smaller line under the label, in the segment's tone. Colour is never the only carrier. The line is chosen by the step's state and deadline:

  | State | Second line |
  |---|---|
  | `done` | "Završeno" |
  | `late` | "Kasni N dana"; "Kasni" when the deadline is today or the step failed (same wording as the task's "Rok" pill, 28.5.1) |
  | `yours`, deadline known | "Rok za N dana"; "Rok danas" |
  | `yours`, no deadline | "Čeka vas" |
  | `waiting` | Priprema: "Čeka preduzetnika", or "Čeka izvod" while the statement is expected by email (30.4); Uplata: "Čeka uplatu" |
  | `not_yet` | Slanje: "Nakon pripreme"; Uplata: "Nakon slanja"; Prijava: "Nakon isteka mjeseca", or "Nakon pripreme" while the statement is expected by email (R-30.17); any step with nothing owed: "Nema obaveze" |

  The days are counted from today to the step's deadline, the same way as for a task. The second line never wraps; the label does not shrink to make room.
- **R-28.16 Every segment explains its step in one sentence**, as a tooltip on hover and keyboard focus. On phones (no hover) the sentence shows under the tracker for the segment that was tapped, and the tap still scrolls to the step's tasks.

  | Step | Sentence (`ba`) |
  |---|---|
  | Priprema | "Izvod, stavke i podaci preduzetnika: sve što treba prije slanja obaveza." |
  | Slanje | "Obaveze za mjesec šaljete preduzetniku e-poštom." |
  | Uplata | "Preduzetnik plaća porez i doprinose, vi označite plaćeno." |
  | Prijava | "Prijave 1007 i 1002 predate Poreskoj upravi." (with "i PDV prijava" when the entrepreneur is in the PDV system) |

- **R-28.17 Labels stay one word** (Priprema, Slanje, Uplata, Prijava). The longer "Slanje obaveza" and "Prijava PU" do not fit two by two at 375 px; the tooltip carries the detail.
- **R-28.18 The panel still fits.** The tracker may grow by one text line (about 16 px) plus the heading. The panel must still show the tracker and all tasks of a typical month without scrolling on a 1280 x 800 screen.

**Acceptance**

- **AC-28.8** In the panel of an entrepreneur whose preparation is late and whose obligations are not sent, the tracker shows the heading with the month, "1 Priprema" with "Kasni N dana" and "2 Slanje" with "Nakon pripreme"; no segment shows a colour without words.
- **AC-28.9** Hovering or focusing a segment shows its sentence; on a 375 px screen tapping a segment shows the sentence under the tracker and scrolls to the step's tasks.
- **AC-28.10** A screen reader reads, per segment, the number, the label, the state line and the count ("1 Priprema, kasni 13 dana, 2 zadatka").
- **AC-28.11** At 375 px the segments wrap two by two and no text is cut or overlaps.


## 28.13 "Čeka vas" shows the exceptions and what is at stake (approved 2026-12-20)

> Q-ST-07 to Q-ST-12 approved 2026-12-20 with their defaults (28.13.8 and 90). Where this section and 28.3 to 28.12 disagree, this section wins.

### 28.13.1 What is wrong with the built list
Seen on 18.12.2026, tab "Mjesec", 63 rows:

1. **Every row says "Kasni 13 dana".** Every Priprema and Slanje task has the same deadline, the firm's send day (5.12., Q-ST-05). A value that is the same on every row says nothing and cannot order the list.
2. **The deadline is internal.** Nothing happens to anyone because obligations went out on the 18th instead of the 5th. The member cannot tell what is late, or what follows from it.
3. **The deadline that matters is hidden.** November income tax and form 1007 were due on 10.12. (8 days ago, interest running); November contributions are due on 21.12. (the 20th is a Sunday, 2.5), in 3 days. "Obaveze za Novembar 2026. nisu poslane · Kasni 13 dana" really means "this entrepreneur has not been told about a tax that is already overdue, and has 3 days for contributions". The list never says so.
4. **Routine buries the exceptions.** 54 of the 63 rows are "Pošalji obaveze", the same click for everyone. We promise firms that about 95% of a small entrepreneur's month is done by the app; a list of 63 rows says the opposite, and the 9 rows that need thought are lost among them.
5. **Nothing says how much is at stake.** A missing JMBG on an entrepreneur who owes 1.800 KM and one who owes 90 KM look the same.
6. **The bulk bar offers actions that do not apply.** With one Priprema row selected, the bar offers "Porez prijavljen", "Doprinosi prijavljeni", "PDV prijava predata" and "Označi kao plaćeno".
7. **The tab does not say which month.** "Mjesec" is every month.

### 28.13.2 The principle
"Čeka vas" answers four questions, in this order, on every row: **what is at risk and by when** (a legal date), **how much**, **why the app could not finish it alone**, and **the one click that fixes it**. Routine work the app finishes with one click for many entrepreneurs is a single line, not many rows. The month's progress is on screen, so the member sees the 95% and works on the rest.

### 28.13.3 The deadline is the legal date at risk
- **R-28.19** A task's deadline ("Rok") is the **earliest legal due date that the task puts at risk**, from the rules of 2.5 (`rs.income_tax.due_day`, `rs.contributions.due_day`, VAT, shifted per `due_shift`):

  | Task | Puts at risk | Deadline |
  |---|---|---|
  | `missing_statement`, `open_lines`, `missing_data`, `ready_to_send`, `send_failed`, `changed_after_send` | The entrepreneur cannot pay what they have not been told, or what has no slip | The earliest due date among the month's **unpaid** obligations (tax, contributions, VAT) |
  | `obligations_due` | (unchanged) | Earliest unpaid `due_date` |
  | `tax_unfiled`, `contributions_unfiled`, `vat_unfiled` | (unchanged) | The return's due date |
  | `over_limit` | (unchanged) | None |

  The dates come from the rule, not from obligation rows, so they are known even when the obligations cannot yet be computed (no statement, no JMBG). When the month owes nothing unpaid, the deadline falls back to the send day.
- **R-28.20 The send day becomes a target, not a deadline.** `notify.email_run_reminder_day` still drives the automatic email run and its reminder (spec 18), and the tracker's state line may say "Cilj slanja 5.12.". It no longer makes anything red.
- **R-28.21 Tone** (replaces R-28.4 for Priprema and Slanje): plain text until whichever comes first, the send day or `notify.due_days_before` before the deadline; then amber; red only after the legal deadline has passed, or when an operation failed. AC-28.2 holds for the same reason: on the 1st nothing is red.
- **R-28.22 The "Rok" cell names what is at stake**: "{obveza} {datum} · {relativno}".

  | Case | Cell |
  |---|---|
  | Tax due 10.12., today 18.12. | **Porez 10.12. · kasni 8 dana** (red) |
  | Contributions due 21.12., today 18.12. | **Doprinosi 21.12. · za 3 dana** (amber) |
  | Return 1007 due 10.12. | **Prijava 1007 10.12. · kasni 8 dana** |
  | No legal date (fallback) | **Cilj slanja 5.12. · kasni 13 dana** (amber, never red) |
  | Limit | — |

  The short names are Porez, Doprinosi, PDV, Prijava 1007, Prijava 1002, PDV prijava. On phones the cell is the card's first line, unchanged.

### 28.13.4 How much is at stake
- **R-28.23** A column **"Iznos"** (`<Money>`, right-aligned): the sum of the unpaid obligations the task puts at risk. When the amount cannot be computed yet (no statement: income tax unknown), it shows the known part with "+" ("320,00 KM +") and a tooltip "Porez nije izračunat bez izvoda". Limit tasks show a dash.
- **R-28.24 Default sort**: deadline ascending (passed first), then amount descending, then entrepreneur name.

### 28.13.5 Routine is one line
- **R-28.25** Entrepreneurs whose **only** open task of the month is `ready_to_send` are not listed row by row. Above the table, one line in the list's notice slot: **"54 preduzetnika spremno za slanje · Porez 10.12. kasni 8 dana · [Pošalji svima] [Prikaži]"**, with the worst deadline among them. "Pošalji svima" opens the confirmation dialog of the existing bulk send, listing the 54 names. "Prikaži" applies the filter "Korak: Slanje" so the rows appear as today.
- An entrepreneur with `ready_to_send` and any other task stays a row: something about them needs thought.
- **R-28.26 Counts** (amends R-28.13): the notice line counts as one in the tab badge and the menu badge, because it is one thing to do. Under "Prikaži" the footer counts the rows shown, as today.

### 28.13.6 The month's progress and why each row is there
- **R-28.27 The tab is named by its month**: "Novembar 2026" (the latest closed month), not "Mjesec". Tasks from earlier months stay in it, with their month named (R-28.10).
- **R-28.28 One progress line** above the notice line, per active entrepreneur of the firm, exclusive buckets that add up to the total:

  **"Novembar 2026 · 120 preduzetnika · 57 završeno · 54 spremno za slanje · 0 čeka izvod · 3 čeka preduzetnika · 6 čeka vas"**

  | Bucket | An entrepreneur is in it when |
  |---|---|
  | Završeno | All four steps are `done` or `not_yet` with nothing owed |
  | Spremno za slanje | The only open task is `ready_to_send` |
  | Čeka vas | Any other task |
  | Čeka izvod ([30.4](30-open-work-and-waiting-for-statement.md)) | No task; the statement is expected by email |
  | Čeka preduzetnika | No task, no statement expected; at least one step is `waiting` |

  The buckets are exclusive and add up to the number of active entrepreneurs. Each bucket is a link that filters the list; "čeka izvod" and "čeka preduzetnika" open their pages (R-30.12). Only "Čeka vas" needs the member's thought; the others are done, one click, or someone else's move. This line is the 95% promise made visible: on a good month "Čeka vas" is a single-digit number.
- **R-28.29 The sentence says why the app stopped**, in one clause after the problem, from the catalog of 28.5.2:

  | Task | Sentence |
  |---|---|
  | `missing_statement` | "Izvod za novembar nije stigao" (+ "· očekivan do 5.12." when it was expected by email, R-30.10; "· tražen 3.12." when a request or reminder was sent) |
  | `missing_data` | "Nedostaje JMBG i opština · bez njih nema uplatnica" (JMBG, opština → uplatnice i obrasci; kontakt → slanje; PDV broj → PDV prijava) |
  | `open_lines` | "3 stavke čekaju vašu odluku · bez njih porez nije konačan" |
  | `send_failed` | "Slanje nije uspjelo · {razlog: adresa odbijena, …}" |

  Still one message key per task (R-28.5.1); the clause is an ICU select inside it.

### 28.13.7 The bulk bar fits the selection
- **R-28.30** The bulk bar shows only actions that apply to at least one selected row, each with the number of rows it will act on: "Pošalji obaveze (3)". Rows it does not apply to are left alone and the result toast says so ("3 poslano, 1 preskočeno").

### 28.13.8 Decisions (approved 2026-12-20, the defaults in bold, also in 90)
| ID | Question | Default |
|---|---|---|
| Q-ST-07 | Is a Priprema/Slanje task's deadline the legal date at risk (supersedes Q-ST-05)? | **Yes; the send day stays as a target and for the email run** |
| Q-ST-08 | When does such a task turn amber? | **From the send day or `due_days_before` before the legal date, whichever comes first** |
| Q-ST-09 | Are entrepreneurs whose only task is "ready to send" one notice line instead of rows (extends Q-ST-04)? | **Yes; the line counts as one in the badges** |
| Q-ST-10 | Does the list get an "Iznos" column? | **Yes, with "+" when tax is not yet computable** |
| Q-ST-11 | Does the tab get the month's name and the progress line? | **Yes** |
| Q-ST-12 | Does `missing_statement` get a "Podsjeti preduzetnika" action (email asking for the statement)? | **Not in this slice; the sentence only says when one was sent** |

### 28.13.9 Acceptance
- **AC-28.12** On 18.12.2026 an entrepreneur with unsent November obligations and unpaid November tax shows "Porez 10.12. · kasni 8 dana" in red and the unpaid sum in "Iznos".
- **AC-28.13** On 3.12.2026 a missing statement shows "Porez 10.12." as plain text; on 6.12.2026 (after the send day) it is amber, "Porez 10.12. · za 4 dana"; on 11.12.2026 it is red.
- **AC-28.14** With 54 entrepreneurs whose only task is `ready_to_send`, the list shows one notice line and no rows for them; the tab badge counts it as one; "Pošalji svima" sends 54 after confirmation; "Prikaži" shows the 54 rows.
- **AC-28.15** The buckets of the progress line add up to the number of active entrepreneurs, and each link shows exactly the entrepreneurs it counts.
- **AC-28.16** With one Priprema row selected, the bulk bar shows no filing, payment or send action.
- **AC-28.17** Two late rows of different entrepreneurs with different legal dates or amounts are distinguishable by their "Rok" and "Iznos" cells alone.

### 28.13.10 Build notes
- `due` of R-28.19 is derived in `overviewFrom` (tech 13.8) from `due(period, kind)` of 2.5 for each unpaid kind of the month, not from obligation rows; `OverviewIssue` and `ActionItemRow` gain `at_risk: { kind, due }` and `amount` (decimal string, nullable) with `amount_partial`.
- The notice line and the progress line need a notice slot in `ListView` (`packages/ui`); add it there and describe it in tech 11 before use, per the UI contract.
- Bulk actions declare which task codes they apply to in the registry, so R-28.30's filtering is data, not screen code.
- Built 2026-12-20 (tech 13.9.1). Two choices made while building: a filing task's "Iznos" is the amount the return declares (a late return does not put a payment at risk, but the figure tells the member what is at stake); the "· tražen 3.12." clause of R-28.29 and the failure reason of `send_failed` are not shown yet, because neither is recorded in a form the sentence can use.
