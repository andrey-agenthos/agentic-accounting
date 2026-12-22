# 06 · Frontend guidelines (apps/web, packages/ui)

Rule ids `FE-xx` are stable so lint messages, reviews and briefs can cite them. **[lint]** = enforced in CI (`eslint --max-warnings 0`). Adapted from commerce `05-frontend-conventions.md`.

## 6.1 Principles
1. Machines enforce what they can.
2. **One owner per piece of state:** server data → TanStack Query; URL state (filters, sort, tab, open drawer) → router search params; form state → React Hook Form; editor-local state → Zustand; table layout → `TableSettingsProvider`; everything else → component state. Never copy one owner's state into another.
3. Render is pure; side effects live in handlers, loaders, mutations, or effects that sync with an external system.
4. The React Compiler memoizes; no `useMemo/useCallback/memo` without a measured reason or a non-compiled library, with a comment.
5. Features are vertical slices with one public surface.

## 6.2 Source layout
```
apps/web/src/
  app/            providers (Query, Router, I18n, Settings, Theme, Session), shells, error and pending defaults
  routes/         TanStack file routes: thin (validateSearch, loader, mount a page)
  features/
    invoices/  statements/  matching/  income-book/  expenses/  obligations/  customers/
    sps/  monthly-overview/  settings/  dashboard/  calculators/  billing/  notifications/
      api/ hooks/ components/ pages/ lib/ index.ts
  shared/         cross-feature hooks and composites (EntityPicker, PdfPreview, JobTracker, SPContextSwitcher)
packages/ui/      shadcn primitives, DataGrid, FilterBuilder, Figure family, tokens
```
- FE-01 **[lint]** A feature imports another only through its `index.ts`. `shared` never imports `features`. `packages/ui` never imports `apps`.
- **FE-03b [review] English everywhere in code.** Route paths, file and folder names, identifiers, search params, storage keys, comments and commit messages are English (`/sp/$spId/invoices`, never `/fakture`). Bosnian appears only in message catalogs (`ba`) and sample data. This applies to backend, database and API names as well.
- **FE-03a [review] Selected tab, sub-view, open drawer and open dialog live in the router, never in component state.** Every tab strip (status tabs, detail-page tabs, settings sections) reads and writes a search param (`?tab=`, `?item=`, `?new=`) or a nested route; the selected value is shareable, survives reload and works with back/forward. Tabs change with `replace` unless the change is a real navigation. Local `useState` is allowed only for transient, non-shareable UI (a popover open, hover, a draft in an input).
- FE-03 Route files are thin: `validateSearch` (Zod), `loader` (prefetch with the feature's queryOptions), pending/error components, mount a page. SP routes are `/sp/$spId/...`; the SP context is part of the route, so every view has a shareable URL.
- FE-05 Move code to `shared/` when a second feature needs it; to `packages/ui` only when it has no domain knowledge.

## 6.3 Server data
- FE-20 **[lint]** No `fetch` in components or effects. Data comes from `@sp/api-client` (generated from the registry) through TanStack Query; loaders and components share the same `queryOptions` (identical cache keys).
- Mutations invalidate by **operation tags** from the registry. SSE events (05 §5.3) trigger the same invalidations.
- Optimistic updates only for inline cell edits and status changes (rollback on error); everything else waits for the server.
- Every route has pending and error states (FE-47). Long operations (statement upload, matching, email run) show progress in the job tracker, not a blocking spinner.

## 6.4 State
- FE-30 Server data never copied into `useState`, Context or Zustand.
- FE-31 Filters, sort, search, active saved view, selected tab, open drawer/detail id live in typed search params.
- FE-32 **[lint]** Zustand always read with a selector (`useShallow` for several fields). Stores allowed: unsaved-changes guard, command menu, upload tray, review-queue session (current item and undo stack). A new store needs a line here.
- FE-34 Context only for values that rarely change: session/context, permissions, locale, theme, table settings provider.

## 6.5 Components and controls
- FE-40 **[lint]** `function Name(props: NameProps)`, named exports, no default exports (route files export `Route`). FE-41 kebab-case files. FE-42 **[lint]** no component defined inside another. FE-43 **[lint]** stable keys. FE-44 props are `type`s.
- **FE-48b [review] Checkboxes, radios, switches, dropdowns, selects, comboboxes, menus, tooltips, popovers, dialogs, sheets, tabs and date pickers always come from `packages/ui`, which wraps shadcn/Radix. Always, with no exceptions for "simple" cases, tables or toolbars.** A new control is first added to `packages/ui` (shadcn source, restyled with our tokens), then used. Feature code never styles a bare native control and never imports Radix directly.
- **FE-48a [lint] shadcn/Radix for every control.** No native `<select>`, `<datalist>`, checkbox/radio/range/date/time inputs, no `window.confirm/alert/prompt`, no bare styled `<button>/<input>/<textarea>`. Missing primitive → add it to `packages/ui` from shadcn first. Native elements remain for `<a>`, `<form>`, `<label>`, semantic text, and `<input type=file>` wrapped by a ui component.
- FE-48 **[lint]** jsx-a11y; labels, alt text, no `onClick` on non-interactive elements.
- FE-50 Styling with Tailwind utilities on design tokens (CSS variables); no raw hex or arbitrary pixel values where a token exists.
- Status is never colour alone (pill + text, icon for danger/success), business 21.3.

## 6.6 Figures, money, dates (business slice 21)
- **FE-55 [lint]** Every number, amount, currency, percentage, date, time, invoice number, account number, JIB/JMBG and counter is rendered by `<Figure>`, `<Money>`, `<DateText>`, `<Percent>`, `<Code>` from `packages/ui`. A custom ESLint rule flags `Intl.NumberFormat`, `toLocaleString`, `toFixed`, date formatting and raw `{amount}` rendering outside those components and `packages/domain/format`.
- Typeface token `--font-figures` = JetBrains Mono with tabular digits; the same font file is embedded in PDFs (05 §5.7).
- Format rules: amounts `1.234,56 KM`, dates `dd.MM.yyyy` in **every** language, month names per locale, minus sign `−`. Number inputs (`MoneyInput`) accept `1234,56`, `1.234,56`, `1234.56`, live-format, and emit a decimal string.
- Each customer document has its own language and number/date format (business Q-DS-02), so the formatter always takes an explicit format profile (`ba`, `en`), never reads a global.

## 6.7 Forms
- FE-60 RHF + `zodResolver` with the operation's Zod input (extend/pick, never redefine). A form that stays on screen is never emptied with a plain `reset(values)`: it forgets the registered inputs while the React Compiler keeps the old `register()`, so later typing is lost. Give the form a `key` for another record, or pass `{ keepFieldsRef: true }`. FE-61 no mirroring form values into state; use `useWatch`. FE-62 field components use `useController`.
- FE-63 Submit sends `expected_version` and `Idempotency-Key`, maps `field_errors` via `setError`, invalidates by tags. FE-64 one shared unsaved-changes guard (router blocker + `isDirty`).
- Review-queue and grid inline edits follow the same optimistic-with-rollback hook, not bespoke code.

## 6.8 i18n
- Locales: UI key `ba` (Bosnian Latin) and `en`. **The BCP 47 tag for Bosnian is `bs-Latn-BA`; `ba` is Bashkir.** The code maps the UI key `ba` to `bs-Latn-BA` for every `Intl` call, and `Intl.PluralRules('bs')` yields the one/few/other forms (1, 2-4, 5+).
- `packages/messages`: ICU MessageFormat sources per feature namespace (`invoices.list.title`), `intl-messageformat` runtime, compiled bundles shipped with the SPA and API (no remote delivery, no runtime overrides in the MVP). CLI: `pnpm messages:extract`, `pnpm messages:check` (missing keys, unused keys, invalid ICU, `ba`/`en` parity).
- FE-49 **[lint]** No user-facing string literals in JSX or in strings the API returns; all through `useT()` / message keys. System category names, status labels and error messages are keys.
- Official form legal text is not translated (business 23.6).

## 6.9 Performance
- FE-70 **[lint]** No `useMemo/useCallback/memo` by default. FE-71 library configuration (TanStack Table column definitions that do not depend on props, Recharts config) at module scope. FE-72 lists use the DataGrid (virtualized). FE-73 route-level code splitting; Recharts, PDF viewer and the review queue load on demand. FE-74 fix compiler bail-outs rather than marking `"use no memo"`, except in the DataGrid and where a library requires it.
- Budgets: p95 page load < 1.5 s on a warm cache; first interaction on a 200-line statement < 300 ms; the grid sustains 60 fps scrolling of 50,000 rows (07 §7.9).

## 6.10 Accessibility and responsiveness
- WCAG 2.1 AA. The review queue and the grid are fully keyboard-operable (07 §7.5; business 23.7). Focus never hidden by sticky regions (`scroll-padding`).
- Responsive web app: ≥ 1024 px full layout; 768-1023 px nav as a drawer, grids keep horizontal scroll; < 768 px lists become cards with the primary field, status and two secondary fields, forms single-column. The Excel-like grid is a desktop/tablet feature; the phone gets the card list of the same list definition.

## 6.11 Review checklist
State in its one owner? Effect that should be a handler/key? Does each hook have one job and a test? New wrapper adds something? New `shared` item has a second user? Forms reuse the contract schema and guard? Pending and error states? Any native control? Any figure outside `<Figure>`? Any string literal? Is the list a DataGrid with a definition?
