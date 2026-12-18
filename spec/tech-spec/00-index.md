# Technical specification: accountant-first bookkeeping app for RS sole proprietors

**Status:** v1.0 (2026-12-07). Decided in a stack interview on 2026-12-07. Normative for implementation.
**Companion of:** [../business-spec/00-index.md](../business-spec/00-index.md) (rules, flows, data, acceptance criteria). This spec says *how* it is built; it never changes a business rule.
**Reference project:** `~/Apps/commerce` (its `spec/04-tech-stack.md`, `05-frontend-conventions.md`, `apps/admin/src/shared/list`). Where this spec says "as commerce", copy the approach, not the domain code.

## Decisions at a glance
| Area | Decision |
|---|---|
| Repo | pnpm workspaces + Turborepo monorepo, commerce shape, slimmed (no storefront, no Temporal) |
| Language | TypeScript strict everywhere, Node 24 LTS |
| Backend | NestJS on Fastify 5 (ESM), REST + OpenAPI generated from one Zod operation registry |
| MCP | Read-only MCP server generated from the same registry, built **last**, in the MVP |
| Database | PostgreSQL, Drizzle ORM + drizzle-kit, `numeric(14,2)` money, decimal strings in the API, `decimal.js` in code |
| Tenancy | Firm = tenant. RLS on `firm_id` for every table, second RLS layer on `sp_id` for `sp_user` sessions |
| Auth | Better Auth, one `user` table, access through `firm_member` / `sp_user` rows, TOTP, captcha (Turnstile) |
| Jobs | BullMQ on Redis, transactional outbox, repeatable jobs for schedules |
| Live progress | Server-Sent Events, fed by Redis pub/sub |
| Files | Cloudflare R2 (EU jurisdiction), presigned upload, VorxOS fed by the worker from our copy |
| PDF | `@react-pdf/renderer` for every document, JetBrains Mono embedded |
| Email | Resend behind an `EmailTransport` port, React Email templates, Postgres suppression list |
| AI | Anthropic API direct behind a `MatchingAi` port (matching may move into VorxOS one day) |
| Email import | VorxOS receives, checks, parses and routes (its R22 + R21); the app mirrors and owns the UI. One firm address. See 12 |
| Billing | Stripe Billing (card) + bank-transfer invoices, per active SP |
| Frontend | React 19 + React Compiler, Vite SPA, TanStack Router/Query/Table/Virtual, Zustand, RHF + Zod |
| UI kit | shadcn/ui on Radix, Tailwind v4, lucide-react, cmdk |
| Look and feel | **Fresh visual design** (to be designed). Fonts fixed by the business spec: Inter + JetBrains Mono |
| Tables | Excel-like data grid, commerce list framework + keyboard cell navigation, layout in localStorage behind a replaceable adapter |
| i18n | Trimmed port of commerce `packages/messages`: ICU, bundled `ba`/`en` catalogs, lint and check CLI |
| Hosting | Everything on Railway, EU region; staging, production, PR environments |
| Observability / tests | Sentry + pino logs on Railway; Vitest, Testcontainers, Playwright; GitHub Actions |
| Platform admin | **No UI in the MVP.** Config, activity codes, holidays, packs through seed files and migrations |

## Read in this order
| # | File | Contents |
|---|---|---|
| 01 | [Stack, repo, environments](01-stack-and-repo.md) | Full stack table, repo layout, pinned toolchain, Railway services |
| 02 | [Backend guidelines](02-backend-guidelines.md) | Module layout, operation registry, errors, pagination, filter AST, money, time, audit, config |
| 03 | [Database and tenancy](03-database-and-tenancy.md) | Drizzle conventions, RLS, scoped transactions, encryption, search, migrations |
| 04 | [Auth and access](04-auth-and-access.md) | Better Auth, roles, SP invitation, sessions, MCP OAuth |
| 05 | [Async and integrations](05-async-and-integrations.md) | BullMQ, outbox, SSE, upload path, VorxOS, AI port, email, PDF, Stripe, FX |
| 06 | [Frontend guidelines](06-frontend-guidelines.md) | App layout, state ownership, rules (FE-xx), forms, i18n, formats, a11y |
| 07 | [Data grid (Excel-like tables)](07-data-grid.md) | The table component, settings provider, keyboard model, footer, acceptance |
| 08 | [Filter builder and saved views](08-filter-builder-and-views.md) | Chips, match-any, filter AST, URL state, saved views |
| 09 | [Design system foundations](09-design-system-foundations.md) | What is fixed now (type, figures, status tokens, primitives) and what the fresh design must deliver |
| 10 | [Testing, CI, observability](10-testing-ci-observability.md) | Test pyramid, CI jobs, logging, definition of done |
| 11 | [UI conventions (layout and design contract)](11-ui-conventions.md) | The approved prototype's layout, list page, table, filters, dialogs, phones; rules every screen must follow |
| 12 | [Email import through VorxOS](12-email-import-via-vorxos.md) | Who owns what, firm/SP ↔ VorxOS mapping, flow, tables, operations, required VorxOS changes (V-1..V-10) |
| 13 | [Action items: "Čeka vas"](13-action-items-waiting-for-you.md) | The read-model over sources, the source registry, summary/list operations, counting and freshness, the action-hub page type |
| 14 | [Bigger SPs, books, PDV, income book V2](14-bigger-sps-books-and-pdv.md) | Proposal: contracts, migration 0025, API, web switch V1/V2, column groups, phases |
| 15 | [Access requests (gated registration)](15-access-requests.md) | Registration mode, the `access_request` table, operations, review link, sign-up link, mail, CLI, web pages |
| 16 | [Fee collection ("Naplata")](16-fee-collection.md) | Built 2026-12-18: `obligation_payment` history (migration 0038), read model, `fees.collection_*` operations, allocation, `fees:read`, web page and ledger sheet |
| 90 | [Open decisions and business-spec deltas](90-open-decisions-and-deltas.md) | Defaults assumed, changes to the business spec |

## Hard rules (summary; each is detailed in its file)
1. **One operation, three surfaces.** Operations are defined once in `packages/contracts`; routes, OpenAPI, the typed client and read-only MCP tools are generated. No hand-written routes (except health probes and SSE).
2. **Database access only inside a scoped transaction** that sets `app.firm_id` (and `app.sp_id` for SP users). No pools or `pg` in app code.
3. **Every SP-owned table** has `firm_id`, `sp_id`, the standard columns and an RLS policy. A catalog test fails otherwise.
4. **Events only through the outbox.** No `queue.add` for domain events from request handlers.
5. **Money is a decimal string** in contracts and `Decimal` in code. Floats are a lint error.
6. **Every figure, amount, date and code is rendered by `<Figure>`-family components.** A lint rule fails the build otherwise.
7. **Every list is the shared DataGrid** driven by a list definition. No hand-built tables.
8. **No user-facing string literals** in JSX or the API. All text through message keys.
9. **UI follows the contract in file 11** (layout, list page, table, filters, settings, sheets, dialogs, phones). No new layouts or controls.
10. **`pnpm check` is green** before a slice is done: format, lint (0 warnings), typecheck, tests, build, messages check.
