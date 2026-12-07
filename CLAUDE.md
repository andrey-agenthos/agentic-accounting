# SP bookkeeping: monorepo

Accountant-first bookkeeping app for Republic of Srpska sole proprietors. Specs live in `spec/business-spec` and `spec/tech-spec` (start at `spec/tech-spec/00-index.md`).

## Run

```bash
pnpm install
pnpm --filter @sp/web dev      # http://localhost:5173
pnpm typecheck                 # whole workspace
```

## Layout

- `apps/web`: React 19 + Vite + TanStack Router/Query. Screens are vertical slices in `src/features/*`; route files in `src/routes` stay thin.
- `apps/web/src/api` is the only module screens call for data. It answers from `src/mock` today; replace it with the generated typed client when `apps/api` exists.
- `packages/ui`: design tokens, shadcn/Radix primitives, the DataGrid (desktop), CardList (phones), FilterBar, ListView.
- `packages/contracts`: Zod schemas shared by web and api (filter AST, list input/output, form schemas).
- `packages/messages`: ICU catalogs `ba` (source of keys) and `en`; `useT()`.
- `packages/domain`: money (decimal.js) and formatting.

## UI contract (read before touching any screen)

`spec/tech-spec/11-ui-conventions.md` defines the layout, list page, table, filters, settings dialog, sheets, dialogs and phone behaviour. It is normative: do not invent new layouts, tables, filters or controls; extend `packages/ui` in the same style and update that file.

## Rules that matter

- English everywhere in code: routes, files, identifiers, comments. Bosnian only in the `ba` catalog and sample data.
- Selected tab, open drawer and open dialog live in the URL (`?tab=`, `?item=`, `?new=`, `?edit=`), not in component state.
- No string literals in UI: every visible string is a message key in `packages/messages/src/{ba,en}.ts`.
- Money is a decimal string; never a JS number. Format with `<Money>` / `formatMoney`.
- Always use the shadcn/Radix-based primitives from `@sp/ui` for every control: checkbox, radio, switch, select/dropdown, combobox, menu, popover, dialog, sheet, tabs, date picker. Never native controls, never Radix imported directly in features. Missing one? Add it to `packages/ui` first.
- Lists are defined declaratively (`ListDefinition`); the same definition renders the table on desktop and the card list below 768 px.
- One owner per state: server data in Query, list state in the URL, forms in RHF, table prefs in `TableSettingsProvider`.
