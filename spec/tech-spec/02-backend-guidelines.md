# 02 · Backend guidelines

## 2.1 Modules
One Nest module per area, named after the resource, mapped to business slices:
`firms`, `members`, `sps` (05), `config` (02), `activity-codes` (03), `customers` (16), `invoices` (17), `documents` (09), `statements` (11), `matching` (12), `income-book` (13), `expenses` (14), `obligations` (15, 08), `forms` (10), `notifications` (18), `billing` (19), `calculators` (20), `audit` (23), `ai`, `storage`, `mail`, `pdf`, `fx`.

Layering inside a module (enforced by `eslint-plugin-boundaries`):
```
<module>/
  operations/    operation handlers (one file per operation): validate → authorize → call service
  service/       business orchestration, transactions, emits events via the outbox
  repository/    Drizzle queries; the only place that touches tables
  policies/      permission and assignment checks
  events/        event type definitions and consumers
  index.ts       the module's public surface
```
- Handlers contain no business logic. Services never import another module's repository, only its public service.
- Pure calculation (taxes, matching scoring, due dates) lives in `packages/domain`, not in services.

## 2.2 Operation registry (one operation, three surfaces)
Every operation is defined once in `packages/contracts`:
```ts
defineOperation({
  name: 'invoices.issue',
  method: 'POST', path: '/sp/:spId/invoices/:id/issue',
  input: IssueInvoiceInput,           // Zod
  output: InvoiceOutput,              // Zod
  permission: 'invoices:write',       // from the permission catalog
  scope: 'sp',                        // 'firm' | 'sp' | 'platform'
  idempotent: true,                   // requires Idempotency-Key
  events: ['invoice.issued'],
  errors: ['INVOICE_NOT_DRAFT', 'NUMBER_SERIES_LOCKED'],
  mcp: { expose: false },             // read-only MCP only exposes reads (04 §4.6)
});
```
Generated from it: Fastify routes (validation, authorization, audit hook, error envelope), OpenAPI 3.1, the typed client + TanStack Query options with operation tags for invalidation, and the read-only MCP tools (JSON Schema from Zod).
- Hand-written routes are a review failure. Exceptions: `/health`, `/ready`, the SSE stream, provider webhooks (Stripe, Resend, VorxOS), the R2 presign endpoint's raw upload callback.
- Versioning: `API-Version` header, additive changes only within a version.
- URLs are scoped: `/firm/...` for firm-level, `/sp/:spId/...` for SP-level (matches the business URL `/sp/{spId}/fakture`). The scope in the definition decides which RLS settings the request sets.

## 2.3 Request pipeline
1. **Auth guard** resolves the Better Auth session → `actor` (member or sp_user), `firm_id`, role.
2. **Scope resolver** for `scope: 'sp'`: loads the SP, rejects if `sp.firm_id ≠ firm_id`, rejects if the actor is an ACCOUNTANT not assigned to the SP, rejects if an sp_user's `sp_id` differs.
3. **Permission check** against the operation's permission (catalog in `packages/contracts/permissions`).
4. **Validation** with the operation's Zod input (strict: unknown keys rejected).
5. **Scoped transaction** (`runInScope`, 03 §3.2) wraps the handler.
6. **Audit hook** writes the audit event in the same transaction (02 §2.8).
7. **Error mapper** produces the envelope (2.4).

## 2.4 Errors
Envelope: `{ error: { code, message_key, params, field_errors?, request_id } }`. `code` is a stable SCREAMING_SNAKE string declared by the operation. `message_key` is an ICU message key; the API never returns prose. 4xx for caller errors, 409 for version conflicts and state-machine violations, 422 for business-rule failures, 429 for rate limits (with `Retry-After`), 5xx only for bugs and outages. The form layer maps `field_errors` back to RHF fields (06).

## 2.5 Concurrency and idempotency
- Mutating operations on editable entities take `expected_version` (integer `version` column bumped on each update); mismatch → 409 `VERSION_CONFLICT` with the server's current state.
- Operations marked `idempotent` require an `Idempotency-Key` header; the key and response are stored for 24 h (Postgres table, unique on firm + key + operation).
- Gap-free numbering (invoice numbers, income-book numbers, invariant I-3) uses a per-series counter row locked `FOR UPDATE` inside the issuing transaction. Never `max()+1`.
- Background jobs are idempotent on a natural key (statement id, line id, month, event id).

## 2.6 Pagination, sorting, filtering (shared by every list)
- **Cursor pagination:** `first` (default 50, max 200), `after` (opaque cursor encoding the sort key tuple + id). Response `{ items, page_info: { end_cursor, has_next }, total? }`. `include_total=true` makes the server return the matching count.
- **Sort:** `sort` is a list of up to 3 `{ field, direction }`, fields from the list's allowlist; the id is always the final tiebreaker.
- **Search:** `search` is a free-text term applied to the list's declared searchable columns (`unaccent` + `pg_trgm`).
- **Filter:** a JSON filter AST (08 §8.4) validated against the list's field allowlist and compiled to parameterized SQL by one shared compiler in `packages/db`. No string concatenation, no per-list hand-written filter code.
- **Aggregates:** a list may declare footer aggregates (`sum`, `count`, `avg`, `min`, `max` on named columns). `include_aggregates=true` returns them for **all rows matching the filter**, not only the loaded page (07 §7.8).
- Every list operation is declared with a `listDefinition` (columns, sortable, filterable fields and operators, searchable columns, aggregates) that the web DataGrid also consumes (the two sides share one definition from `packages/contracts`).

## 2.7 Money, numbers, dates
- **Money:** `MoneyString` = `/^-?\d{1,12}\.\d{2}$/` plus an ISO currency code in contracts. Rates and percentages are decimal strings with their own scale. Postgres `numeric(14,2)` for amounts, `numeric(18,8)` for FX and rates.
- `packages/domain/money` wraps `decimal.js` (precision 28, rounding `ROUND_HALF_UP`), exposes `add`, `sub`, `mul`, `pct`, `round2`, `convert(fx)`, and is the only place arithmetic on money happens. ESLint bans `number` arithmetic on fields typed `MoneyString` and the `+`/`*` operators on `Decimal`-typed values outside the module.
- **Dates:** business dates are `date` (no time) and travel as `YYYY-MM-DD`; timestamps are UTC `timestamptz` and travel as ISO 8601. "Today", month boundaries, quota periods and deadlines are computed in `Europe/Sarajevo` through one `clock` service (injectable, so tests fix time). No `new Date()` outside it.
- Working-day shifts use the holiday calendar from config (business Q-RS-06).

## 2.8 Audit
- Append-only `audit_event` (business 23.3): `at, firm_id, sp_id, actor_type, actor_id, action, entity, entity_id, before, after, source (ui|api|automation|import|system|mcp), request_id`.
- Written by the audit hook in the same transaction as the change; repositories expose no update/delete on it, and the database role has `INSERT, SELECT` only (03 §3.6).
- Automatic decisions (matching) write `source = automation` with the evidence id.

## 2.9 Configuration catalogue (no platform admin UI in the MVP)
- Business slice 02's `config_value (key, jurisdiction, value, valid_from, valid_to)` is read through a `ConfigService` with an in-memory cache (invalidated by a Redis pub/sub message) and an `asOf(date)` lookup, because rules are applied for the period of the transaction, not "now".
- Source of truth for platform data is **versioned seed files** in `packages/db/seed/`: `config/*.json`, `activity-codes.csv`, `holidays.json`, `municipalities.json`, `credit-packs.json`, `plans.json`. A migration or `pnpm db:seed:config` upserts them idempotently; each file carries a `version` and a changelog entry.
- The accountant sign-off of RS rules (business Q-RS-05) is a pull request that edits the seed files, reviewed by the accountant. Export/import between environments is the same files; there is no runtime editing.
- Every config read records which `valid_from` row applied, so a generated obligation can show "calculated with rule set X".

## 2.10 Rate limiting and abuse
Fastify rate limit plugin backed by Redis: per IP and per user on auth endpoints, per firm on expensive operations (statement upload, OCR, email run, AI matching). Limits are config. VorxOS job creation uses a global token bucket (10/min, business 11.1) in the queue, not an HTTP limit.

## 2.11 Naming and style
- Files kebab-case, one exported class per file for Nest providers, `*.operation.ts`, `*.service.ts`, `*.repository.ts`, `*.policy.ts`.
- Operation names `resource.verb` (`invoices.issue`, `statements.upload`). Events `resource.past_tense` (`invoice.issued`).
- Database tables snake_case singular (`bank_statement`), columns snake_case, enums as Postgres enums or `text` + check constraint (prefer check constraints so adding a value is a simple migration).
