# 05 · Async processing and integrations

## 5.1 BullMQ on Redis
Queues (each with per-firm concurrency groups so one firm cannot starve others):
| Queue | Work | Notes |
|---|---|---|
| `upload` | virus-scan hook, type sniff, page count, thumbnails | `UploadScanner` default no-op returns CLEAN (business 23.1) |
| `vorxos` | create provider jobs, poll or receive webhook, import results | Token bucket **10 job creations/min platform-wide**; queue position visible in UI |
| `matching` | deterministic matching, then AI for the remainder | Per statement; AI step async, progress via SSE |
| `obligations` | monthly generation, recalculation after book changes | Idempotent on `(sp_id, period, kind)` |
| `email` | obligations run, invoice sends, reminders, notifications | Resend; 100 SPs < 5 min |
| `pdf` | invoice, slips, forms, exports | CPU-bound, small concurrency |
| `export` | SP ZIP export, data download | |
| `fx` | CBBH rate import at 08:00 and 12:00 Europe/Sarajevo | Repeatable job; missing rate → review items, not wrong numbers |
| `billing` | Stripe sync, credit grants on the 1st | |
| `maintenance` | retention report, audit hash check, outbox cleanup | |
- Jobs are idempotent, retried with exponential backoff and a dead-letter state; a failed-job alert goes to Sentry. Job payloads carry `firm_id`, `sp_id`, `request_id`, `trace_id` and never personal data beyond ids.
- Schedules use BullMQ repeatable jobs with explicit `tz: 'Europe/Sarajevo'`, registered idempotently at worker boot.

## 5.2 Transactional outbox
Every state change inserts its `domain_event` row in the same transaction. The relay in `worker` reads with `FOR UPDATE SKIP LOCKED`, fans out to BullMQ queues and Redis pub/sub (for SSE), and marks the row sent. Consumers are idempotent on `event.id`. No `queue.add` from request handlers for domain events.
Examples: `statement.imported → matching`, `invoice.paid → income-book, notifications`, `resolution.confirmed → rule learning`, `month.closed → obligations`.

## 5.3 Live progress: Server-Sent Events
- `GET /events` (infrastructure route, not an operation): one stream per browser session, authenticated by the session cookie, scoped to the active firm (and SP for sp_user).
- Redis pub/sub channels `firm:{id}` (and `sp:{id}`) carry small messages: `{ type, entity, id, status, progress?, version }`. The server filters by what the actor may see.
- The web client maps messages to **TanStack Query invalidation** (by entity tag) and to the job tracker and toasts; payloads never carry business data. `Last-Event-ID` resume with a short Redis stream buffer; on resume failure the client refetches. Fallback: polling at 5 s when the stream is down.
- Heartbeat every 25 s (Railway proxy idle timeout).

## 5.4 Upload path (decided)
```
Browser ──presigned PUT──▶ R2 (our copy of record, scan_status = PENDING)
   │ POST /sp/:id/statements (file keys, idempotency key)
   ▼
api creates statement + provider_upload_log rows ──▶ `upload` queue (sniff, scan hook, page count)
   ▼
`vorxos` queue (rate-limited) ──▶ VorxOS: create job with the file (multipart)
   ▼
webhook or poll ──▶ import lines, warnings ──▶ outbox `statement.imported`
```
- Type sniffing by magic bytes (`file-type`), not extension. Max sizes from config (`stmt.max_file_mb`, `ocr.max_file_mb`). Presigned URLs expire ≤ 15 min; download URLs ≤ 1 h.
- Duplicate detection by content SHA-256 before spending credits (business 09 AC-9.5).
- Credits/quotas are reserved when the user confirms (ledger rows), refunded on provider failure (business 09).
- VorxOS client lives in `apps/api/src/statements/adapters/vorxos` behind a `DocumentParser` port; `contract.ts` there is the only place that knows its wire format (checked against the `vorxos-services` code on 2026-12-22: `GET /v1/jobs/{id}` has no documents, they come from `/v1/jobs/{id}/results`); the response is normalized to our statement/lines model, never stored raw as the model.

- **Deleting a statement** (business 11.10): the request reverses the effects, deletes the lines and marks the statement `DELETED`; when it was the last of its file, `statement_upload.status = DELETED` frees the content hash. `StatementPurger` (job `statements.purge`, after each deletion and every minute) then calls `DocumentParser.deleteStatements` (VorxOS `DELETE /v1/jobs/{id}?purge=true`, or `DELETE /v1/documents/{id}` for one statement of an email's job), deletes the file and removes the rows. The `DELETED` rows are the durable queue; a 404 from VorxOS counts as deleted.

**Duplicate check before booking (2026-12-22).** `StatementDuplicates` port (`openPairs`, `dismiss`) with a VorxOS adapter (`GET /v1/statement-duplicates?status=open`, `POST …/{id}/dismiss`) and a fake. `StatementDuplicateGuard` runs at the end of every `statements.tick`: one call for all statements that wait, outside transactions, then one transaction per SP that writes the result and books what is clear. State is on `statement`: `provider_document_id`, `duplicate_check` (`PENDING`, `CLEAR`, `OPEN`; null = imported earlier, never asked by itself), `duplicate_checked_at`, `duplicate_of`, `counted_with`. VorxOS writes the pairs in the transaction that finishes a document, so they exist when the job is terminal.

## 5.5 Matching engine and the AI port
- `packages/domain/matching` is a **pure deterministic scorer** (business 12.1-12.3): inputs are the line, candidates and rules; output is a resolution proposal with a confidence band and evidence. No I/O.
- The `matching` module orchestrates: candidate retrieval (SQL), deterministic scoring, rule application, then **AI only for the remainder** (business 12.4).
- **`MatchingAi` port** (`classify(lines, context) → proposals`) with the Anthropic adapter (`@anthropic-ai/sdk`): minimal fields only (business 12.4.6), structured output validated by Zod, IDs in the response validated to exist in the same SP/firm (invariant I-6), a cheap model for bulk classification and a stronger one for ambiguous cases (model ids in config), timeouts and retries, per-call `ai_call_log` (tokens, cost, latency), firm feature flag, zero training use.
- Because matching may later move into VorxOS, **the whole engine sits behind a `MatchingEngine` port** (`match(statementId) → resolutions`). The in-house implementation is the default adapter; a `VorxosMatchingEngine` adapter can replace it without touching resolutions, review queue, learning or the income book.
- **Public revenue payments (business 12.3.2) are split so VorxOS can take either half later.** Reading: `ParsedLine` carries optional `revenue_code`, `tax_period_from`, `tax_period_to`; the VorxOS contract accepts them as nullable row fields today, and at import the app fills whatever is missing from the text (`readPaymentFacts` in `packages/domain/public-revenue`). Matching: the scorer works on a generic list of **expected payments** (`ExpectedPayment`: id, kind, period, amount, open, claimable), built by `MatchingRepository.expectedPayments` from `tax_obligation`, and answers with obligation allocations. A `VorxosMatchingEngine` would receive the same list and return the same allocations; effects (payment, expense, overview row, undo) stay in the app.
- Never let the AI write to the database: it returns proposals, the service validates and applies them under the same rules as a human decision.

## 5.6 Email
- `packages/email`: `EmailTransport` port `send(message) → { provider, provider_message_id }` + normalized webhook mapper (delivered, bounced, complained). **Resend** adapter at launch; the router picks a transport per stream (`auth`, `billing`, `notifications`, `obligations`, `invoices`) with ordered failover.
- Templates: **React Email** components, same message catalogs and formatters as the app (figures typeface with web-safe fallback). User-editable text (invoice message, reminder) is plain text with `{{placeholder}}` interpolation from a closed allowlist, escaped; no template language.
- Attachments up to the provider limit (PDF ≤ 5 MB for invoices; the obligations package is a few small PDFs). Suppression list and per-SP send logs in Postgres; bounces surface on the invoice/obligation timeline.
- The 100-SP obligations run: a parent job fans out one `email` job per SP (preview first, business 08), progress by SSE, per-SP result recorded, retry of failures only.

## 5.7 PDF and XML
- `packages/pdf`: React components rendered by `@react-pdf/renderer` in the `pdf` queue. Fonts (Inter, JetBrains Mono) are embedded; text is selectable and searchable (business AC-17.2.3); target < 300 KB per page.
- One renderer for preview, download and email attachment, so they never differ. Templates take already-formatted view models (formatting done by `packages/domain` format functions with the document's own locale, business Q-DS-02).
- Official forms (1002, 1007, 1011, annual return, payment slips) are laid out to the official form; layouts and field names are fetched at build time from the authority's specification and frozen in `packages/pdf/forms/<form>/<version>`. A golden-file test renders each form from fixed input and compares text positions and values.
- XML via `fast-xml-builder`, validated with `fast-xml-validator` against the authority's schema before it is offered for download.
- Generated documents are stored in R2 with a content hash and a version (business `generated_document`); regenerating after a data change creates a new version, never overwrites.

## 5.8 Storage (R2)
- Buckets: `{env}-documents` (private). Key `{firm}/{sp}/{kind}/{yyyy-mm}/{uuid}.{ext}`. No public access; all reads via signed URLs minted after an authorization check.
- Lifecycle: no expiry before `retention.years`; versioning on; deletion only through the documented account-deletion flow or when a user deletes the statement (5.4).
- A `Storage` port (`put`, `signGet`, `signPut`, `head`, `delete`) with an R2 adapter and an in-memory adapter for tests.

## 5.9 Billing
- Stripe Billing: product "per active SP per month" with usage reported by a scheduled job from our active-SP count (entitlements and allowances evaluated from our tables, never from Stripe on the request path). Customer Portal for card management. Bank-transfer path: platform issues a PDF invoice and marks it paid manually (business 19.4). Webhook handler is idempotent and updates `subscription`.
- Trial (14 days, ≤ 3 SPs, no card), allowance grants on the 1st (Europe/Sarajevo), credit ledger per firm: all in `billing` module with pure rules in `packages/domain/billing`.

## 5.10 FX
`fx` job fetches CBBH middle rates, stores `fx_rate(date, currency, middle)`, and the domain layer converts with the rate of the document date (business 02.8). A missing rate creates a review item and blocks only the affected conversion.

## 5.11 Ports summary
`Storage`, `EmailTransport`, `DocumentParser` (VorxOS), `MatchingEngine`, `MatchingAi`, `UploadScanner`, `SecretVault`, `Clock`, `BillingProvider`, `FxSource`. Each has a real adapter and an in-memory/fake adapter; services depend only on the port. Vendors change by writing an adapter, not by editing services.
