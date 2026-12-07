# 03 · Database and tenancy

## 3.1 Drizzle conventions
- Schema in `packages/db/src/schema/<area>.ts`; migrations by `drizzle-kit generate`, reviewed and committed, never edited after merge. Raw SQL (RLS, partial indexes, triggers, CTEs) goes through Drizzle's `sql` tag in a custom migration.
- **Standard columns** (helper `standardColumns()`): `id uuid` (UUIDv7, generated in the app for index locality), `created_at`, `created_by`, `updated_at`, `updated_by`, `version int`, `deleted_at` (only where business spec says soft delete).
- **Tenant columns:** firm-level tables use `firmId()`; SP-owned tables use `spOwned()` which adds `firm_id` and `sp_id` (both NOT NULL, FK) and a composite FK `(sp_id, firm_id) → sp(id, firm_id)` so a child can never point at an SP of another firm (invariant I-7 by construction).
- Money `numeric(14,2)` + `currency char(3)`; rates `numeric(18,8)`. Enums as `text` + `CHECK`.
- Indexes: every FK, every `(firm_id, sp_id, …)` list path, partial indexes for "open" states (e.g. unresolved review items), `gin_trgm_ops` for searchable text.
- Expand/contract for destructive changes (add → backfill → switch → drop in a later release). CI migration check rejects a destructive statement without it.

## 3.2 Scoped transactions (the only way to touch the database)
```ts
db.runInScope({ firmId, spId?, actor }, async (tx) => { … })
```
- Opens a transaction and executes `SET LOCAL app.firm_id = …`, `SET LOCAL app.sp_id = …` (only for sp_user sessions or SP-scoped system jobs that choose to narrow), `SET LOCAL app.actor_id/actor_type`. Session-level `SET` is forbidden.
- The exported `db` object throws when used outside `runInScope` or `runCrossFirm`. App code never creates a pool or imports `pg`.
- `runCrossFirm` (platform jobs: FX import, config seeding, billing aggregation, scheduled monthly generation that fans out per firm) uses a separate DB role with `BYPASSRLS`, is greppable, and each use is listed in a code-owned allowlist test.
- Connection pooling: Railway's pooled endpoint or PgBouncer in **transaction** mode; `SET LOCAL` makes this safe.

## 3.3 Roles
| DB role | Used by | Rights |
|---|---|---|
| `app_owner` | migrations only | owns tables, DDL |
| `app_user` | api, worker (normal path) | DML on tables, **no BYPASSRLS**, not the table owner so RLS applies |
| `app_system` | `runCrossFirm` | DML + BYPASSRLS, used by a handful of audited jobs |
| `app_readonly` | MCP read-only tools and reporting | `SELECT` only, RLS applies |
Audit table: `app_user` gets `INSERT, SELECT` only.

## 3.4 RLS policy template
Every SP-owned table:
```sql
ALTER TABLE invoice ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice FORCE ROW LEVEL SECURITY;
CREATE POLICY firm_isolation ON invoice
  USING (firm_id = current_setting('app.firm_id', true)::uuid);
CREATE POLICY sp_restriction ON invoice AS RESTRICTIVE
  USING (current_setting('app.sp_id', true) IS NULL
         OR current_setting('app.sp_id', true) = ''
         OR sp_id = current_setting('app.sp_id', true)::uuid);
```
- `firm_isolation` is the permissive firm layer. `sp_restriction` is a **restrictive** second layer that only bites when `app.sp_id` is set (sp_user sessions).
- Firm-level tables (`firm_member`, `firm_bank_account`, `expense_category` firm rows, `credit_ledger`, `subscription`) have only the firm policy. Global reference tables (`config_value`, `activity_code`, `municipality`, `fx_rate`, `merchant`) are readable by all roles, writable by `app_system` only.
- **ACCOUNTANT assignment is not RLS**: it is a permission-layer rule (a join on `sp_assignment`) evaluated by the scope resolver (02 §2.3). Rationale: assignments change often and are a UX rule, while firm and sp isolation are the security boundary.
- **Catalog test** (runs in CI against Testcontainers Postgres): every table with `firm_id` has RLS enabled, forced, and both policies; every table with `sp_id` has the composite FK. A new table without them fails the build.
- **Isolation tests**: for each SP-owned table, a test inserts rows for two firms and two SPs and proves a firm-A session sees none of firm B, and an sp_user session sees only its own SP.

## 3.5 Soft delete and retention
- Business entities with dependent booked data are archived, never hard-deleted (invariant I-5). Soft delete = `deleted_at`; repositories filter it by default (`withDeleted()` is explicit).
- Retention `retention.years = 10` for books and source documents; a scheduled job reports (does not auto-delete) rows past retention. Account deletion (business 19.6) is a documented flow, not a cascade.

## 3.6 Audit table protection
`audit_event` is partitioned monthly by `at`, `app_user` has no `UPDATE/DELETE`, and a trigger rejects them for every role except a retention job role. A nightly job verifies a hash chain (each row stores `prev_hash`) to detect tampering.

## 3.7 Encryption of personal data
- JMBG, private addresses and similar fields: **application-level AES-256-GCM** column encryption via `SecretVault` (key from env now, KMS adapter later), stored as `bytea` with a key id for rotation, plus a **blind index** (HMAC-SHA-256 of the normalized value) in a second column when equality search is needed.
- API returns masked values (`••••••••••123`) by default; a `reveal` operation returns the clear value and writes an audit event.
- Files in R2 are encrypted at rest by the provider; object keys never contain personal data (`{firm}/{sp}/{kind}/{yyyy-mm}/{uuid}`).

## 3.8 Search
- Activity-code type-ahead (< 100 ms): in-memory trie or `pg_trgm` + `unaccent` over ≈ thousands of rows, served from a materialized `activity_code_search` view, cached in the API process.
- Customers, invoices, expenses, statement lines: per-list `search` over declared columns with `unaccent(lower(col)) ILIKE` + trigram GIN indexes; Bosnian characters (č ć đ š ž) fold to ASCII for matching.
- No external search engine.

## 3.9 Reference data
Seeds (`packages/db/seed`) are idempotent upserts keyed by natural keys, versioned, and run on deploy by a one-off Railway release command. Test fixtures use a separate seed (`seed:dev`) with two firms, several SPs and statements to exercise isolation.

## 3.10 Scale targets (business 23.4)
50 firms, 2,000 SPs, 1M statement lines per year. Partition `statement_line` and `audit_event` by month once rows exceed ~20M; all list queries are keyed `(firm_id, sp_id, …)` first so partition pruning and index use stay predictable.
