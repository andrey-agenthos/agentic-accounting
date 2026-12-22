# 12 · Email import through VorxOS

**Business rules:** [business 25](../business-spec/25-email-import.md). This file says how it is built and what VorxOS must add.

## 12.1 Decision: VorxOS receives, the app consumes
| Piece | Owner | Why |
|---|---|---|
| Inbound domain, MX, provider webhook, raw message handling | **VorxOS** | Built in VorxOS R22 (`apps/api/src/email-intake`, `apps/worker/src/email-intake`, merged to `main`), behind an `InboundEmailProvider` port. |
| Approved + proven sender check (DMARC / aligned DKIM), hold / discard, limits, auto-pause | **VorxOS** | R22 §6, §11. Same rules as business 25.3-25.4. |
| File checks, ClamAV, repeat detection | **VorxOS** | R22 §7. |
| Parsing (statements, invoices, bills) | **VorxOS** | It is already our parser (business 11.1, 09). Parsing happens where the file lands, so there is no second upload. |
| First SP attribution (account number, tax id) | **VorxOS** | R21 §3.1 (client companies with accounts and tax ids, "No client"). |
| Firms, SPs, senders UI, held / unassigned screens, bookkeeping, credits ledger, copy of record | **The app** | The app's users never sign in to VorxOS. |

Rejected alternatives:
- **Build intake in the app** (own Cloudflare Email Routing or Resend inbound, own ClamAV, own DMARC check). This duplicates R22, a second DNS domain and a second scanner, and the app would upload every file to VorxOS anyway.
- **A mailbox (Zoho Mail Lite with aliases or a catch-all, IMAP polling).** Polling instead of push, alias caps, a credential to keep, a mailbox to clean, no DMARC verdict in a usable form. An address is a database row; no mailbox is needed.

## 12.2 Mapping between the two systems
The app keeps using **one VorxOS account and one platform API key** (business 11.1). Inside it:

| App | VorxOS | Created |
|---|---|---|
| firm | **client group** (new, V-1) with one group inbox (the firm address) | At firm registration, by the `vorxos-sync` job |
| SP | client company in that group (name, JIB as tax id, notes = app SP id) | At SP onboarding |
| SP bank account (business 11.7) | client company account (`account_key`, currencies) | On every create / edit / deactivate |
| verified sender (business 25.3) | `email_senders` row on the group inbox, optionally bound to a client company (V-3) | From the app's settings screen |
| firm block list | sender rule of kind `BLOCK` (V-9) | Same |

- `vorxos_link(firm_id, entity_type, entity_id, vorxos_id, synced_at, sync_error)`, firm-scoped with RLS. Every sync is an outbox event (`sp.created`, `sp.bank_account.changed`, `firm.created`, `email_sender.changed`) consumed by a `vorxos-sync` queue job, idempotent on the app entity id (VorxOS create calls carry an idempotency key `app:{entity}:{id}`).
- A sync failure never blocks the user's action. It retries with backoff, shows a small "Sinhronizacija u toku" marker on the SP's bank accounts card, and alerts Sentry after the last retry. While an account is not synced, its statements simply fall to Unassigned, which is the safe outcome.
- A nightly `vorxos-reconcile` job compares SPs and accounts on both sides per firm and repairs drift.

## 12.3 Flow
```
sender ──SMTP──▶ VorxOS inbound (in.<domain>)
                   │ R22: address → group inbox · sender approved+proven · files · ClamAV
                   ├─ held ───────────────▶ webhook EMAIL_HELD ──▶ app mirror: Na čekanju
                   ▼
                 VorxOS job (one per email) → classify → extract → R21 assign within the group
                   │
                   ▼ webhook DOCUMENT_COMPLETED { group, client_company|null, kind, source: email{message_id, from, received_at} }
app api /webhooks/vorxos (signature, dedupe on event id) ──▶ outbox `vorxos.document_ready`
                   ▼ worker `vorxos` queue
  1 ownership: group ↔ firm via vorxos_link; client_company ↔ SP of that firm (else treat as unassigned)
  2 download the original file (signed URL) ──▶ R2 copy of record, sha256, sniff
  3 provider_upload_log row (sp_id or null, document id, source EMAIL)
  4 credits ledger: SCAN (source EMAIL) / statement quota unit, refund on FAILED (business 9.2, 11.3)
  5 create: statement (business 11) | invoice/bill "Za potvrdu" (business 25.5 R-25.5.4) | inbound_document UNASSIGNED
  6 outbox `email_document.imported` → notifications, SSE
```
- Manual assignment (business 25.5a) calls VorxOS: set the document's client company (V-5), and for statements add the account to that client company (R21 `/client-companies/:id/accounts`). Then the app runs step 5 for the chosen SP.
- When an SP gets a bank account or JIB, VorxOS's R21 backfill re-assigns open "No client" documents. It must emit `DOCUMENT_CLIENT_CHANGED` (V-6) so the app moves the matching `inbound_document` rows out of Unassigned.

## 12.4 App data
| Table | Columns | Notes |
|---|---|---|
| `email_message` | id, firm_id, vorxos_message_id (unique), from_address, from_domain, subject (≤ 200), received_at, status (`HELD`, `IMPORTED`, `REJECTED`, `DECLINED`, `EXPIRED`), reason, attachments jsonb (`filename, size, outcome`), decided_by, decided_at, expires_at | Mirror of the VorxOS row for lists, filters and RLS. Deleted at `email.log_retention_days`. |
| `inbound_document` | id, firm_id, sp_id (nullable), email_message_id, vorxos_document_id, kind (`STATEMENT`, `ISSUED_INVOICE`, `SUPPLIER_BILL`, `OTHER`), status (`PROCESSING`, `AWAITING_SCAN`, `UNASSIGNED`, `IMPORTED`, `DISMISSED`, `FAILED`), read_summary jsonb (account, bank, period / party, number, total), unassigned_reason, target_type, target_id, r2_key, sha256 | Firm-owned. `sp_id` is null while unassigned, so this table is an explicit exception in the "every SP-owned table has `sp_id NOT NULL`" catalog test; RLS hides rows with `sp_id IS NULL` from `sp_user` sessions. |
| `email_sender` | id, firm_id, kind (`EMAIL`, `DOMAIN`, `BLOCK`), value, sp_id (nullable), vorxos_sender_id, created_by, created_at | The app is the source of truth; VorxOS gets a copy. |
- Statements, invoices and bills get `source_channel` (`UPLOAD`, `EMAIL`, `MANUAL`) and `inbound_document_id` for the history line.

## 12.5 Operations (contracts registry)
`emailIntake.getAddress`, `emailIntake.replaceAddress` (OWNER), `emailIntake.setAutoScan` (OWNER), `emailIntake.pause|resume` (OWNER), `emailSenders.list|add|remove`, `emailMessages.list` (list definition, filters), `emailMessages.approveOnce|approveAndAdd|decline|declineAndBlock|importNow`, `inboundDocuments.list`, `inboundDocuments.assign` (SP id, `saveJib`), `inboundDocuments.dismiss`, `inboundDocuments.scan` (auto-scan off; same confirmation as 09). Built so far (fake provider behind the `EMAIL_INTAKE_PROVIDER` port; the held-mail operations are described after this list): `emailIntake.get|update|setAlias`, `emailSenders.add|remove` and `emailMessages.list|waiting|approveOnce|approveAndAdd|decline|declineAndBlock` (`/firm/email-intake`, `/firm/email-senders`, `/firm/email-messages`), permissions `email_intake:read|manage`, `email_senders:manage`, `email_messages:read|decide` (OWNER and ACCOUNTANT); tables `email_intake` (one row per firm: unique `alias`, auto-scan, paused, `sync_state`), `email_sender` and `email_message`. `get` returns the whole screen (state `NOT_READY|WAITING|ACTIVE|PAUSED`, what is missing, senders). Each one writes to the app and calls VorxOS in the same job flow (outbox → `vorxos-sync`). The UI shows the optimistic state and reverts on failure.

**Held mail (built).** `POST /api/webhooks/vorxos/email` takes the events `EMAIL_HELD`, `EMAIL_IMPORTED`, `EMAIL_REJECTED` and `EMAIL_DISCARDED` (same `X-Vorxos-Signature` as the job webhook, `VORXOS_WEBHOOK_SECRET`; without the secret it answers 503). The payload the app asks VorxOS for is `{ id, type, inbox_address, message: { id, from, subject, received_at, reason, attachments: [{ filename, size, outcome }] } }` (`apps/api/src/email-intake/email-events.ts`). The inbox address names the firm (its alias); an unknown address answers 200 and is dropped. The handler writes `email_message` inside the firm's scope, keyed by `vorxos_message_id` (a replay changes nothing; only a `HELD` row, or a `DECLINED` one that keeps its files, can move on), sets `email_intake.last_received_at`, and for a held message emits the `email_held` notification (one per firm per hour). `reason` is a code the screen shows as `email_messages.reason.<CODE>`.
- **Declined mail can be undone (2026-12-22).** `decline` does not call the provider: it sets `DECLINED` with `expires_at = min(now + 7 days, the held expiry)`. While `expires_at` is in the future, `approveOnce|approveAndAdd` accept the row. `EmailMessagesService.purgeDeclined` (every 5 minutes, with the other email background work) then declines it at VorxOS, which deletes the files, and clears `expires_at`; a refusal is retried on the next pass, and VorxOS drops undecided mail itself after 30 days. So on a `DECLINED` row `expires_at` null means the files are gone. Until then VorxOS still counts the message among its 50 held per inbox. `EMAIL_DISCARDED` or `EMAIL_REJECTED` for such a row clears `expires_at`; `EMAIL_IMPORTED` moves it to `IMPORTED`. Approving mail VorxOS already threw away is a 409 (`FILES_GONE`), never a false `IMPORTED`.
- `approveOnce`, `approveAndAdd` (body `{ kind: EMAIL|DOMAIN, sp_id? }`) and `decline|declineAndBlock` work only on a `HELD` row (else 409; approving also on a declined one that keeps its files), and all but `decline` call the provider first (`EmailIntakeProvider.decide`; a refusal is `EMAIL_FAILED` and nothing changes here), then add the sender rule (`approveAndAdd` the address or, unless public, the domain, bound to an SP the accountant is assigned to; `declineAndBlock` a `BLOCK` rule on the address, skipped when an equal rule exists), set the status (`IMPORTED` or `DECLINED`, the original reason is kept) and write audit entries `email_message.approved|declined` and `email_sender.added`. The status is set at once; the provider's later `EMAIL_IMPORTED` for the same id is a no-op. Adding or removing a sender on the settings screen also calls `EmailIntakeProvider.syncSender`, best effort.
- Screen: `/email-inbox` (OWNER and ACCOUNTANT), status tabs on the `status` field (the held ones are `?tab=HELD`), a message opens as `?item=` with the four actions (declined mail: the two approvals while its files are kept, then "Dodaj pošiljaoca" unless the sender is already listed or blocked); Settings → Email uvoz links to it (no left-nav entry; the "Waiting for you" hub mounts `emailMessagesListDef` as its **Pošta** tab, 13.5); the overview notice counts held messages (`email_messages.waiting`). The Unassigned and Blocked tabs of business 25.9 come with the documents slice.
- Not built yet: the 30-day `EXPIRED` job, the `email.max_held` cap (VorxOS enforces it and sends `EMAIL_DISCARDED` with reason `TOO_MANY_WAITING`), `importNow`, and moving the provider calls into the `vorxos-sync` job.
- **What VorxOS must add for the real adapter:** an endpoint to approve and one to decline a held message with the integrator key (V-2; today only the website user can), the `EMAIL_*` webhook payload above (V-4), the `BLOCK` rule kind (V-9) and a sender-rule endpoint on the group inbox (V-3). Until then the fake provider says yes.

## 12.5a The real VorxOS connection (built 2026-12-21)
The provider follows the parser: with `PARSER_DRIVER=vorxos` (same client, base URL and key) the module uses `VorxosEmailIntakeProvider` (`apps/api/src/email-intake/vorxos-email-intake.provider.ts`); otherwise the fake in development and tests, and `UnconfiguredEmailIntakeProvider` (every call fails as `NOT_CONFIGURED`) in production. The VorxOS key needs the scopes `EMAIL_INTAKE_READ`, `EMAIL_INTAKE_WRITE` and `JOBS_WRITE`.

- **Firm address.** The firm's client group is found by `external_ref = firm id` or created (`Idempotency-Key: app:firm:{id}`); the inbox is created in it with the firm's alias as `local_part` (V-11), `unknown_sender_policy = HOLD`, no senders, key `app:email_intake:{firm}:{alias}`. A changed alias goes through `POST /v1/email-inboxes/:id/replace-address { local_part }`. `email_intake` keeps `vorxos_group_id`, `vorxos_inbox_id` and the `address` VorxOS gave back (its domain is what the screen shows; `EMAIL_INBOUND_DOMAIN` only until the first sync). Pause and resume `PATCH` the inbox status. A newly made inbox gets the firm's verified senders and its pause straight away. Firms whose address is not at VorxOS yet (new, failed, or from before the connection, which the stand-in marked synced) are provisioned by a background pass soon after start and every 5 minutes, and on any read of the settings screen. Senders are pushed (`POST`/`DELETE …/senders`); `BLOCK` rules stay in the app (V-9 not built), which declines held mail from a blocked address or domain itself as soon as it arrives.
- **Choosing the alias.** Local parts are unique across all of VorxOS (every customer shares the inbound domain), so the app checks two places. `email_intake.check_alias` (`POST /firm/email-intake/alias-check`, OWNER, read-only) answers `{ alias, address, available, current, reason: INVALID|RESERVED|TAKEN|null, suggestions[] }` in this order: format and the reserved list, the firm's own alias, another firm of the app, then VorxOS `GET /v1/email-inboxes/address-availability?local_part=`. Suggestions are VorxOS's free ones first, then `alias-2`, `alias-3`… each checked in both places (at most three). The settings dialog and the wizard check while the owner types (debounced) and show the suggestions as buttons. Saving checks again: a name taken in the meantime is `VALIDATION_FAILED` on `alias` (`email_intake.err_alias_taken`) with `params.suggestions`, and nothing changes. A new firm whose generated alias is taken at VorxOS takes the first free suggestion.
- **Events.** The webhook reads VorxOS's own envelope `{ id, type, data: { email_message: { id, inbox_id, from, subject, received_at, attachments }, client_group, reason?, job_id? } }` (the older flat shape still parses) and finds the firm by `inbox_id` (or by the address). `EMAIL_*` events sent to the main `/api/webhooks/vorxos` URL are handed to the same handler. `job_id` on `EMAIL_IMPORTED` is stored on the message (`vorxos_job_id`, `import_state = PROCESSING`).
- **Reasons.** VorxOS's codes are kept as they are, except `SENDER_NOT_APPROVED` → `UNVERIFIED_SENDER`, `SENDER_NOT_PROVEN` → `NOT_PROVEN`, `IMPORT_FAILED` → `PROVIDER_ERROR`; an unknown code is `OTHER` and logged (`reasonOf` in `email-events.ts`).
- **Reading again.** `EmailStatementImporter.requeue()` (soon after start, then every 5 minutes) puts back to `PROCESSING` messages that ended `NO_STATEMENT` or `FAILED` with an older `import_note.reader` than the code's `READER` (raise it when a fix makes results readable), and `UNASSIGNED` ones whose account now belongs to exactly one SP. Asking the client to resend would not work: VorxOS skips a file it got on the same address in the last 30 days.
- **Statements from email.** `EmailStatementImporter` (same switch as the statement worker; `tick()` in tests) reads each `PROCESSING` message's job (`DocumentParser.getEmailJob`). Each statement goes to the SP the sender rule names (an `EMAIL` rule before a `DOMAIN` rule), else to the one SP of the firm whose active bank account has that account number or IBAN. One `statement_upload` per SP (`source = EMAIL`, `email_message_id`, `provider_job_id`, no stored file) and the usual import and matching. The message gets `import_state` `IMPORTED`, `UNASSIGNED` (account numbers in `import_note.unmatched_accounts`; nothing is imported), `NO_STATEMENT` (VorxOS read the files and none is a bank statement) or `FAILED` with `import_note.reason` (also after three days without a result), shown in the message dialog and, when nothing was imported, as the list's reason. A bank statement VorxOS read but the app cannot use is `FAILED` and an error in the log, never `NO_STATEMENT`; files that failed next to imported ones are counted in `failed_documents`. Invoices and bills in the email are only counted (`other_documents`); the Unassigned screen and document import come with the documents slice.

## 12.6 VorxOS changes required
Specified in VorxOS `docs/roadmap/R25-partner-email-intake.md` (plan, 2026-12-07): data model, API, assignment SQL, tests and releases. The SP app can integrate after R25 release A (V-1, V-2, V-4, V-5).

| # | Change | Size |
|---|---|---|
| V-1 | **Client groups.** `client_groups` (tenant-scoped); `client_companies.group_id`; uniqueness of `account_key` and tax id **per group**, not per tenant; R21 assignment searches only the group of the inbox or job; one group-level inbox ("no client, work it out") per group, in place of today's one per account; "No client" lists filterable by group. | M |
| V-2 | Email intake and client endpoints usable with an **integrator API key** (today only a person signed in to the VorxOS website can use `email-inboxes` and `email-messages`; the SP app's API key is refused), documented in OpenAPI. | S |
| V-3 | `email_senders.client_company_id` (nullable). When it is set, it is the first assignment rule, ahead of R21 §3.1 step 2. | S |
| V-4 | Webhook events `EMAIL_HELD`, `EMAIL_IMPORTED`, `EMAIL_REJECTED`, `EMAIL_DISCARDED`, `DOCUMENT_CLIENT_CHANGED`; `DOCUMENT_*` and `JOB_*` payloads carry `client_group`, `client_company | null`, `source: { kind: 'email', email_message_id, from, received_at }`. Endpoints are not scoped by group; the payload carries it (R25-D5). | S |
| V-5 | Set or clear a document's client company through the API (manual assignment), emitting `DOCUMENT_CLIENT_CHANGED`. | S |
| V-6 | R21 backfill emits `DOCUMENT_CLIENT_CHANGED` for every document it re-assigns. | XS |
| V-7 | Inbox setting `extract: ALL | STATEMENTS_ONLY`. With `STATEMENTS_ONLY`, invoices are stored and classified but not extracted (no credits) until `POST /documents/:id/extract`. | S |
| V-8 | Retention per group: email-sourced files and documents are deleted `email_retention_days` (default 90) after receipt; held files after 30 days (exists). | S |
| V-9 | Sender rule kind `BLOCK` (today "Block" only marks one message). | XS |
| V-11 | **Chosen address.** `local_part` on inbox create and on `replace-address` (lower-case letters, digits and hyphens, 3-32, no `--`; a reserved list; `ADDRESS_TAKEN` with free suggestions when another inbox has it) and `GET /v1/email-inboxes/address-availability?local_part=` (`{ available, reason, suggestions }`). The app's firm address is the alias the owner picks (business 25.2). | S |
| V-10 | Optional: a second inbound domain for this partner, so addresses read `…@in.<app-domain>` instead of `in.vorxos.com` (Q-EM-03). | S |

R22 decisions stay as they are (receive-only, body never read, PDF/PNG/JPEG, ClamAV mandatory, owners notified). The app shows the R22 reasons in Bosnian through its own message keys.

## 12.7 Inbound provider and cost (VorxOS side)
- **Now:** Resend inbound (R22 adapter, built). Received mail counts against the Resend quota, so the Resend Pro plan is needed before production (R22 §13). Cost per firm is negligible: a firm with 100 SPs receives roughly 200-400 emails a month.
- **Cheaper later:** a **Cloudflare Email Routing** adapter. A catch-all on the inbound subdomain hands the raw MIME to an Email Worker (25 MiB message limit), which writes it to R2 and calls the R22 webhook. It costs nothing beyond Workers usage and gives full control of retention. It needs VorxOS's own DMARC/DKIM check (`mailauth`), which R22-D14 dropped because Resend reports it.
- **SES** stays outlined in R22 §5.2 (about $0.10 per 1,000 received).
- **Zoho is not used** (12.1).

## 12.8 Testing
- Contract tests for the VorxOS webhook payloads (V-4) with recorded fixtures; `DocumentParser` fake extended with email-sourced documents.
- Integration (Testcontainers): held → approve once / approve and add / decline / block; document with a matching account → statement for the right SP; unknown account → Unassigned → assign → account added and next statement auto-routed; a document carrying another firm's SP JIB stays Unassigned (business AC-25.6); a webhook replay imports once; RLS: an `sp_user` sees no unassigned rows and no other SP's email documents; retention purge.
- Staging release test with real email (business AC-25.1-25.11): verified Gmail sender, unverified sender, spoofed From, EICAR, a 30 MB attachment, the same invoice forwarded twice.
