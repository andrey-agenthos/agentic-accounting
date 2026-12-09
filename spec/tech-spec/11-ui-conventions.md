# 11. UI conventions (the layout and design contract)

**Status:** normative. This is what the approved prototype (`apps/web`, `packages/ui`) looks and behaves like. Anyone, human or AI, who adds or changes a screen follows this file. **Do not invent a new layout, a new table, a new filter, a new dialog or a new control.** If something is missing, extend `packages/ui` in the same style (FE-48b) and update this file in the same change.

Where this file and 07 (data grid) or 08 (filters) disagree, **this file wins**; the changes are listed in 11.14.

The reference implementation is the source of truth for pixels: `packages/ui/src/grid/list-view.tsx`, `data-grid.tsx`, `toolbar.tsx`, `card-list.tsx`, `packages/ui/src/filters/*`, `apps/web/src/app/shell.tsx`, and the four list screens in `apps/web/src/features/*`.

## 11.1 Golden rules
- **UI-01** Every list screen is a `ListView` driven by a `ListDefinition`. No hand-built tables, no per-screen toolbars, no per-screen filter UI.
- **UI-02** Every control is a `packages/ui` primitive (shadcn/Radix). Native controls, direct Radix imports in features and one-off styled buttons are forbidden (FE-48a/b).
- **UI-03** Colours, radii, sizes and fonts come from tokens in `packages/ui/src/tokens.css`. No raw hex, no arbitrary colours in feature code. Add a token if one is missing.
- **UI-04** Every figure, amount, date, percentage and code is rendered by `<Money>`, `<DateText>`, `<Percent>`, `<NumberText>`, `<Code>`, `<Figure>` (JetBrains Mono). Text is Inter.
- **UI-05** Every visible string is a message key (`ba` is the source, `en` is complete). Zod messages are keys.
- **UI-06** Everything in code is English: routes, files, identifiers, search params, comments. Bosnian lives only in the `ba` catalog and sample data (FE-03b).
- **UI-07** Navigation state lives in the URL: tab (`?tab=`), open detail (`?item=`), open create dialog (`?new=`), edit dialog (`?edit=`), search, sort, filters, match mode (FE-03a). Local state is only for transient UI (a popover, a draft inside a dialog).
- **UI-08** Phones are first-class. Anything built for desktop must have its phone form (11.11) in the same change.

## 11.2 App shell
- **Desktop (≥ 768 px):** a fixed 248 px **dark sidebar** (always the dark palette, also in the light theme: the `dark` class on the `<aside>`), then `<main>` filling the rest. The page never scrolls; only the table body (or a page's own content area) scrolls.
- **Sidebar content, top to bottom:** brand block; group "Biro" (firm screens); group "Preduzetnik" with the searchable SP switcher (Combobox), the SP's activity line, then the SP screens; user row at the bottom (avatar, name, role, notification bell). Clicking the user row opens a menu above it: Moj nalog, language (BA/EN), theme (light/dark), sign out. Language and theme toggle in place and keep the menu open.
- **Active nav item:** accent-soft background, accent text. Screens that are not built yet are not in the menu.
- **Groups:** a top-level row may own child rows (`children` in `app/nav.ts`). Children have **no icon**; they show indented under the parent, behind a thin left rule, only while the user is on the parent or one of its children. A parent with a page of its own (Izvodi → Fajlovi izvoda) opens that page; a parent without one opens its first child the user may see. A row may also own screens with no row of their own (`also`): the send run (`/email-run`) is a step of the monthly overview, opened from its primary button, and lights up "Mjesečni pregled".
- **Firm rows:** Mjesečni pregled, Izvodi (`/all-statements`: every SP's statement lines, business 12.5.5; the SP row of the same name is that SP's lines), Preduzetnici, Kalkulatori, Postavke. Postavke is one row with no children: the firm settings have their own second-level menu (see the settings pages below). **SP rows:** Kontrolna tabla, Fakture, Izvodi (Fajlovi izvoda), Za pregled, Pravila, Knjiga prihoda, Troškovi, Doprinosi, Porez na dohodak, Kupci, Postavke, Kalkulatori. Forms 1002 and 1007 have no row: each is downloaded from the drawer of its obligation on Doprinosi or Porez na dohodak.
- **Phone (< 768 px):** 48 px top bar (menu button, page title with SP name beneath, notification bell; language, theme and sign-out live in the user row menu inside the drawer), content, bottom tab bar (four daily screens + "Više" opening the same navigation as a left drawer). The bottom bar respects the safe area.
- **Routes:** `/overview` for firm level, `/sp/$spId/<screen>` for SP screens (`dashboard`, `invoices`, `statements`, `customers`, ...). The SP is part of the URL.

## 11.3 List page anatomy (desktop)
Top to bottom, edge to edge, no side margins around the table:

1. **Toolbar 1** (white, `px-6 py-3`), one row: **module icon** (18 px, muted) + **title** (15 px semibold) + **vertical separator** + **status tabs** + primary actions at the far right.
   - Tabs: a pill strip (`bg-subtle`, rounded) **as wide as its content, never stretched**; each tab has a **coloured dot** taken from the status tone; the selected tab is **solid chrome** (`bg-chrome`, `text-chrome-fg`, the same near-black as the sidebar).
   - Tab counts are not shown (they need extra requests); do not add them without a backend count operation.
   - **Many statuses** (more than ~5, e.g. email run readiness): `statusTabs.display: 'select'` renders a compact `Select` instead of the strip; every option keeps its coloured dot. `statusTabs.allLabel` names the unfiltered option after the records ("Svi preduzetnici") instead of the generic "Sve".
   - **Sub-pages** reached from another list (email run from the monthly overview) pass `ListView` `breadcrumb`: the parent page link, muted, then a chevron, then the title. The link keeps the shared context (month).
   - Primary action(s): `Button variant="primary"` (accent). Exactly **one primary** per page; further actions are `secondary`. The record count is **not** shown here.
   An optional **figures strip** (`ListView` `summary` slot: expenses, income book, taxes) sits directly under toolbar 1, same background, `px-6 pb-3`. It is built only from the `StatStrip` primitives in `packages/ui` (never hand-laid figures) and is **one bordered card** (`rounded-lg border bg-surface`): **`StatTile`** cells split by hairlines (12 px label with a status-tone dot, 24 px mono figure, optional one-line hint; a button when it narrows the list, then `aria-pressed` and an accent underline when active), a flexible **`StatBreakdown`** cell (a proportional 8 px bar and a legend of `label figure`, each entry a button when it filters), and footer rows: **`StatNote`** (one sentence with an icon; neutral on `bg-subtle`, warning, danger and success rows tinted with their status colours) and **`StatBand`** (free content, e.g. the 12 months of the income book). On a phone the cells stack. Tone lives in the dot and the footer tint, the figure stays near-black (money keeps in/out colours).
2. **Toolbar 2** (white, separated from toolbar 1 by a 1 px line), one row: search box, filter chips and the "+ Filter" button on the left, **Views** button and the **settings gear** at the right edge. Details in 11.5 and 11.7.
3. **Table** (11.4), full width and full height, separated from toolbar 2 by a line.
4. **Footer** (fixed, 40 px): record count on the left, range and pagination on the right (11.4).

Toolbar 1 wraps only when the window is too narrow; the tab strip then scrolls horizontally instead of stretching.

## 11.4 The table (DataGrid)
- **Structure:** one scroll container. Header sticky at the top, **pinned columns** sticky at the left, body scrolls both ways. The footer is a **separate bar below the scroll area**, always visible, not part of the scrolling content.
- **Columns:** resizable (drag the header edge), sortable (click header; Shift+click adds a secondary sort, max 3), hideable, reorderable, pinnable (max 3 pinned on the left). Widths are CSS variables. The first column is always visible and pinned by default.
- **Rows:** 36 px (the only density). Hover background `--grid-row-hover`; selected background `--grid-row-selected` (accent-soft). First column is a selection checkbox gutter. Cells never wrap: text truncates with an ellipsis; codes use `block truncate`.
- **Cell types** (from `ColumnType`): text, code (mono), money (right-aligned, `<Money>`, currency suffix, `in`/`out`/`auto` tone), number, percent, date, status (`StatusBadge`; editable status shows a caret and opens a `StatusSelect` dropdown), custom (`render`, with `text` for copy).
- **Keyboard:** arrows, Home/End, PgUp/PgDn, Enter opens the row, Space toggles selection, Ctrl+A, Ctrl+C copies TSV, `/` focuses search.
- **Click** on a row (not on a checkbox or editable status) opens the detail sheet (11.8).
- **Footer:** left: the list's count label (ICU plural, e.g. "76 faktura") plus "· N označen" when rows are selected. Right: `from–to od total` in mono, then **previous / next** icon buttons.
- **Pagination:** cursor based, **50 rows per page**, previous/next only (no page-size picker, no infinite scroll on desktop). Changing search, sort, filter or tab returns to page 1.
- **No footer totals.** Per-column aggregates are not shown on desktop. (`aggregate` stays in the definition for a later summary row; do not render it in the footer.)
- **Empty and loading:** skeleton rows while loading; an empty state with an icon, a title, a hint and, when filtered, a "Očisti sve" button.

## 11.5 Toolbar 2: search, filters, views, settings
- **Search:** left, 256 px (`md:w-64`), `h-8`, magnifier prefix, **clear (X) button as suffix** whenever there is text (`Button ghost icon`, labelled), 300 ms debounce, Esc clears. State is `?q=`.
- **Filters:** the "+ Filter" button opens a popover with a searchable list of fields; choosing a field shows its editor (multi-select, entity, text, number range, date range, boolean). Applying adds a **chip**. Chips are rounded pills with `accent-soft` background and accent-line border: `label value ×`. Clicking a chip reopens its editor.
  - **Chip text:** label and value on **one line, never wrapping**; long values truncate with an ellipsis and a tooltip with the full text. **Date range:** `dd.MM. – dd.MM.yyyy` (year shown once when both dates share a year). **Number range:** `a – b` with `…` for an open end. **Multi-select / entity with more than two picks:** the label followed by a small **accent-filled badge with the count** (e.g. `Kupac 4`); one or two picks list their names. (`CHIP_LIST_MAX = 2`.)
  - Chips sit **on the same row** as the search box and wrap inside their own area only when space runs out.
  - The status-tab field is not offered as a chip (the tabs already do it).
- **After the chips, in this order:** "+ Filter" button, then (only with 2+ chips) a vertical separator, the **AND/OR switch**, a vertical separator, then **"Očisti sve"** (ghost button).
  - **AND/OR switch:** a two-button segmented group, icon only (`&` = all filters must match, merge icon = any filter matches), each with a **tooltip**, the active one in accent-soft. Default AND. State `?match=any`.
- **Views** button (bookmark icon + "Prikazi"): dropdown with built-in views, the user's saved views, "save current view". **Settings gear:** icon-only secondary button opening table settings (11.6). Both stay at the right edge.
- **Selection mode:** when rows are selected, toolbar 2 **is replaced** by the selection bar and takes the **selected-row background** (`--grid-row-selected`): "N označen", the list's bulk actions (secondary buttons), and a muted underlined link "Poništi odabir". Clearing the selection restores the filters. There is **no floating bar**. Lists without bulk actions still show the count and the link.

## 11.6 Table settings dialog
Opened from the gear. A centered dialog titled "Postavke tabele" with the description, two sections and a footer.
- **Frozen columns · n/3** section, then **Other columns** section. Each column is a row: drag handle, name, up arrow, down arrow, pin/unpin icon, visibility switch.
- Rows can be dragged **within their section** with a **placeholder**: the dragged row stays in place as an empty box with a dashed border and a light grey background of the same size; the others move aside live.
- Pinning allows at most 3; pinned columns are the left-most. The first column's switch is disabled.
- **Edits are a draft.** Nothing changes in the table until **Primijeni** (primary). **Otkaži**, the × and Esc discard the draft. **Vrati zadano** (ghost, left) resets to defaults immediately and closes.
- There is no density control. Column widths are changed by dragging on the table and apply immediately.
- Settings persist per user, firm and table through `TableSettingsProvider` (localStorage adapter behind the replaceable `TableSettingsStorage` port).

## 11.7 Statuses and colours
- Status tones: `neutral, info, sent, progress, warning, danger, success, muted`. A status is always **dot or icon + text** (danger has an alert icon, success a check), never colour alone. A screen maps its domain values to tones in its list definition; it never picks colours.
- **Accent** (indigo) is for primary actions, active nav, selected rows, filter chips, focus. **Chrome** (near-black `#131417`) is for the sidebar and the selected tab. Money: green for inflow, red for outflow.
- Light and dark themes both ship; the sidebar is dark in both.

## 11.8 Detail sheet (row click)
- A **right drawer**, 460 px (`md` width; `sm` 360, `lg` 600), opened by `?item=<id>`; **bottom sheet** on phones. Header: title (record number or name) + description line + optional icon actions + ×. Body scrolls, sections separated by lines (`DetailSection`, `DetailRow`). Optional fixed footer with the primary actions (`flex-1` buttons).
- Content order: **hero** (the key amount at 26–28 px with the status badge), key facts, then sections (lines, payments, contact...). Mono for figures.
- The sheet reads its record through Query; closing removes `?item`.

## 11.9 Dialogs and forms
- Dialog (`DialogContent`): centered, `md` width 512 (`lg` 672), title + optional description, scrolling body, footer with actions right-aligned (**Cancel secondary, primary action last**); on phones it becomes a near-full-screen bottom sheet. Opened by `?new` / `?edit`.
- **Confirm dialog** (`ConfirmDialog`, `sm` width): for delete and archive. Title as a question, one sentence of consequence, **Cancel (secondary, focused) then the action**; the action is `danger` only when it destroys data. Never `window.confirm`.
- **Duplicate and soft warnings** inside a form are an inline notice above the fields (status warning tokens) and turn the primary action into "save anyway"; they are not a second dialog.
- **Sign-in** (`features/auth/login-page.tsx`) is shown by `AuthGate` whenever there is no session; everything else renders behind the gate. On desktop (>= 1024 px) it is a split screen: the form on the left, a dark marketing panel on the right with a headline and a screenshot of the app tilted in 3D (CSS perspective, decorative, `aria-hidden`); on phones only the centered form remains.
- Forms: React Hook Form + `zodResolver` with the shared Zod schema from `packages/contracts/src/forms.ts`; errors are message keys shown under the field in `text-danger` after submit; labels above fields (`Field`); dates with `DatePicker`; entity pickers with `Combobox`; money inputs right-aligned mono with a decimal keyboard. Repeating rows use `useFieldArray` in a bordered `bg-subtle` card per row with a remove button and an "add" `soft` button below.
- A footer total (`Money`) is shown for money forms; on phones it moves above the footer buttons.
- Toasts (sonner) confirm saves; never `alert`.

Settings pages that use `TabbedPage` scroll inside the page (the shell's `main` does not scroll). Choices that are visual (invoice template) use `RadioCard` with a thumbnail, not a select. Document preview: a PDF produced by the server (`invoices.preview_pdf`, `invoices.pdf`) opens in a new tab from a blob URL; the SP settings page shows the same preview inline in an `<iframe>` inside a Card, refreshed 500 ms after the template, colour or language changes.

## 11.10 Page types other than lists
- **Dashboard:** full width of the main area (never a centered max-width, like every other screen), 16/24 px padding, scrolls as a page. Cards take an optional tone (`neutral` default, `success`, `danger`, `warning`: a 60 % tint of the status background with a 25 % status border): income is success, expenses danger, the difference follows its sign (success above zero, danger below, neutral at zero), the limit card turns warning when projected over and danger when over; every other card stays neutral. Monthly chart bars use the money in/out colours. KPI cards in a 2-column (phone) / 4-column grid, then chart and limit cards, then a latest-items card. Cards: `rounded-lg border bg-surface p-4`, 12 px uppercase muted title, large mono value. KPI numbers are 19 px on phones, 24 px on desktop.
- **Action hub (`/attention`, "Čeka vas"):** a figure strip of group tiles over `Tabs` (`?tab=`), each tab one `ListView` with its own definition; specified in 13.5.
- **Placeholder:** a centered icon, "Uskoro" and a one-line explanation.
- **Onboarding wizard:** a dialog (`/entrepreneurs?new=true&step=N`, then `?edit=<id>&step=N`) with four steps (Basic, Owner, Service, Review). The first "Dalje" creates the SP as `DRAFT`; each step autosaves; "Završi" activates. A duplicate JIB shows an inline notice linking to the existing SP.
- **Team page (`/settings/team`, owner only):** a normal list page (member, role, status, assigned SPs) with an invite dialog and a detail sheet for role, assignments, disable/enable and remove. Pending invitations appear as rows with status "Pozvan".
- **Public sign-up (`/register`):** outside the shell and auth gate, same split screen as sign-in (form on the left, marketing panel on the right). Fields: first name, last name, email, username, password (strength meter), terms checkbox, **Create account**, then a divider and **Continue with Google**. Link to sign-in underneath. Sign-in gets a matching "Create account" link and a **Continue with Google** button; its first field accepts email or username.
- **Verify email (`/verify-email`):** same split layout; a six-box one-time-code input (`OtpInput` in `packages/ui`, paste-friendly, auto-submits on the sixth digit, numeric keyboard on phones), the address the code went to with a "wrong email?" link, and **Resend code** with a 60 s countdown.
- **Firm wizard (`/onboarding?step=N`):** a full-page stepped form outside the shell (four steps: Firm, Fees, Team, First SP), shown by `AuthGate` to a verified user with no firm; Back/Next, "Skip" on optional steps, progress autosaved. This is the only wizard that is not a dialog because there is no shell behind it yet.
- **Public invite page (`/invite?token=`):** renders outside the shell and auth gate: preview of the invitation, then a new-account form or an existing-account sign-in, then redirect.
- **Firm settings (`/settings/*`):** a second-level menu, a 220 px column (title "Postavke", then icon + label rows styled like the main menu) between the main menu and the content; on phones a horizontally scrolling row of links above the content. Its rows, each a route: Biro (`firm`: firm profile and default fee), Bankovni računi (`bank`), Email uvoz (`email-import`, `email_senders:manage`), Pretplata (`subscription`, `billing:manage`), Tim (`team`, `team:manage`), Krediti (`credits`, `credits:read`), Napredno (`advanced`, `export:firm`: download the firm's data, close the firm). `/settings` opens Biro; a row the role may not see is hidden and its URL falls back to Biro. Form sections use the settings column below without tabs; Tim and Krediti are list pages filling the content area. The rows live in `FIRM_SETTINGS_SECTIONS` (`features/settings/firm-settings-layout.tsx`).
- **Settings pages (`/account`, `/sp/:spId/settings`, and each form section of the firm settings):** a page `max-w-4xl` centered with a title, an optional one-line description and `Tabs` whose selected tab lives in `?tab=`. Each tab is a stack of cards (`rounded-lg border bg-surface`, 14 px semibold title, optional muted hint, 20 px padding, 16 px gap). Forms are RHF + zod with one **Save** button below the cards, disabled until the form is dirty. Restricted rows (bank accounts, treasury account, fee) are shown read-only to the SP's own user with the hint "restricted"; they are not hidden. Destructive actions (end SP, close firm, delete account) are separate cards with a danger button that opens a `ConfirmDialog`; the irreversible ones ask for a typed phrase. "Download my data" is a card listing requested exports with a status badge and a **Download** button once ready.
- **Bank account dialog (firm `/settings/bank` and SP settings, one component `features/settings/bank-accounts.tsx`):** the first field is the kind as a `RadioGroup` (Domaći račun (KM) / Devizni račun (IBAN/SWIFT)), like the customer type in the customer dialog; the fields below switch with it (business 11.7). Domestic: bank, account number; currency is BAM and not shown as a choice. Foreign: bank, bank address, currency (`Select`, no BAM), IBAN and SWIFT/BIC side by side, an optional local account number, then a "Posrednička banka" checkbox that reveals intermediary name, address and SWIFT/BIC. Default and active checkboxes close the form. Rows in the card list show the number or the IBAN in figures, the currency, a kind chip, default/inactive chips and a muted second line (bank · SWIFT · intermediary).
- **Calculators (`/calculators`, `/sp/:spId/calculators`):** `max-w-[1200px]` page with title and description, then the four tabs (limit, contributions, net income, tax brackets) as **icon tab cards** (`CalculatorTabsList`: icon, title, one-line subtitle; the active card has an accent border and ring; 4 columns on wide screens, otherwise 2, and on phones compact cards without the subtitle), still `?tab=`. Each tab is a `CalculatorLayout`: an **inputs card** on the left (400 px) and a **dark results panel** on the right (chrome background, `dark` palette like the sidebar, sticky); stacked on phones. Amounts are entered in `MoneyInput` (currency suffix, figures font; `48.320,50` and `48320.50` both accepted, anything else shows an inline error). **No Calculate button:** results update live (debounced 250 ms, the previous result stays dimmed while the next loads). The panel shows a `ResultHeadline` (the key figure, 40/56 px) then `ResultRows`; an empty or invalid input shows a one-line prompt instead. Results against the annual limit use `CalculatorShareBar` (amber above 75 %, red above 90 %). Income, activity and year are shared across the tabs. **The panel is never empty on open:** the inputs start with sample values (income 48 320, planned 5 000, expenses 2 140); inside an SP the activity and the collected income this year come from the SP (the sample income is used only while the SP has collected nothing).
- New page types need an addition to this file first.

## 11.11 Phones (< 768 px)
- The **same list definition** renders as a virtualised **card list** (`CardList`): title + amount on top, subtitle + status badge below, up to two labelled meta fields at the bottom. Cards tap to the bottom-sheet detail. Infinite scroll; a sticky summary bar shows loaded count and per-currency totals.
- Toolbar 1: title row with the primary action; tabs scroll horizontally below. Toolbar 2: full-width search, then a row of equal-width **Filter**, **Sort** (bottom sheet with radio list) and **Views** buttons. Filters open a **bottom sheet** (field list → editor); chips live inside it; the AND/OR group is in the sheet.
- No row selection, no table settings, no column pinning on phones.
- Every list definition **must** provide a `card` layout (`title`, `subtitle`, `amount`, `badge`, `meta`).

## 11.12 Adding a new list screen (checklist)
1. `features/<name>/definition.ts`: a `ListDefinition` (table key, icon, title/count/search/empty message keys, columns with widths and types, filter fields, default sort, optional status tabs with their field, built-in views, `card`, bulk actions).
2. `features/<name>/<name>-page.tsx`: `<ListView>` with `fetchPage` from `apps/web/src/api`, `queryScope`, `entities`, `onOpenRow` setting `?item`, primary action setting `?new`.
3. `detail-sheet.tsx` (11.8) and, if creatable, a dialog (11.9).
4. A thin route file `routes/sp.$spId.<name>.tsx` with `validateListSearch`.
5. Nav entry in `app/nav.ts`; message keys in **both** catalogs.
6. Check at 375 px and at 1280 px, light and dark. `pnpm typecheck` is green.

## 11.13 Forbidden (reviewers reject these)
Hand-built `<table>`; per-screen toolbars or filter UIs; native `<select>`, checkbox, radio, date input, `confirm/alert`; floating bulk-action bars; footer sums; infinite scroll on desktop tables; a row-density picker; stretching the tab strip; counts under the page title; coloured text or hex literals; raw numbers or dates in JSX; Bosnian identifiers or routes; selected-tab, drawer or dialog state in `useState`; saving table settings on every click inside the settings dialog; more than one primary button per toolbar.

## 11.14 Changes against files 07 and 08
- 07: footer aggregates are **not** rendered; the footer is a separate bar with count and pagination; desktop uses **cursor pages of 50 with previous/next** instead of infinite scroll; **no density setting** (36 px rows); table settings are a **gear + dialog with Apply**; the grid is **edge to edge**.
- 08: "match any" is an **AND/OR icon group** after the chips, not a switch; chips collapse to a **count badge above two picks**; selection mode **replaces** the filter toolbar.

## 11.11 Banner
- `Banner` (`packages/ui`): a full-width strip directly under the shell header (above the page content), tone `danger` or `warning`, always icon + text, with an optional underlined link on the right (wraps below the text on phones). It is not dismissible while its cause holds.
- Used for SP-wide states. A firm-wide `warning` banner tells the OWNER on the monthly overview that email import is not set up to the end (no verified sender, or the address is not active at VorxOS); it links to Postavke → Email uvoz and goes when the cause does (business 25.9). **Over the limit** (business 22.2): a `danger` banner on every screen of that SP: "Preduzetnik je prešao limit od 100.000 KM ({date}). Obrada preduzetnika izvan statusa malog preduzetnika još nije podržana." linking to `/over-limit` (the explanation page: what keeps working, what stops, what to do).
- In lists the same state is a `danger` `StatusBadge` "Preko limita" (accountant overview), and the email run readiness shows "Preko limita: ručna obrada".
