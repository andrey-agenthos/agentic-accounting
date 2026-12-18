# UI verification (browser pass, 2026-12-07)

Opened in the Browser pane against a local stack (Postgres `sp_browser`, API on 3100, Vite on 5180, seeded dev data, rate limit off).
Desktop = 1280 px, phone = 375 px. "Not opened" means exactly that. Signed in as accountant, SP user and owner (owner only for team, wizard, invite dialog, firm settings, credits).
Locale: `ba`/`en` key parity checked (1877 keys each); an automated pass over most routes in `en` and `ba` found no raw keys or `undefined`.

| Screen | Desktop | Phone | Locale | Role | Defects found | Fixed | Left open |
|---|---|---|---|---|---|---|---|
| Login (wrong password, rate limit) | ok | not opened | ok | n/a | none | | |
| Firm overview | ok | ok (no overflow) | ok | accountant | | | |
| Send obligations (email run) | opened | ok after fix | ok | accountant | header actions overflowed on phone | yes (ListView actions wrap) | send flow not exercised |
| Entrepreneurs + wizard | ok | not opened | ok | owner | raw Zod text on empty name | yes | steps 2-4 and save not walked |
| Team + invite dialog | ok | not opened | ok | owner | | | invite sent/accepted not tested |
| Invite landing (invalid token) | ok | not opened | ok | n/a | | | valid-token flow not tested |
| SP dashboard | ok | ok after fix | ok | accountant, SP user | month names "M01"; phone horizontal overflow | yes | |
| Invoices (list, drawer, create, PDF preview call, credit note, send dialog) | ok | list, drawer, dialog opened | ok | accountant | send text showed 0.00 amount; row click did not open sheet | yes (+API test) | PDF preview not viewable in the pane (API returned 200); send itself not executed; proforma conversion, payments not opened |
| Statements, statement files, upload | ok | list ok | ok | accountant | | | |
| Review queue (sheet, accept) | ok | list ok | ok | accountant, SP user | list error left an endless skeleton | yes (error state) | rules dialogs, bulk accept not opened |
| Rules | ok | not opened | ok | accountant; SP user blocked | SP user saw nav item and skeleton | yes | has no create dialog (`?new=1` opens nothing); row sheet not opened |
| Income book | ok | no overflow | ok | accountant | summary strip jammed above title | yes (summary slot) | new-entry dialog opened at 1280 and 375; pay-dialog toggle and saving not exercised |
| Expenses | ok | ok after fix | ok | accountant | same strip; phone overflow | yes | new-expense dialog opened at 1280 and 375; category dialog and saving not exercised |
| Taxes | ok | no overflow | ok | accountant | raw field keys in "missing data" | yes | sync with complete data not walked |
| Forms | empty state only | no overflow | ok | accountant | | | downloads not tested (no taxes) |
| Documents | empty state only | no overflow | ok | accountant | | | upload/OCR not opened |
| Customers | ok | ok | ok | accountant | invoice count, open amount, last invoice hard-coded to 0; foreign customers labelled in wrong currency | yes (+API test) | new-customer dialog opened at 1280 and 375 (empty submit validated); saving a customer, edit and delete not exercised |
| Notifications | ok | ok | ok | accountant | | | |
| Settings (firm, SP) | firm tab; SP: all 6 tabs (invoicing, bank, fee, automation, notifications, data) open via `?tab=` | no overflow on 5 of 6 tabs (invoicing not measured) | ok | owner | | | forms inside the tabs not submitted; billing not opened |
| Credits | ok | no overflow | ok | owner | page title "Ledger" vs nav "Credits" | no | |
| Calculators | ok (one tab) | no overflow | ok | accountant | | | |
| Over-limit page | ok | not opened | ok | owner | | | banner on an over-limit SP not seen |
| Obligations, Reports | opened: "coming soon" placeholder | not opened | n/a | accountant | | | placeholders by design (`ready: false`) |

Other fixes: SP user's phone tab bar no longer points at the firm overview; nav items honour `roles` for SP screens.

Second pass fixes: `Field` now sets `aria-invalid` on its control and announces the error (`role="alert"`), so invalid inputs get the red border and screen readers hear the message (checked in the new-customer dialog: 4 invalid fields, red border); the email-run phone card pointed its subtitle at a column that does not exist (now shows the statements date as a meta line).

## Tests
`pnpm typecheck` (8/8) and `pnpm test` (all packages, API e2e on Testcontainers) pass. New suites: `packages/messages` (key parity, ICU argument parity, every message formats, plurals, Bosnian month names), `packages/api-client` (path encoding, firm header, error envelope, 401 callback, network error), `packages/ui` (cn, Money, Button, Checkbox/Switch, Dialog, Banner/StatusBadge, Field), `apps/web` (URL-state helpers incl. `?new=1`, every `ListDefinition`: unique keys, message keys exist in ba and en, sort and card refer to real columns; money cells).

## Not done
- Saving in create dialogs (customer, expense, income entry, invoice) was not submitted in the browser; wizard steps 2-4, valid invite token, sending an email run, bulk accept, upload/OCR and the over-limit banner on an over-limit SP were not exercised.
- Phone pass skipped for login, entrepreneurs wizard, team, invite, rules; dark theme not checked.
- Router warns in dev about `/sp/$spId/$section` links matching specific routes (harmless), and links built with an empty spId on firm screens.

## Second pass (2026-12-07)

Local stack: Postgres `sp_b2`, API 3200, Vite 5190, `seed-dev`, rate limit off, fake parser, dev email log. Signed in as owner, accountant (racunovodja) and SP user (preduzetnik). Only what was opened *and submitted* is claimed. Desktop = 1280 px, phone = 375 px, locale `ba` unless noted (the `en` catalog was only covered by the key-parity test and the first-pass route sweep).

| Screen / flow | Desktop | Phone | Result |
|---|---|---|---|
| Customer: create (validation, bad email), edit via `?edit=`, delete, drawer `?item=` | submitted | dialog opened only | ok |
| Invoice: create + issue (016/2026), send dialog (email in log with PDF), pay dialog with "add to income book" ON | submitted | not re-opened | ok after two fixes; credit note, proforma conversion, pay toggle OFF, duplicate and cancel not exercised; PDF preview call returned 200, pane cannot display it |
| Income entry (validation, save, totals strip) | submitted | not opened | ok |
| Expense (validation, save, category select) and category sheet (create) | submitted | not opened | ok |
| SP wizard steps 1-4, invite sent, finish | submitted (owner) | step 1 only (bottom sheet) | ok; trial SP limit toast was silent (fixed); `en` not walked |
| Team: invite sent, accepted as new accountant | submitted | list cards and dialog | ok |
| SP invite landing: password rules, accept | submitted | opened | ok |
| Settings (SP user): fee and bank read-only with note, invoicing and notifications saved and persisted | submitted | submitted | ok after fix (raw schema text in field error); firm settings form, automation and data tabs not submitted |
| Calculators: all four tabs submitted | submitted | not opened | ok; results consistent (40.000 - 800 - 6.116,88 - 5.000 = 28.083,12) |
| Statements: reject .txt, upload PDF via fake parser | submitted | list only | ok; "book" action not exercised |
| Review: bulk accept, sheet answer with remember | submitted | not opened | ok |
| Rules: learned rule listed, sheet toggle | submitted | not opened | ok (no create dialog by design) |
| Documents: upload with credit preview, scan, confirm | submitted | not opened | ok |
| Taxes: sync for new SP, sheet, PDF/XML buttons visible | submitted | not opened | ok after fix (float noise in percentages, ISO due date); downloads not clicked (forms area) |
| Over-limit: banner, badge, 105 %, overview badge, `/over-limit` | submitted (income entry 105.000) | not opened | ok |
| Notifications: mark all as read | submitted | not opened | ok |
| Login | submitted (empty, wrong password) | opened | ok after fix (required errors) |
| Email run: send | opened for four months | opened first pass | NOT exercised: no SP in the seed is READY (button reads 0); needs complete SP data, synced obligations and no open review items |
| Dashboard attention text | opened | not opened | fixed ("za 2026-11" now month name) |

### Defects fixed in the second pass
1. `Field` did not associate labels with controls (no `htmlFor`, no `aria-describedby`); now it does.
2. Native HTML validation silently blocked submit and hid the Zod messages: all forms are `noValidate`.
3. API: invoice send returned 502 because the email layout had no JSX runtime under `tsx`; fixed in `packages/email/src/layout.tsx`, and the failure cause is now logged. There is no automated regression test for this (vitest uses its own transform): gap.
4. API errors with parameters (`TRIAL_SP_LIMIT {max}`) threw inside the message formatter and showed no toast; shared `errorText` passes the params (about 34 call sites).
5. Cleared number fields showed raw Zod text ("expected number, received NaN"); mapped to the required message.
6. Date picker showed English month and weekday names in `ba`; follows the page language now.
7. Tax sheet showed "1,7000000000000002%" and an ISO due date; formatted with decimal.js and the date formatter.
8. Dashboard attention line showed `2026-11`.

### Defects found, not fixed
- Default send-dialog text (API-generated) contains "301.00 BAM" and an ISO date; notification text for over-limit contains "100000 KM (2026-12-07)" (API-generated message).
- Unformatted money: invoice drawer unit price ("2 x 150.50"), document sheet lines and total, billing subtitle "15.00 KM".
- Missing accessible labels: invoice line-item inputs, compound money input (amount plus currency select), wizard invite email input.
- Over-limit page shows a banner linking to itself; amount validation reads "Unesite ispravnu cijenu" for amount fields.
- `tax-sheet.tsx` formats a difference with `Math.abs(diff).toFixed(2)` (JS number; display only).
- Wizard dialog title becomes "Uredi preduzetnika" after the step-1 autosave; date picker placeholder wraps on phones.
- Category sheet: Save is disabled until valid with no inline messages.
- An accountant not assigned to a new SP gets "Nemate pravo na ovu radnju" on tax sync (permission by design, message could be clearer).
- Forms area (not touched, other session): the tax sheet shows PDF/XML download buttons even when data is missing ("Nedostaju podaci: Sifra opstine"); the buttons were not clicked.

### Still unverified
Email run send; credit note, proforma, pay toggle OFF; statements "book"; firm settings submit; automation and data tabs; wizard and everything else in `en`; phone layouts for expense, income, review, documents, taxes, rules, calculators and dialogs other than those listed; empty/loading states beyond first pass; keyboard focus order in dialogs (only Escape-to-close checked); dark theme.

## Access requests (2026-12-15, AC-27.13)

Local stack: Postgres from `docker compose`, API 3001 with `REGISTRATION_MODE=request`, `EMAIL_DRIVER=log`, `CAPTCHA_DRIVER=stub`, Vite 5174. Links were taken from the API log (`access.requested`, decide response). Desktop = 1280 px, phone = 375 px.

| Screen / flow                                                                                                  | Desktop   | Phone                                    | Locale                  | Result                                                |
| -------------------------------------------------------------------------------------------------------------- | --------- | ---------------------------------------- | ----------------------- | ----------------------------------------------------- |
| Login: bottom link "Zatražite pristup" / "Request access" in request mode                                      | opened    | not opened                               | ba, en                  | ok                                                    |
| `/signup` without a link redirects to `/request-access`                                                        | opened    | not opened                               | ba, en                  | ok                                                    |
| Request access: empty submit (required, consent), bad phone, submit to `?sent=1`                               | submitted | opened (form and sent view, no overflow) | ba submitted; en opened | ok after fix (Select triggers had no accessible name) |
| Access review: opening it changes nothing; Approve with note shows link, copy button, "Vrijedi do 29.12.2026." | submitted | submitted (en, Approve)                  | ba, en                  | ok                                                    |
| Access review after registration: "Registrovan", read-only                                                     | opened    | opened                                   | ba                      | ok                                                    |
| Sign-up with link: email prefilled and read-only, hint shown; submit to `/verify?...&access=1`                 | submitted | opened (en, no overflow)                 | ba submitted; en opened | ok                                                    |
| Verify from link: no change-email button; code to `/onboarding?step=1`                                         | submitted | not opened                               | ba                      | ok                                                    |
| Onboarding step 1 prefilled from the request (firm name, city, phone)                                          | opened    | not opened                               | ba                      | ok; `access.registered` logged                        |
| Used or bad sign-up link: "Link više ne važi" with action to `/request-access`                                 | opened    | opened (no overflow)                     | ba, en                  | ok                                                    |

Not exercised in the browser: Decline and New link actions (covered by API tests), the previous-declined banner, captcha with a real provider, real email delivery (log driver only), the operator CLI (run by hand: `access:list`, `access:approve` of an unknown email exits 1). Dark theme not checked.

## Naplata, fee collection (2026-12-18, business 29, tech 16)

Local stack: own database `sp_fees` (migrated with 0038, dev seed), API 3011, Vite 5176. The dev seed has no fees, so 20 of 24 entrepreneurs got a fee (80 to 150 KM) and charges for August to November 2026, with 63 payments inserted by SQL (no drift between payments and `paid_amount`). Desktop = 1211 px pane, phone = 375 px.

| Screen / flow | Desktop | Phone | Locale | Role | Result |
|---|---|---|---|---|---|
| Naplata, December 2026: four tiles, age-of-debt row, notes, 12 months | opened | opened | ba, en | owner, accountant | ok after fixes: the aging cell was squeezed (now an inline footer row), month figures were cut (now whole KM), "Očekivano u decembar" (now "za") |
| Tabs Svi / Duguju | opened | opened (cards, sum 2.015,00 = remaining + earlier unpaid) | ba, en | owner | ok after fix: on a phone the strip filled the screen and the card list got 12 px; the strip now scrolls with the cards (all lists) |
| Kartica (`?item=`): totals, charges with payments and balance | opened | not opened | ba | owner | ok after fix: "150,00 KM mjesečno od" with no start month |
| Evidentiraj uplatu (`?new=1`): preview of the split, 200 KM over 150 + 50, saved | submitted | not opened | ba | owner | ok after fix: on a direct link the dialog opened under the sheet |
| Poništi uplatu, Otpiši (reason) from the Kartica | submitted | not opened | ba | owner | ok |
| Postavke biroa: "Računovođe vide Naplatu" | submitted | not opened | en | owner | ok |
| Accountant: setting on, menu row and page; setting off, no row, direct link shows the list error (API 403) | opened | not opened | en | accountant | ok |

Not exercised in the browser: the bulk "Označi kao plaćeno" (API e2e covers it), the built-in views and the aging legend as filters, a month with projected figures, the payment dialog on a phone, dark theme. No charge showed "Kasni": the seed has no statements, so every open charge past its due date is "Nije potvrđeno", as business 29.6 says.
