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
| Rules | ok | not opened | ok | accountant; SP user blocked | SP user saw nav item and skeleton | yes | |
| Income book | ok | no overflow | ok | accountant | summary strip jammed above title | yes (summary slot) | pay-dialog toggle, entry dialog not opened |
| Expenses | ok | ok after fix | ok | accountant | same strip; phone overflow | yes | category dialog not opened |
| Taxes | ok | no overflow | ok | accountant | raw field keys in "missing data" | yes | sync with complete data not walked |
| Forms | empty state only | no overflow | ok | accountant | | | downloads not tested (no taxes) |
| Documents | empty state only | no overflow | ok | accountant | | | upload/OCR not opened |
| Customers | ok | ok | ok | accountant | invoice count, open amount, last invoice hard-coded to 0; foreign customers labelled in wrong currency | yes (+API test) | dialogs not opened |
| Notifications | ok | ok | ok | accountant | | | |
| Settings (firm, SP) | firm tab only | no overflow | ok | owner | | | other tabs, billing not opened |
| Credits | ok | no overflow | ok | owner | page title "Ledger" vs nav "Credits" | no | |
| Calculators | ok (one tab) | no overflow | ok | accountant | | | |
| Over-limit page | ok | not opened | ok | owner | | | banner on an over-limit SP not seen |
| Obligations, Reports | "coming soon" items | | | | | | not opened as screens |

Other fixes: SP user's phone tab bar no longer points at the firm overview; nav items honour `roles` for SP screens.

## Not done
- Test gaps: vitest NOT added to `packages/messages`, `packages/ui`, `packages/api-client`, `apps/web`. `pnpm test` is not green workspace-wide.
- `pnpm typecheck` passes (8/8) after these edits.
- Phone pass skipped for most dialogs; dark theme not checked.
- Router warns in dev about `/sp/$spId/$section` links matching specific routes (harmless), and links built with an empty spId on firm screens.
