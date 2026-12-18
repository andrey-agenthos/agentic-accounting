# 29 · Fee collection ("Naplata"): who paid the firm, who owes, what comes in this month

> **Status: built 2026-12-18 on `claude/fee-collection` (defaults of Q-FC-01 to Q-FC-06 accepted), except the two lines of 29.9 marked "not built". See 29.14 for what the data depends on.** Depends on: 08.1 (fee schedule and charges), 12.3.5 (fee detection from the SP's statement), 06 (firm menu, Pregled), 11 (statement coverage), 21 and 28 (status words and tones). Build notes: tech 16.
> It adds one firm-level screen and one entrepreneur sheet. It changes no rule of 08.1: the charge, its due date, payment detection and waiving stay as they are. Everything here is a **read model over the existing `SERVICE_FEE` obligations and their payments**, plus one new action (a payment split across several charges).

## 29.1 Why
The firm charges every entrepreneur a monthly fee (8.1), and the entrepreneur books it as an expense ("Knjigovodstvene usluge", 12.3.5). So the firm already has, per entrepreneur and month, the charge, the due date and the payments. What the firm cannot see today is **its own side**: there is no place that answers, for the whole firm:

1. Who paid and who did not, this month?
2. Who owes, how much, and since when?
3. How much should come in this month, and how much has?
4. Is a missing payment really missing, or is the entrepreneur's statement simply not in yet?

The data exists (`fees.report` returns one month per SP, with no screen). Pregled shows the fee of one month per row, mixed with taxes. This slice gives the owner one screen for the firm's own income.

## 29.2 Words (fixed; message keys in both catalogs)
| Word | Meaning |
|---|---|
| **Zaduženje** (charge) | The `SERVICE_FEE` obligation of service month M (8.1). Created on the 1st of M+1, due on `fee.due_day` of M+1. |
| **Mjesec usluge** (service month) | M, the month the work was done for. What Pregled and the email call the fee's month. |
| **Mjesec naplate** (collection month) | The month in which a charge is due: M+1. **This screen is organised by collection month**, because that is when money is expected. The November charge is "December's collection". |
| **Očekivano** (expected) | Sum of the charges due in the collection month, waived ones left out. |
| **Naplaćeno** (collected) | What has been paid on those charges, whenever it was paid. |
| **Preostalo** (remaining) | Očekivano − Naplaćeno. |
| **Ranije neplaćeno** (arrears) | What is still open on charges due **before** the collection month. |
| **Ukupan dug** (total owed) | Preostalo + Ranije neplaćeno, for one entrepreneur or the firm. |
| **Priliv u mjesecu** (cash in) | Every fee payment dated inside the collection month, on any charge (this month's, arrears, or paid ahead). This is the cash view; Naplaćeno is the "did they pay this charge" view. |

## 29.3 Who sees it
- **OWNER**: the whole firm. The screen is in the firm menu as **Naplata**, directly under **Preduzetnici** (6.1).
- **ACCOUNTANT**: not shown by default. The fee is the firm's commercial matter, and an accountant already sees a single month's fee per assigned entrepreneur in Pregled. Firm setting `fees.accountants_see_collection` (default **false**, Q-FC-01): when true, an accountant sees Naplata limited to assigned entrepreneurs, read-only except "Označi kao plaćeno" (which the accountant can already do in Pregled).
- **SP user**: never. The entrepreneur keeps seeing their own fee among their obligations (07), as today.

## 29.4 The screen ("Naplata", list page, 11.3)
Header: title, **month select of the collection month** (default: the current calendar month), and the secondary button "Izvoz" (CSV/XLSX of the table, as the visible columns and filters stand).

### 29.4.1 Figures strip (StatStrip, 11.3)
| Tile | Figure | Hint line | Click |
|---|---|---|---|
| Očekivano u {mjesec} | Sum of charges due in the month | "{n} preduzetnika · naknade za {mjesec usluge}" | clears filters |
| Naplaćeno | Paid on those charges | "{p} % očekivanog" | filters to Plaćeno |
| Preostalo | Očekivano − Naplaćeno | "rok {due date}"; after the due date tone warning | filters to Duguju (this month) |
| Ranije neplaćeno | Arrears of the firm | "{n} preduzetnika"; tone danger when > 0 | filters to Ranije neplaćeno |

- **StatBreakdown "Starost duga"** (age of what is owed, the whole firm, as of today): Nije dospjelo · 1–30 dana · 31–60 · 61–90 · preko 90. Tones success / warning / warning / danger / danger. Each entry filters the table to entrepreneurs with debt in that bucket.
- **StatNote**: "Priliv u {mjesec}: {iznos} KM ({n} uplata)". When some entrepreneurs' statements do not cover the due date (29.6), a warning note instead adds: "Za {n} preduzetnika izvodi ne pokrivaju rok; njihove uplate možda još nisu vidljive."
- **StatBand "Zadnjih 12 mjeseci"**: per collection month, Očekivano and Naplaćeno as paired bars (Naplaćeno in the money-in colour), the selected month highlighted; a click selects that month. Same primitive as the income book's 12 months.
- **Projection.** For a collection month whose charges do not exist yet (a future month, or the current month before the job on the 1st has run), Očekivano is **projected** from the fee schedules of today's ACTIVE and PAUSED entrepreneurs for the service month (8.1), shown with the label "Procjena" and no Naplaćeno/Preostalo tiles. Months more than 3 ahead are not offered in the month select.

### 29.4.2 Table (one row per entrepreneur)
Rows: every entrepreneur that has a charge due in the month, plus every entrepreneur with arrears (including CLOSED ones whose debt is still open), plus ACTIVE/PAUSED entrepreneurs with **no fee** for the service month (so a missing schedule is visible, 29.7).

| Column | Definition | Default |
|---|---|---|
| Preduzetnik | Name, JIB muted, SP status flag (paused, closed) | shown, pinned |
| Naknada | The schedule amount for the service month (8.1); "—" when none | shown |
| Zaduženo | This collection month's charge | shown |
| Plaćeno | Paid on it | shown |
| Stanje | Status of this month's charge (29.5) | shown |
| Ranije neplaćeno | Open on earlier charges, with "{n} mj." | shown |
| Ukupan dug | Preostalo + Ranije neplaćeno | shown |
| Najstariji dug | Service month of the oldest open charge and days past its due date ("Septembar · 59 dana") | shown |
| Zadnja uplata | Date and amount of the latest fee payment; source icon (izvod / ručno) | shown |
| Izvodi do | Statement coverage of the entrepreneur (11), as in Pregled | shown |
| Zaduženi računovođa | Assignee | hidden |
| Rok | Due date of this month's charge | hidden |

- Sort on every column. Default sort: Ukupan dug, descending.
- **Status tabs** (statusTabs on Stanje): Svi · Duguju (Ukupan dug > 0) · Plaćeno · Bez naknade.
- **Built-in views**: "Kasne više od 30 dana", "Ranije neplaćeno", "Nije potvrđeno (nema izvoda)".
- **Filters**: entrepreneur, assignee, SP status, Stanje, amount ranges on Ukupan dug and Naknada, Najstariji dug (age bucket).
- **Bulk** (selection bar): "Označi kao plaćeno" (each selected entrepreneur's charge of this month, whole remaining amount, one date for all; confirmation with count and total), "Izvoz odabranih".
- **Phone** (11.11): card title = entrepreneur, amount = Ukupan dug, subtitle = Stanje badge, meta = Zaduženo · Najstariji dug.

## 29.5 Status of a charge (Stanje)
Words and tones follow 28. One status per charge, first that applies:

| Stanje | When | Tone |
|---|---|---|
| Otpisano | WAIVED (8.1) | muted |
| Plaćeno | PAID | success |
| Djelimično plaćeno | PAID_PARTLY, before or after due | warning |
| Nije dospjelo | Open, today before the due date | neutral |
| **Nije potvrđeno** | Open, due date passed, but the entrepreneur's statements do not reach the due date (29.6) | info |
| Kasni {n} dana | Open, due date passed and statements cover it | danger |
| Bez naknade | No fee schedule for the service month | muted |

## 29.6 "Not confirmed" instead of "late"
Fee payments are found in the **entrepreneur's** statement (12.3.5): money leaves the SP's account towards the firm. Until that statement is uploaded, a paid fee looks unpaid. Calling it "Kasni" would make the owner chase someone who paid.
- A charge is **Kasni** only when the entrepreneur's statement coverage (11) reaches at least the due date (or a later statement date exists for every account of the SP).
- Otherwise it is **Nije potvrđeno**, counted in Preostalo and in the age buckets (debt is debt), but never coloured danger and listed in the "Nije potvrđeno" view.
- A manual payment (29.8) always settles the charge, whatever the coverage.
- When the firm later imports its **own** bank statement (29.11, Q-FC-03), the same rule extends to "the firm's statement covers the due date".

## 29.7 Entrepreneurs without a fee
An ACTIVE or PAUSED entrepreneur with no schedule row for the service month gets no charge (8.1) and is easy to forget. They appear in the tab **Bez naknade** with the action "Postavi naknadu", which opens the existing fee dialog of the SP settings (8.1) in place. The tab badge shows their count.

## 29.8 Entrepreneur sheet: "Kartica naknade" (row click, `?item=<spId>`)
A detail sheet (11.8) that is the entrepreneur's fee ledger.

- **Header**: name, current monthly fee ("{iznos} KM od {mjesec}"), Ukupan dug, the pencil "Izmijeni naknadu" (the 8.1 dialog).
- **Summary**: Ukupno zaduženo · Ukupno plaćeno · Otpisano · Ukupan dug, for the last 12 service months.
- **Ledger** (newest first, the last 24 service months, "Prikaži sve" for older): one line per charge with Mjesec usluge · Rok · Zaduženo · Plaćeno · Stanje, and under it its payments (date, amount, source "Izvod {datum}" linking to the statement line in place, or "Ručno", with the note) or its waiver (reason, who, when). A running **saldo** column ends each line.
- **Actions**:
  - **"Evidentiraj uplatu"** (new): amount, date, optional note ("gotovina", "privatni račun"). The amount is **allocated oldest open charge first** (the same order as OUT-C8, 12.3.5); the dialog shows the allocation before saving ("Septembar 50,00 · Oktobar 50,00 · Novembar 20,00 djelimično"). An amount larger than everything open is refused ("Iznos je veći od ukupnog duga {iznos}"); paying ahead is not supported (Q-FC-04). Each allocated part becomes a manual payment on that charge, exactly as "Označi kao plaćeno" makes today, so Pregled, the email's "Ranije neplaćeno" and the SP's books stay one source.
  - "Poništi uplatu" on a manual payment line (the existing unmark, 8.1). A statement payment is undone on the statement line, as today.
  - "Otpiši" on an open charge (OWNER, reason; existing waive).
  - "Otvori preduzetnika".
- A manual payment here behaves exactly like today's manual "Označi kao plaćeno": it settles the charge and creates **no** expense in the entrepreneur's books (only a matched statement line does, 12.3.5). Whether a cash fee payment should also create an expense is Q-FC-06.

## 29.9 Where else it shows
- **Pregled (6.2)**: unchanged. Its "Naknada" column stays the fee of the service month; its ⋯ "Mark fee paid" stays.
- **Preduzetnici (6.4)** *(not built in this slice)*: the "monthly fee" column stays; a new hidden-by-default column "Dug za naknadu" (Ukupan dug) links to the Kartica.
- **Entrepreneur panel (6.7.2)** *(not built in this slice)*: for OWNER only (or accountants when Q-FC-01 is on), one line in the obligations block when arrears exist: "Ranije neplaćena naknada: {iznos} ({n} mj.)", opening the Kartica.
- **Monthly email (8.3)**: unchanged; arrears of the fee are already itemized under "Ranije neplaćeno".
- **Čeka vas (6.3)**: no new source. A debt is followed up in Naplata, not resolved as a work item (28 inclusion rule). (Q-FC-02 if the owner wants a "Naknada kasni više od 60 dana" item.)
- **MCP (read-only)**: the summary and the list are exposed, so an assistant can answer "ko mi duguje?".

## 29.10 Rules
- R-29.1 Every figure on the screen is computed from the `SERVICE_FEE` obligations and their payments; nothing is stored for this screen. Pregled, the Kartica, Naplata and the email therefore never disagree (as AC-8.3).
- R-29.2 Collection month of a charge = month of its due date. A charge whose due date was changed lands in the month of its new due date.
- R-29.3 Waived charges are left out of Očekivano, Preostalo, the debt and the age buckets; they are listed in the Kartica and counted in its "Otpisano".
- R-29.4 CLOSED entrepreneurs with open charges stay in the list until their debt is paid or waived.
- R-29.5 Money is BAM, decimal strings; percentages rounded to whole percent for display only.
- R-29.6 Age of a debt = today − due date of the charge, in days; buckets as in 29.4.1.
- R-29.7 The projection (29.4.1) never creates charges and is never shown as Naplaćeno.

## 29.11 Not in this slice (follow-ups)
1. **The firm's own bank statement** (Q-FC-03): uploading the firm's statement and matching incoming fee payments by the payer's account (the SP's or the owner's private account) and the reference. It would catch payments from private accounts and confirm payments before the SP's statement arrives. Needs a firm-level statement owner, which today's model (statements belong to an SP) does not have.
2. **Debt reminder emails** to an entrepreneur ("Podsjetnik: neplaćena naknada"), by hand from the Kartica or automatically N days after the due date. The general reminder of 8.4 (`notify.sp_reminder_days_before`) stays off by default and covers all obligations before the due date.
3. **The firm's invoice to the entrepreneur** for the fee (a biro invoice the SP can file). Not built; the slip and the email are the request for payment today.
4. **Paying ahead** (a prepaid balance applied to future charges, Q-FC-04).
5. **Fee payments recognised from the entrepreneur's statement** (planned next, decided 2026-12-18; not to be built before the user asks). Today a fee counts as paid only when someone in the firm records it by hand. The rule already exists (12.3.5, OUT-C8, AC-8.5) but was never connected: when an entrepreneur's statement is imported and a line pays the firm's account with the fee purpose ("knjigovodstvene usluge") or the fee reference, the app should:
   - spread the amount over the oldest unpaid fee charges, exactly like "Evidentiraj uplatu" (29.8.1), shown in the Kartica with source "Izvod";
   - book the same line in the entrepreneur's books as the expense "Knjigovodstvene usluge" (12.3.5);
   - undo both when the line is unmatched, matched to something else or deleted;
   - never record one line twice (a statement line pays a charge at most once).
   Build notes: tech 16.10. Until it exists, Naplata shows "Nije potvrđeno" for most open charges past their due date (29.6, 29.14).

## 29.12 Acceptance
- AC-29.1 Three entrepreneurs with November fees of 50, 80 and 100 KM due 20 December: Naplata for December shows Očekivano 230,00. After a statement with the 80 KM payment is processed, Naplaćeno 80,00 (35 %) and Preostalo 150,00, with no click.
- AC-29.2 An entrepreneur unpaid for September and October (50 KM each) and paid for November: Ranije neplaćeno 100,00 "2 mj.", Najstariji dug "Septembar · {n} dana", Stanje "Plaćeno".
- AC-29.3 On 22 December an entrepreneur's statements reach only 30 November: the November charge shows "Nije potvrđeno", not "Kasni"; after a statement up to 21 December without the payment is uploaded it shows "Kasni 2 dana".
- AC-29.4 "Evidentiraj uplatu" of 120,00 on September 50 · October 50 · November 50 shows the allocation September and October paid, November 20,00 partly, and after saving Pregled for November shows the fee "Djelimično plaćeno" with 20,00 paid, and the Kartica lists three manual payments of 50, 50 and 20 dated as entered.
- AC-29.5 "Evidentiraj uplatu" of 200,00 when 150,00 is owed is refused with the total in the message.
- AC-29.6 A waived October charge is not in Očekivano for November, not in Ukupan dug, and appears in the Kartica as "Otpisano" with the reason.
- AC-29.7 An ACTIVE entrepreneur without a fee schedule appears under "Bez naknade"; after "Postavi naknadu" from the November service month and "Preračunaj obaveze" (8.6) the entrepreneur moves to Duguju.
- AC-29.8 January, viewed in December, shows "Procjena" = the sum of the December schedule amounts of ACTIVE and PAUSED entrepreneurs, and no Naplaćeno tile.
- AC-29.9 An ACCOUNTANT does not see Naplata in the menu, and the operations answer FORBIDDEN, while `fees.accountants_see_collection` is false; with it true, only assigned entrepreneurs are listed.
- AC-29.10 The sum of Ukupan dug over the table equals the sum of the age buckets, and Naplata's figures for an entrepreneur equal the open fee amounts in Pregled and in the obligations email (one source).

## 29.13 Questions (defaults used until answered)
| Id | Question | Default |
|---|---|---|
| Q-FC-01 | Do accountants see Naplata? | No; firm setting to allow it, limited to assigned entrepreneurs |
| Q-FC-02 | Should a long-unpaid fee (e.g. > 60 days) be an item in Čeka vas for the owner? | No |
| Q-FC-03 | Import of the firm's own bank statement to detect fee payments | Follow-up, not in this slice |
| Q-FC-04 | Payments larger than the debt (paying ahead) | Refused |
| Q-FC-05 | Is the screen organised by collection month (when money is due) or by service month (what the fee is for)? | Collection month; the service month is named on every figure |
| Q-FC-06 | Should a manual (cash) fee payment also create the "Knjigovodstvene usluge" expense in the entrepreneur's books? | No, as today |

## 29.14 Built 2026-12-18: what the figures depend on
- **Fee detection from the SP's statement (12.3.5, OUT-C8, AC-8.5) is not built.** `ObligationsService.recordStatementPayment` exists and keeps the payment history, but no statement import calls it. Until it does, a fee is marked paid only by hand (Kartica, Pregled, the bulk action), so "Naplaćeno" counts manual payments only and most open charges show "Nije potvrđeno" or "Kasni". Building it is follow-up 5 of 29.11 (planned, not started).
- Two fee tables exist: charges are generated from `fee_schedule` (falling back to `sp.monthly_fee`), while the SP settings screen writes `sp_fee_schedule`. Naplata reads the same way the generator does, so its "Naknada" and the projection match the charges; the two tables still need to become one.

