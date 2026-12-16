# 26 · Bigger SPs: categories, business books, PDV, and income book V2

> Depends on: 02, 05, 13, 14, 15, 17, 08, 06. Replaces the "Books" and "PDV" rows of the placeholder in 22 (the over-limit detection in 22.2 stays).
> **Status: proposal (2026-12-11), waiting for the product owner's go-ahead.** Items marked **[A]** need the accountant's sign-off (listed in 26.10 and in 90 as Q-BK-*). Until then the app ships the defaults written here, all of them config or firm settings, never code.
> Official forms: `spec/resources/Prilog-Knjiga-{prihoda,rashoda,potrazivanja-i-obaveza,osnovnih-sredstava}-za-preduzetnika.docx`. The four are blank forms (Cyrillic) with a taxpayer header and one table each; they carry no filling-in notes, so the rules below come from the column headers and are confirmed by the accountant **[A]**.

## 26.1 SP categories
An SP has two independent, dated attributes. Together they decide the books, the taxes and the obligations.

| Attribute | Values | Where |
|---|---|---|
| **Kategorija** (`sp.tax_regime`, already in the schema as reserved) | `SMALL_LUMP_SUM` "Mali preduzetnik (paušalni porez)" · `STANDARD` "Veći preduzetnik" (vodi poslovne knjige) | Onboarding step 1, SP settings (dated change). |
| **PDV status** (`sp.pdv_status`, new) | `NOT_IN_PDV` "Nije u PDV sistemu" · `IN_PDV` "U PDV sistemu" (+ PDV number, 12 digits, and the registration date) | Same. |

- R-26.1.0 **Two explicit flags, never inferred (decided by the product owner, 2026-12-11).** Every SP has both values stored on `sp` and returned on every SP read: `tax_regime` (shown as **"Mali preduzetnik"** or **"Veći preduzetnik"**, the latter with the hint "vodi poslovne knjige") and `pdv_status` (**"U PDV-u"** or nothing). Code branches only through the two helpers `isSmallSp(sp)` and `isInPdv(sp)` (and `booksFor`) in `packages/contracts`; no screen or service guesses the category from income, the limit, invoices or books. Both flags are visible: as chips under the SP name in the SP header, as columns with filters on the Preduzetnici list and the monthly overview, in the SP settings, and on the SP dashboard.
- R-26.1.1 `IN_PDV` requires `STANDARD`: a small entrepreneur is never in PDV. The pair (`SMALL_LUMP_SUM`, `IN_PDV`) is refused with `sp_form.err_pdv_small` ("Mali preduzetnik ne može biti u PDV sistemu"). This replaces `sp_form.err_pdv_unsupported` (AC-5.4 changes, 26.9).
- R-26.1.2 Both attributes are dated: `sp_regime_period(tax_regime, pdv_status, valid_from, valid_to)` (the table already exists for the regime; it gains `pdv_status`). The open row is the current state; `sp.tax_regime` and `sp.pdv_status` mirror it. A change asks "Od kog datuma?" like the activity type (2.3a) and never rewrites the past.
- R-26.1.3 Every calculation and book reads the period valid for the month (the day for PDV registration). A month that spans a change uses the later state for the whole month **[A: Q-BK-01]**.
- R-26.1.4 The checkbox "Preduzetnik je u statusu malog preduzetnika" (`sp.small_entrepreneur`) is replaced by the category choice. The column stays, derived (`= tax_regime = SMALL_LUMP_SUM`), so older reads keep working; it is no longer a required onboarding field.
- R-26.1.5 The 100,000 KM limit (02.2) and the over-limit flow (22.2) apply to `SMALL_LUMP_SUM` only. A small SP over the limit stays in the placeholder flow until the accountant changes its category to `STANDARD` from a date ("Prebaci u kategoriju 'vodi poslovne knjige'" on the over-limit banner opens that dated change) **[A: Q-BK-01 which date]**.
- R-26.1.6 A `STANDARD` SP that is `NOT_IN_PDV` gets the PDV threshold warning instead: collected income this year against `bih.pdv.threshold` (02), with the same 80/90/100 % notifications as the limit (18). Nothing is blocked.

## 26.2 Books per category
| Book (key) | Official form | `SMALL_LUMP_SUM` | `STANDARD`, not in PDV | `STANDARD`, in PDV |
|---|---|---|---|---|
| Knjiga prihoda (`KPR`) | Prilog Knjiga prihoda | ✓ (V1 or V2, 26.3) | ✓ | ✓ with the PDV column filled |
| Knjiga rashoda (`KR`) | Prilog Knjiga rashoda | – | ✓ | ✓ with "Ulazni PDV" filled |
| Knjiga potraživanja i obaveza (`KPO`) | Prilog Knjiga potraživanja i obaveza | – | ✓ (PDV columns 0) | ✓ |
| Knjiga stalnih sredstava (`KSS`) | Prilog Knjiga osnovnih/stalnih sredstava | – | ✓ | ✓ |

- `booksFor(regime, pdvStatus)` is one function in `packages/contracts`; the SP menu (group "Knjige"), the SP dashboard and the export use it. A book the SP does not keep is not in the menu and its URL shows "Ovaj preduzetnik ne vodi ovu knjigu" with a link to the category setting.
- The **Troškovi** screen (14) stays the working list for expenses for every SP. The Knjiga rashoda is the legal view of the same rows.
- PDV books of the UIO (KIF/KUF, e-filed to the Indirect Taxation Authority) are **not** in this slice. The data needed for them (invoice VAT, supplier invoices) is stored so they can be added later (decided Q-BK-11, 2026-12-15).
- Every book has a year selector, a screen (a `ListView`, tech 14) and a **PDF in the official layout** (taxpayer header: owner name, JMBG (masked on screen, whole in the PDF), home address; shop: name, address, activity, activity code, JIB; then the table with the form's column numbers, "Doneseno stanje" at the top of each page and "Ukupno za prenos" at the bottom). PDF script: Latin by default, Cyrillic as an option (chosen per download) **[A: Q-BK-10]**.

### Where each book's data comes from
| Book | Columns of the form | Source | New |
|---|---|---|---|
| KPR | 1 Rb · 3 Datum knjiženja · 4 Opis (naziv, broj i datum dokumenta) · 5-7 Naplaćeni prihodi od prodaje: proizvoda, robe, usluga · 8 Naplaćeni ostali prihodi · 9 Naplaćeni finansijski prihodi · 10 Ukupno naplaćeni prihodi · 11 Obračunati PDV | `income_entry` (13): `entry_number`, `posted_at`, `description`, `products`, `goods`, `services`, `other`, `financial`, `pdv` | Only the PDV split for PDV payers (26.5.4). |
| KR | 1 Rb · 3 Datum knjiženja · 4 Opis · Plaćeni rashodi: 5 Nabavna vrijednost proizvoda, robe i učinaka · 6 Materijal, gorivo i energija · 7 Bruto zarade, naknade i ostali lični rashodi · 8 Proizvodne usluge · 9 Ostali rashodi (osim manjkova) · 10 Finansijski rashodi · 11 Amortizacija · 12 Manjak zaliha · 13 Ulazni PDV · 14 UKUPNO rashodi koji se priznaju · 15 Rashodi koji se ne priznaju | `expense` (14) | Book column, input VAT, book number, deductible share defaults per category (26.6). |
| KPO, part 1 Potraživanja | 1 Rb · 2 Naziv kupca · 3 Br. računa · 4 Datum izdavanja · Fakturisani iznos: 5 Bez PDV · 6 PDV · 7 Ukupno · Naplaćeno: 8 Broj izvoda · 9 Datum · 10 Iznos · 11 Saldo · 12 Kumulativni saldo · 13 Rb. knjige prihoda | `invoice`, `invoice_payment`, `statement`, `income_entry` | Invoice net/VAT totals (26.5.2). |
| KPO, part 2 Obaveze | Same columns for the supplier: Naziv dobavljača, Iznos po fakturi dobavljača, Plaćeno, 13 Rb. knjige rashoda | — | **`supplier_invoice`** (26.7) and its payments (expenses). |
| KSS | 1 Rb · 3 Datum knjiženja · 4 Opis promjene (naziv, inventurni broj, datum i broj dokumenta) · Početno stanje: 5 Nabavna vrijednost · 6 Ispravka vrijednosti · 7 Sadašnja vrijednost · 8 Vijek upotrebe · 9 Stopa amortizacije · 10 Iznos amortizacije · 11 Neotpisana vrijednost · 12 Prodajna vrijednost · 13 Kapitalni dobitak/gubitak · 14 Rb. Prilog 2 | — | **`fixed_asset`, `fixed_asset_entry`** (26.8). |

Column 2 is missing from the KPR, KR and KSS forms (the numbering jumps from 1 to 3); the app prints the numbers exactly as the form does.

## 26.3 Knjiga prihoda V1 and V2 (same data, two layouts)
- **V1** is today's screen (13.5): Rb., Datum, Opis, only the non-zero amount columns, Ukupno, Izvor, Status, the figures strip with 12 months. Its PDF is the official form of V2 (26.2), from the same "PDF knjige" menu: a V1 own-layout export (13.5) is not built.
- **V2** follows the official form:
  - Columns in the form's order and with the form's numbers in the header ("5 · Proizvoda"), grouped under "Naplaćeni prihodi od prodaje" (5-7). **All** amount columns are shown, PDV included (0,00 for a small SP).
  - Column 10 "Ukupno naplaćeni prihodi" = 5+6+7+8+9 (without PDV); column 11 "Obračunati PDV" = `pdv`. For an SP not in PDV, V1 "Ukupno" and V2 column 10 are the same number **[A: Q-BK-04]**.
  - Column 4 "Opis" = the document: "{naziv} · {broj} · {datum dokumenta}" (invoice number and date, or the statement number and date, or the cash report number), which is the same description the entry already has, with the document date added.
  - The figures strip shows, for the selected month (all year when no month is chosen), **Doneseno stanje** (total before the month) and **Ukupno za prenos** (total through the month), per column 5-11, instead of the 12-month band.
  - Its PDF is the official form (26.2), page by page with carry rows; storno rows are printed struck through with their number (AC-13.3).
- Both read `income_book.list` / `income_book.summary` and the same entries; nothing is stored twice and every action (new entry, edit, storno, drawer) is the same.
- **Switch: one firm setting** `income_book_version` (`V1` | `V2`) in Postavke biroa → Biro, card "Knjige", shown as two `RadioCard`s with a thumbnail. Default `V1` for existing firms, `V2` for firms created after the release **[product: Q-BK-13]**. The screen, the PDF and the export all follow it; changing it changes nothing in the data and can be done back and forth at any time.
- A `STANDARD` SP uses the same setting (both layouts show the PDV column when it is non-zero in V1).

## 26.4 Obligations of a bigger SP
| Obligation | `SMALL_LUMP_SUM` | `STANDARD` |
|---|---|---|
| Doprinosi | 02.3 (unchanged) | 02.3 formula unchanged until the accountant says otherwise **[A: Q-BK-03]** |
| Porez na dohodak | 02.4 brackets on collected income | **Akontacija** (monthly advance): a dated amount per SP typed by the accountant (e.g. the previous year's annual tax / 12), due on `rs.income_tax.due_day`. The taxes screen also shows an estimate: `rs.income_tax.standard_rate` (10 %) × (KPR col. 10 − KR col. 14) year to date, labelled "procjena". No bracket calculation runs for a `STANDARD` SP **[A: Q-BK-02]**. The schedule is a list of amounts each valid from a month (Porez na dohodak → "Akontacija"); a month with no amount in force has an advance of 0. The advance has a payment slip but no 1007. |
| PDV | – | `IN_PDV` only, 26.5 |
| Naknada biroa | 08.1 | 08.1 |

## 26.5 PDV (VAT) for SPs in the PDV system
### 26.5.1 Keys (config, 02; seeds signed off by the accountant **[A: Q-BK-09]**)
| Key | Seed | Meaning |
|---|---|---|
| `bih.pdv.rate` | `0.17` | The single BiH rate. |
| `bih.pdv.threshold` | `100000.00` | Already in 22 (Q-LE-02); used only for the warning of R-26.1.6. |
| `bih.pdv.due_day` | `10` | Return and payment by day 10 of the month after the period. |
| `bih.pdv.due_shift` | `next_business_day` | Same rule as 02.5. |
| `bih.pdv.slip.recipient_name` | `Uprava za indirektno oporezivanje` | Payment slip. |
| `bih.pdv.slip.account` | *(to be filled)* | The UIO single account. Without it the PDV slip shows the blocking "missing account" state (02.6.1 rule). |
| `bih.pdv.slip.revenue_code` | *(to be filled)* | Vrsta prihoda for PDV. |
| `bih.pdv.slip.reference` | `{pdv_number}` template | Poziv na broj. |
| `bih.pdv.slip.purpose` | `PDV za {month} {year}` | Template. |
| `bih.pdv.exempt_reasons` | list | Reasons offered for a 0 % line (export, exempt supply). |

### 26.5.2 Output PDV (izlazni PDV): invoices
- For an SP `IN_PDV` on the issue date, every invoice line has `vat_rate` (the column exists): default `bih.pdv.rate` × 100, or 0 with an exemption reason. A line amount is the **net** amount. The exemption reasons come from `bih.pdv.exempt_reasons` (code + printed label; wording to confirm **[A: Q-BK-09]**); a 0 % line prints "Oslobođeno PDV-a: {reason}" under the totals, and mixed rates print one base line per rate.
- New invoice totals: `total_net`, `total_vat`, `total` (= gross); `total_bam` stays the gross in BAM, plus `total_vat_bam`. For an SP not in PDV, `total_net = total` and `total_vat = 0` (no change in behaviour).
- The PDF of an `IN_PDV` invoice prints the issuer's PDV number, a PDV column per line, a totals block "Osnovica · PDV 17 % · Ukupno za naplatu", and **no** non-VAT note.
- Credit notes reverse their invoice's PDV.

### 26.5.3 Input PDV (ulazni PDV): supplier invoices
- Input PDV comes from **supplier invoices** (26.7): `vat_amount` and `vat_deductible` (true unless the accountant unticks it, e.g. a passenger car **[A]**).

### 26.5.4 PDV in the income book
- A collected payment of an invoice is split in proportion to the invoice: `pdv = round2(paid × total_vat / total)`, and the rest goes to the invoice's income column. The last payment takes the rounding difference so the invoice's entries add up to its PDV exactly.

### 26.5.5 Monthly calculation
For month M of an SP that is `IN_PDV` in M:
1. `output = Σ total_vat_bam` of invoices (and credit notes, negative) **issued** in M. PDV follows the invoice date, not the payment (accrual) **[A]**.
2. `input = Σ vat_amount_bam` of deductible supplier invoices with the **received date** in M.
3. `adjustment` = an optional signed amount the accountant enters for M with a reason ("Ispravka", e.g. imports, cash sales outside invoices) **[A]**.
4. `credit_in` = the credit carried from M−1 (0 for the first month).
5. `net = round2(output − input + adjustment − credit_in)`.
6. `net > 0` → obligation `VAT` of `net`, due `bih.pdv.due_day` of M+1 (shifted). `net ≤ 0` → no obligation and `credit_out = −net` carries to M+1 ("Prenos u sljedeći period"). A refund request is not supported **[A]**.
- The breakdown stored with the obligation: output, input, adjustment with reason, credit in, credit out, and the invoice and supplier-invoice counts.
- Recalculated like income tax (R-2.4.1): any invoice, supplier invoice or adjustment change in M recalculates M through December; paid months keep `paid_amount` and show the difference.
- Worked example (unit test): October output 1,700.00, input 340.00 → 1,360.00 due 10.11.2026. November output 170.00, input 510.00 → no obligation, credit 340.00. December output 1,020.00, input 0 → 1,020.00 − 340.00 = 680.00.

### 26.5.6 Obligation kind, filing, payment
- `obligation.kind` and `tax_obligation.kind` gain `VAT` (label "PDV"). Order everywhere: Porez na dohodak · Doprinosi · PDV · Naknada biroa.
- The PDV return (PDV prijava) is e-filed by the firm on the UIO portal. The month gets a third filing mark `VAT` ("PDV prijava predata") next to 1007 and 1002 (06.2.1), with the issue `vat_unfiled` when the month is over, PDV is owed and the mark is missing.
- Payment: "Označi kao plaćeno" (15.3) now; detection from the statement by the UIO account (`bih.pdv.slip.account`) + amount is a follow-up in matching (12.3) **[follow-up]**.
- Missing PDV number while PDV is owed makes the SP `MISSING_DATA` (08.2).

## 26.6 Knjiga rashoda (expense book)
- Rows: every expense of the SP (14.1) whose class is in the book, plus the depreciation rows of the KSS (26.8) and hand entries of "Manjak zaliha". Not in the book: owner withdrawals, transfers, PDV payments to the UIO, and purchases of fixed assets (their depreciation is) **[A]**.
- New expense fields: `book_column` (`GOODS` 5, `MATERIAL` 6, `PERSONAL` 7, `PRODUCTION_SERVICES` 8, `OTHER` 9, `FINANCIAL` 10, `DEPRECIATION` 11, `INVENTORY_SHORTAGE` 12), `vat_amount` (input PDV inside the amount; PDV payers only), `deductible_share` (exists), `book_year` + `book_number` (sequential per SP and year, given when the row is created, never reused; a deleted manual expense of a `STANDARD` SP becomes "Stornirano" instead of disappearing).
- Defaults: each business category gets a default `book_column` and `deductible_share` (category dialog, 14.2); system categories use config `books.kr.system_defaults` (seed: SYS_BANK → 10 Finansijski, 100 %; SYS_FEES_PUBLIC → 9, 100 %; SYS_ACCOUNTING → 9, 100 %; contributions → 7, 100 %; income tax → not recognized) **[A: Q-BK-05]**. The expense drawer can override both.
- Columns: 5-12 = the amount without deductible input PDV, in its book column; 13 = deductible input PDV; 14 = Σ of the recognized parts of 5-12 (amount × share); 15 = Σ of the rest. Column 14 excludes 13 **[A: Q-BK-05]**.
- Screen: a `ListView` like the income book (V2 style, form columns, figures strip with Doneseno stanje / Ukupno za prenos), with a link from each row to the expense drawer (14.3). PDF in the official layout.

## 26.7 Knjiga potraživanja i obaveza
**Part 1, receivables** (derived, nothing new stored): for the year, one row per issued invoice (columns 2-7) and one row per collected payment (8-10, 13 = the income book number of that payment), ordered by date then invoice number; 11 = what is still open on that invoice after the row; 12 = the running total of everything open. "Doneseno stanje" = open receivables on 1 January (invoices of earlier years still unpaid, plus the onboarding opening state). The **opening state** is entered once per SP ("Početno stanje": party, document number and date, amount, and the date it was settled, if it was), for receivables and payables alike; a settled item adds its collection or payment row on that date. A **written-off** remainder (12.2.8) is its own row ("otpis") that closes the invoice without a payment.
**Part 2, payables** need a new record:
- `supplier_invoice`: supplier name (+ JIB, optional), number, issue date, received date, due date, currency, `total_net`, `vat_amount`, `vat_deductible`, `total`, `total_bam`, `document_id` (a scanned SUPPLIER_BILL, 09), status (`OPEN`, `PAID_PARTLY`, `PAID`), notes.
- Created by hand ("Nova ulazna faktura") or from a confirmed SUPPLIER_BILL document for a `STANDARD` SP (09.3 then creates the supplier invoice instead of an expense).
- Paid by expenses: `expense.supplier_invoice_id`. The expense drawer offers "Poveži s ulaznom fakturom" (open supplier invoices of the same supplier and amount first). A bank outflow booked as an expense is linked automatically to the single open supplier invoice with the same open amount whose number is in the payment text (or, failing that, whose supplier matches the counterparty) (12.3.3).
- Rows like part 1 (13 = the expense book number of the payment).
- Screen: one page "Knjiga potraživanja i obaveza" with two tabs (`?tab=receivables|payables`), each a `ListView`. Supplier invoices are created and edited from the payables tab (dialog + drawer, 11.8-11.9). PDF with both parts.

## 26.8 Knjiga stalnih sredstava (fixed assets)
- `fixed_asset`: name, inventory number, acquisition date, document (number and date), acquisition value (BAM), opening accumulated depreciation (for assets brought in at onboarding), useful life (years), depreciation rate (% a year, default 100 / life), status (`ACTIVE`, `DISPOSED`), disposal date, sale value, optional link to the purchase expense or supplier invoice.
- `fixed_asset_entry` (the book rows, numbered per SP and year): kinds `OPENING` (brought in), `ACQUISITION`, `DEPRECIATION`, `DISPOSAL`; each stores the form's columns 5-14 as they were on its date.
- Depreciation: straight line on the acquisition value, `round2(value × rate × months / 12)`, from the month after acquisition (or after 1 January) to December or the disposal month; never below zero **[A: Q-BK-06]**. "Obračunaj amortizaciju za {year}" (accountant, any time; final at year end) creates one `DEPRECIATION` row per asset and one KR row in column 11 with the same amount; column 14 of the KSS row is that KR row's number. Running it again replaces the rows of that year.
- Disposal: sale value → column 13 = sale value − written-down value (capital gain or loss).
- Small items under `books.kss.small_value_limit` (seed 1,000.00 KM **[A]**) are expensed directly and offered no asset.
- Recording an asset: "Novo stalno sredstvo" (dialog), or from an expense / supplier invoice drawer ("Evidentiraj kao stalno sredstvo"), which takes that expense out of the KR.
- Editing an asset ("Uredi" in the asset drawer, `?edit={id}`, the same dialog): name, inventory number, document and note at any time. Acquisition date, value, opening depreciation, useful life and rate only while the asset is `ACTIVE`: its first row (`OPENING` / `ACQUISITION`) takes the new values (a new number when it moves to another year) and the depreciation of every year already calculated is recalculated, as a rerun would. A disposed asset keeps them, since its gain is booked. The link to the purchase expense or supplier invoice does not change.
- Undoing a disposal ("Poništi otuđenje" in the drawer of a disposed asset, with a confirmation): the asset is `ACTIVE` again, its `DISPOSAL` row is deleted (the number is not reused), and its depreciation from the disposal year on is recalculated for every year already run for the SP; a year nobody ran keeps no row. This is how a wrong disposal date or sale value is corrected: undo, then dispose again.
- Screen: `ListView` of the book rows for the year, with an "Sredstva" tab listing the assets (`?tab=entries|assets`), asset drawer with its rows. PDF in the official layout.

## 26.9 Changes in other slices
- **02:** keys of 26.5.1, `rs.income_tax.standard_rate` (0.10), `books.kr.system_defaults`, `books.kss.small_value_limit`; R-2.2.2 now says the admin sets the category instead of `NOT_SMALL_REGISTERED`.
- **05.3:** step 1 asks Kategorija (two radio cards) and PDV status (+ PDV number and date when in PDV). AC-5.4 becomes: "Choosing 'U PDV sistemu' with 'Mali preduzetnik' shows `sp_form.err_pdv_small`; with 'Vodi poslovne knjige' the wizard continues."
- **06 / 08:** overview gains `vat`, `vat_status`, `vat_filed`; the send-run page (`/monthly-obligations`) gains `vat_unpaid`, placed right before "Ukupno" (after "Ranije neplaćeno"); `total_due` includes it. The email table gets the row "PDV ({month})" in the kind order of 26.5.6, the PDV payment block (26.5.1 slip fields), and `Uplatnice_*.pdf` a PDV slip.
- **13:** V1/V2 (26.3); the PDV split (26.5.4).
- **14:** book column, input PDV, book number, storno for `STANDARD` SPs (26.6).
- **15:** the `VAT` kind and the akontacija of `STANDARD` SPs (26.4).
- **17:** invoice PDV (26.5.2).
- **19:** SP settings "Poslovni podaci": Kategorija and PDV status are editable with "Od kog datuma?" (no longer read-only "Nije u PDV"); firm settings "Biro": the `income_book_version` card.
- **22:** the PDV and Books rows are now this slice; the over-limit detection stays.
- **Not changed (decided by the product owner, 2026-12-11):** the contribution and income-tax forms **1002 and 1007** (10, their PDF/XML, golden files and slips) stay exactly as they are. What changes for bigger SPs is the **four books** of `spec/resources/` (prihoda, rashoda, potraživanja i obaveza, osnovnih sredstava) and PDV.

## 26.10 Questions for the accountant (also in 90 as Q-BK-*)
| ID | Question | Default until answered |
|---|---|---|
| Q-BK-01 | From which date does a small SP over 100,000 KM become `STANDARD` (the crossing day, the next month, 1 January)? How is a month with a change treated? | The accountant picks the date; a month uses the state on its last day. |
| Q-BK-02 | Income tax of a `STANDARD` SP: is the monthly advance = previous year's tax / 12? What in the first year? Is 10 % on (income − recognized expenses) right? | Advance typed by the accountant; 10 % estimate shown only. |
| Q-BK-03 | Contributions of a `STANDARD` SP: same base (70 % / 30 % of the average salary)? | Same as small. |
| Q-BK-04 | KPR column 10: without PDV, PDV only in column 11? Collected PDV split in proportion to the invoice? | Yes and yes. |
| Q-BK-05 | KR: default column and recognized share per category; are the owner's contributions column 7 and recognized? Income tax not recognized? Column 14 without input PDV? | As in 26.6. |
| Q-BK-06 | KSS: rates (useful life or the RS depreciation groups)? Monthly pro rata from the month after acquisition? Small-value limit? What is column 14 "Rb. Prilog 2" (we assume the KR row number)? | As in 26.8. |
| Q-BK-07 | KPO: one row per invoice plus one per payment? Do credit notes and write-offs appear as rows? | Yes; credit notes as negative invoice rows. |
| Q-BK-08 | KR numbering: assigned when the expense is created (gaps for storno) or at month close? | At creation. |
| Q-BK-09 | PDV: threshold 100,000 or 50,000 KM? Due day 10 with the working-day shift? The UIO account, revenue code and reference for the slip? Credit carried forward only (no refund)? Output PDV by invoice date? | Seeds of 26.5.1; slip blocked until the account is set. |
| Q-BK-10 | Book PDFs in Cyrillic (as the forms) or Latin? | Latin, Cyrillic optional. |
| Q-BK-11 | Do we also build KIF/KUF (the UIO e-books) for PDV payers? | **Decided by the product owner (2026-12-15): later**, not in this slice. |
| Q-BK-12 | PDV on cash sales (fiscal Z report): split by the report's PDV line? | The cash report form gets a PDV amount for `IN_PDV` SPs. |
| Q-BK-13 | (Product) Default income book layout: V1 for existing firms and V2 for new ones? | Yes. |

## 26.11 Acceptance
- AC-26.1 Creating an SP with category "Vodi poslovne knjige" and "U PDV sistemu" (PDV number 400000000001) succeeds; its menu shows Knjiga prihoda, Knjiga rashoda, Knjiga potraživanja i obaveza, Knjiga stalnih sredstava and PDV. A small SP's menu shows only Knjiga prihoda.
- AC-26.2 "Mali preduzetnik" + "U PDV sistemu" is refused with `sp_form.err_pdv_small`.
- AC-26.3 With 26.5.5's example data, October has a PDV obligation of 1,360.00 due 10.11.2026; it is on the monthly obligations page in "PDV" and in "Ukupno", and the October email has the row "PDV (oktobar 2026)" and a PDV slip.
- AC-26.4 Switching the firm setting to V2 shows the income book with columns 1, 3-11 and the carry figures; switching back shows V1; no entry changes; both PDFs render for the same year.
- AC-26.5 An invoice of 1,000.00 + 170.00 PDV paid in two payments of 585.00 creates income entries of 500.00 + 85.00 each (services + pdv), and the KPO receivables show the invoice row (1,000.00 / 170.00 / 1,170.00) and two payment rows with saldo 585.00 and 0.00.
- AC-26.6 A fixed asset of 6,000.00 bought on 15.03.2026 with a 5-year life gets depreciation of 900.00 for 2026 (9 months × 20 %); the KR gets a column-11 row of 900.00 dated 31.12.2026 whose number is in KSS column 14.
- AC-26.7 A small SP's monthly obligations, books and email are unchanged by this slice (regression).
