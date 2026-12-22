# 11 · Bank statements (izvodi): the primary source

> Depends on: 01, 04. Feeds: 12 (matching), 13, 14, 15.
> "Keep as is" from the user's goal: the current upload, parsing (VorxOS), warnings, corrections and duplicate-statement handling are kept. **What changes:** the statement only parses. All matching and booking moves to the internal engine (slice 12). Statements belong to the SP and are handled by the accountant.

## 11.1 Parsing provider
- External provider **VorxOS**. It turns a PDF statement into a structured header and lines. **The new app has its own VorxOS account and API key** (separate from the current app's account). The app uses that one platform key for all firms. (Decided 2026-12-07.)
- The provider is used **only for parsing** (statements here, supplier/customer documents in slice 09). It never decides matches.
- Tenant isolation is our job: provider documents carry no tenant id, so every provider job and document id is recorded in our `provider_upload_log(sp_id, job_id, document_id, created_at, statement_id, imported_at, skip_reason)` and every action checks ownership through it. The account-wide duplicate list is filtered to pairs where all documents belong to the same SP.

## 11.2 Upload
- Who: an accountant or the SP user in the SP's workspace, or (accountant only) in bulk from the firm level ("Učitaj izvode", where the system assigns each file to an SP by the account number in the header; unknown accounts go to an "Unassigned statements" tray where the accountant picks the SP once, and the account is remembered).
- **By email (slice 25):** statements forwarded or sent by the bank to the firm address are parsed by VorxOS and attributed to the SP by account number, with the same Unassigned tray for unknown accounts.
- Formats: PDF only (current). Max files per upload `stmt.max_files` = 10. Max size `stmt.max_file_mb` = 25.
- **Upload path (changed 2026-12-07; the earlier draft uploaded straight to the provider):** the browser uploads the PDF to **our own private storage** (short-lived presigned URL). Our copy is the copy of record (kept `retention.years` unless the statement is deleted, 11.10), and it passes type sniffing, size limits and the `UploadScanner` hook (23.1) before anything else. A server-side worker then creates the provider job (`document_type = BANK_STATEMENT`) from a short-lived signed link to our file, with an idempotency key `{sp_id}:{upload ids}`. The user never sees the difference, except that the queue position (below) is ours.
- Identical content (same file hash) for the same SP is detected before any credit is spent (see AC-9.5). A file whose statements were all deleted does not count: it can be uploaded again (11.10).
- Rate limit: the provider allows `stmt.provider_jobs_per_min` = 10 job creations per minute **for the whole platform**. **New:** the app queues job creation server-side and drains it at the allowed rate. The user sees "U redu za obradu (N ispred)" instead of a 429 error.
- Status polling every `stmt.poll_seconds` = 5 s while any job is QUEUED or PROCESSING. **New:** the queue of parsed-but-not-booked statements is stored server-side (the current app keeps it in browser memory and loses it on reload).
- Provider statuses (kept): job `QUEUED, PROCESSING, COMPLETED, PARTIALLY_FAILED, FAILED, CANCELLED`; document `PENDING, PROCESSING, TRIAGING, COMPLETED, NEEDS_REVIEW, FAILED, SKIPPED, SPLIT`. One PDF may split into several statements (SPLIT container documents are not counted or imported).
- Provider failure reasons shown with Bosnian labels: PAGE_LIMIT_EXCEEDED, FILE_TOO_LARGE, PASSWORD_PROTECTED, FILE_CORRUPTED, UNSUPPORTED_FORMAT, NO_CONTENT, INSUFFICIENT_CREDITS ("Izvodi trenutno nisu dostupni", which also alerts the platform admin).

## 11.3 Quota and cost
- Statements cost provider credits. The quota is per **firm** per calendar month (Europe/Sarajevo), `billing.per_sp.statements_per_month` × active SPs, pooled per firm (19.4; follows from Q-BI-01).
- A parsed document consumes one unit, even if it is deleted later (current behaviour). SPLIT containers do not count. **Change:** a statement deleted within `stmt.refund_window_hours` = 24 h because it was uploaded to the wrong SP is refunded.

## 11.4 Extraction warnings and corrections (keep as is)
- Provider warnings per value: PASS_DISAGREEMENT (and `_EMPTY`), LOW_CONFIDENCE, CITATION_CONFLICT, MISREAD_FIXED, INVALID_IBAN, POSSIBLE_DUPLICATE_ROW, BALANCE_MISMATCH, RUNNING_BALANCE_BREAK, TOTALS_MISMATCH, ROW_COUNT_MISMATCH, AMBIGUOUS_DATE_FORMAT, TRUNCATED_TABLE, DUPLICATE_ROW_MERGED, FIELD_COERCED, WRONG_DOCUMENT_TYPE. Keep the current Bosnian help texts. Each warning names what is wrong and offers: pick an alternative, type another value, "Da, tačno je", "Provjereno, u redu je", or undo.
- Corrections are saved to the provider. Then the statement is "marked as checked" (COMPLETED) and becomes eligible for booking.
- A statement with unresolved warnings cannot be booked.
- **Built (2026-12-22): a statement books itself.** After its lines are matched it is booked by the system, whichever way it came in (upload, email, moved from Dokumenti), if the balance rule holds, no warning is open and VorxOS says that no other statement carries the same transactions (11.5). Otherwise it stays `PARSED` and its sheet says why; resolving the last warning books it. The "Proknjiži" button remains for a statement that is bookable but still unbooked.
- **Balance rule (new, enforced in our DB):** `opening + Σ credits − Σ debits = closing`, with tolerance 0.01. If it fails, booking is blocked with "Saldo se ne slaže" even if the provider status is COMPLETED.
- **Change (decided Q-ST-02):** a booked statement can be corrected. Saving a correction re-imports the statement as a new version. The engine diffs the lines by fingerprint and reverses or rebooks only the changed lines. The current "delete and re-upload" rule (409 `already_booked`) is dropped (Q-ST-02).

## 11.5 Duplicate statements (keep the logic)
Three layers:
1. Statement level (provider pairs `SAME_FILE`, `SAME_STATEMENT`, `CONTAINED`, `OVERLAP`). The user chooses "Računaj jednom" (keep one), "Računaj oba", "Odbaci upozorenje" or "Vrati". The importer waits on open pairs and never books blind.
   - **Built (2026-12-22): VorxOS detects, we ask.** VorxOS already compares every statement with the others of the same account (amount, dates up to 3 days apart, counterparty account), which catches the views a bank prints of one month. **We have no second detector**, and the line check below stays only as the last guard. A statement in an open pair stays `PARSED`; its sheet says why and lists the other statement. If VorxOS cannot answer, nothing is booked and the question is asked again every minute.
   - The user deletes one of the two (the other then books itself), or chooses "Računaj oba" when they are different, which also dismisses the pair at VorxOS. "Računaj jednom" for an overlap, where both have lines of their own, is not built: VorxOS's API does not say which rows are shared.
   - The pairs cover the whole VorxOS account, so a pair counts only when both documents are statements of the same SP. Nothing of the others is shown or logged (11.1).
   - When a statement is deleted, the lines another statement skipped because of it are open again there.
2. Line level (our DB): a line whose fingerprint `(bank_account, posted_at, amount, normalized text)#occurrence` already exists in another live statement of the same account is skipped as `OVERLAP`. **Improvement:** if the text differs but the account, date, amount and the provider's bank reference are equal, it is also an overlap.
3. Expense or income level: handled by the matching engine (slice 12).

## 11.6 Data kept per statement and line
Statement: `sp_id, bank_account_id, provider_document_id, provider_job_id, file_name, bank_name, account_number, iban, statement_number, period_from, period_to, statement_date, currency, opening_balance, closing_balance, total_in, total_out, line_count, status (PARSED, BOOKED, SUPERSEDED, DELETED), version, uploaded_by, booked_at`.
Line: `statement_id, row_index, posted_at, value_date, direction (IN/OUT), amount (signed: out negative), currency, description, counterparty_name, counterparty_account, reference (poziv na broj, if the provider returns it), bank_reference, fee, balance_after, raw (provider JSON), fingerprint`. **Change:** keep `fee` and `balance_after` (the current importer drops them). `fee` feeds bank-fee expenses (slice 12).
Matching state lives on the line (slice 12): `resolution`, `confidence`, `decided_by`, `decided_at`, `links[]`.

## 11.7 SP bank accounts
- Each SP has one or more business accounts. Every account has a **kind**, chosen first because it decides which fields the account has (same split as the current app's payment instructions):

| Kind | Bosnian label | Currency | Required | Optional |
|---|---|---|---|---|
| `DOMESTIC` | Domaći račun (KM) | BAM only | account number (digits and dashes, stored as digits) | bank name |
| `FOREIGN` | Devizni račun (IBAN/SWIFT) | a foreign currency (EUR, USD); never BAM | IBAN, SWIFT/BIC of the bank | bank name, bank address, the local account number (helps statement attribution), an **intermediary bank** (name, address, SWIFT/BIC; once "Posrednička banka" is ticked, the name and SWIFT/BIC are required) |

- Fields: `kind, bank_name, bank_address, account_number, iban, swift, intermediary_bank_name, intermediary_bank_address, intermediary_swift, currency, is_default, is_active, origin (MANUAL, STATEMENT)`. Fields that do not belong to the kind are cleared on save (a domestic account has no IBAN, SWIFT or intermediary bank).
- Validation: IBAN is 2 letters, 2 digits and 10–30 letters/digits; SWIFT/BIC is 8 or 11 characters (6 letters, then letters/digits). Both are stored upper-case without spaces. Duplicates: the same account number, or the same IBAN, in the same currency is refused (`BANK_ACCOUNT_DUPLICATE`).
- A statement is attributed to an account by normalized account number or IBAN plus currency. The bank name is never used for this. An unknown account in an SP's statement is auto-added with `origin = STATEMENT` and shown for confirmation; its kind follows the statement currency (BAM → domestic, else foreign), and a foreign one may lack the SWIFT/BIC until the accountant completes it.
- An account added from a statement can be deleted like any other once no live statement and no issued document uses it (19, "Deleting a bank account"). Drafts that used it go back to the default account. A foreign account that has only a number can be marked inactive without IBAN and SWIFT; both are required while it is active.
- The list shows per account: the number (domestic) or the IBAN (foreign), currency, a kind chip, default/inactive chips, and the bank name; foreign rows also show SWIFT and the intermediary bank if any.
- The same accounts are offered as payment instructions on invoices (slice 17). The current app's separate `payment_instructions` and `bank_accounts` tables are merged into one.

## 11.8 Screens
- **Izvodi (SP workspace):** a list of statements (period, account, number, lines, status chip, booking summary "42 riješeno · 3 pitanja"), with filters by account, period and status. A drop zone sits at the top.
- **Statement detail:** the PDF on the left (provider signed URL) and the lines on the right. Each line has a resolution badge (slice 12 colours). Warnings are on a card at the top.
- **Transactions:** all lines across statements with search, filters (date, account, counterparty, amount range, direction, resolution) and CSV/XLSX export.
- **Duplicates** and **Za ispravku** tabs (kept).
- At firm level, **"Izvodi" overview**: per SP, the last statement period, whether the month is covered ("Pokriveno do 31.10."), and a gap detector (a missing statement number or period gap shows "Nedostaje izvod 12/2026").

## 11.9 Acceptance
- AC-11.1 Uploading 25 PDFs for 5 SPs at once never shows a rate-limit error. All jobs finish, and the queue position is visible.
- AC-11.2 A statement whose balance check fails cannot be booked, and the message names the difference ("razlika 12,40 KM"). A statement that adds up and has no open warning is `BOOKED` right after import, with no click.
- AC-11.3 Reloading the browser during processing loses nothing. The "waiting for confirmation" list is rebuilt from the server.
- AC-11.4 Correcting one amount on a booked statement changes only the bookings of that line. The activity log shows "Ispravka izvoda: stavka 14, 120,00 → 102,00".
- AC-11.5 Gap detection: an SP with statements 1-5 and 7 shows "Nedostaje izvod br. 6".
- AC-11.6 After a statement is deleted, the same file is accepted again at once. The file is gone from our storage and from VorxOS.

## 11.10 Deleting a statement (2026-12-22)
- Deleting is **permanent** and cannot be undone; the confirmation says so. The effects of its lines are reversed (12.1.6), then the lines, the statement, the PDF in our storage and everything VorxOS holds of it (file, results, corrections) are deleted. The audit log keeps who deleted what and when.
- A PDF with several statements is one file: the file and VorxOS's copy go when its last statement is deleted. Until then the same file still counts as uploaded.
- A statement that came by email: only that statement is deleted at VorxOS. Other statements and documents of the same email stay.
- If VorxOS cannot be reached, the deletion there is tried again until it succeeds; the user does not wait for it and can upload the file again meanwhile.
