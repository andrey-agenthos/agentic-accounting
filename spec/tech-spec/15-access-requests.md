# 15 · Access requests (gated registration)

> Business rules: [business 27](../business-spec/27-access-requests-gated-registration.md). This file says how it is built. It changes 04 §4.8 (sign-up) and adds one platform table.
> Status: decided 2026-12-15, not built.

## 15.1 Shape in one paragraph
A new api module `access-requests` owns one platform-level table, `access_request`. Five public operations cover the requester form, the operator review page and the sign-up link. `auth.sign_up` gains an optional `access_token` and refuses to run without a valid one while `REGISTRATION_MODE=request`. `auth.verify_email` marks the matching request `REGISTERED`. The web app gets two public pages (`/request-access`, `/access-review`) and a changed `/signup`. There is no platform admin UI; the operator works from a tokenised link in the alert email and from a CLI.

## 15.2 Environment
Added to `apps/api/src/env.ts` (and to `deploy/railway/README.md`):

| Variable | Default | Notes |
|---|---|---|
| `REGISTRATION_MODE` | `request` | `request` \| `open`. Business `registration.mode` |
| `OPERATOR_EMAILS` | unset | Comma separated, parsed like `WEB_ORIGINS`. Unset or empty is valid: alerts are then only logged (a `warn` line at boot says so). **Not** a boot-time requirement, so an existing deployment keeps starting |
| `ACCESS_REVIEW_LINK_DAYS` | `90` | integer 1 to 365 |
| `ACCESS_RETENTION_MONTHS` | `12` | integer 1 to 120 |

The sign-up link uses the existing `INVITE_DAYS`. Rate limits are constants in the service (5 per IP per hour, 3 per email per day), like the ones in `registration.service.ts`.

The test harness passes `REGISTRATION_MODE: 'open'` in the existing registration e2e suite so it keeps testing slice 05 as written; the new suite runs with `request`.

## 15.3 Table `access_request` (migration 0030)
Platform-level: **no `firm_id`**, no RLS policy, reached only through `db.runCrossFirm` (the `app_system` role), as `email_suppression` is (migration 0015). The migration ends with `REVOKE ALL ON "access_request" FROM app_user;` and `GRANT SELECT, INSERT, UPDATE, DELETE ON "access_request" TO app_system;`. Because it has no `firm_id`, the tenant list in `packages/db/src/rls.test.ts` does not change.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | `newId()` (UUIDv7) |
| `created_at`, `updated_at` | timestamptz not null | default `now()` |
| `first_name`, `last_name` | text not null | |
| `email` | text not null | lower-case |
| `phone` | text not null | |
| `firm_name` | text not null | |
| `city` | text null | |
| `sp_count_band` | text not null | check: `'1-10','11-30','31-60','61-100','100+'` |
| `current_tool` | text null | |
| `contact_channel` | text not null | check: `'PHONE','VIBER','WHATSAPP','EMAIL'` |
| `message` | text null | |
| `locale` | text not null | `ba` \| `en` \| `sr`: the UI language at submit; emails to the requester use it |
| `consent_at` | timestamptz not null | |
| `consent_version` | text not null | `TERMS_VERSION` at submit |
| `status` | text not null default `'PENDING'` | check: `'PENDING','APPROVED','DECLINED','REGISTERED'` |
| `review_token_hash` | text not null | SHA-256 hex of the review token |
| `review_expires_at` | timestamptz not null | |
| `signup_token_hash` | text null | set on approve, cleared on decline and on registration |
| `signup_expires_at` | timestamptz null | |
| `operator_note` | text null | |
| `decided_at` | timestamptz null | last approve or decline |
| `registered_at` | timestamptz null | |
| `previous_declined_at` | timestamptz null | set on a new request whose email was declined before (business 27.4.1) |

Indexes: unique on `review_token_hash`; unique on `signup_token_hash` where not null; **unique on `email` where `status IN ('PENDING','APPROVED')`** (one open request per address, race-safe); index on `(status, updated_at)` for the retention job.

Schema file: `packages/db/src/schema/access.ts`, exported from `schema/index.ts`. Generate the migration with `pnpm --filter @sp/db db:generate`, then append the hand-written `REVOKE`/`GRANT` block with the same comment style as 0015.

## 15.4 Tokens
Same recipe as invitations (`apps/api/src/invitations/invitations.service.ts`): `randomBytes(32).toString('base64url')`, only `hashToken(token)` (SHA-256 hex) is stored, lookup by hash. Reuse the exported `hashToken`; do not write a second one.

| Token | Created | Dies |
|---|---|---|
| Review token | when the request is created | at `review_expires_at`; never rotated |
| Sign-up token | on approve and on "new link" | at `signup_expires_at`; when replaced by a new link; on decline; on registration |

Tokens travel in the request **body** of POST operations, never in an api path or query (they would land in access logs). In the web app they are in the page URL (`?token=`, `?access=`), as the invitation token already is.

## 15.5 Operations (`packages/contracts/src/access-requests.ts`)
All `scope: 'public'`, registered with `r.public(...)` in `access-requests.operations.ts`. None is exposed to MCP.

| Name | Method, path | Body | Output | Errors |
|---|---|---|---|---|
| `platform.public_config` | GET `/public-config` | none | `{ registration_mode: 'request' \| 'open' }` | none |
| `access_requests.submit` | POST `/access-requests` | `AccessRequestSchema` (15.5.1) | `{ ok: true }` | `VALIDATION_FAILED`, `RATE_LIMITED`, `CAPTCHA_REQUIRED`, `CAPTCHA_FAILED` |
| `access_requests.review_preview` | POST `/access-requests/review/preview` | `{ token }` | `AccessReviewSchema` (15.5.2) | `ACCESS_LINK_INVALID`, `RATE_LIMITED` |
| `access_requests.decide` | POST `/access-requests/review/decide` | `{ token, action: 'APPROVE' \| 'DECLINE' \| 'NEW_LINK', note?: string (max 1000) }` | `AccessReviewSchema` plus `signup_link: string \| null` | `ACCESS_LINK_INVALID`, `INVALID_STATE`, `RATE_LIMITED` |
| `access_requests.signup_preview` | POST `/access-requests/signup/preview` | `{ token }` | `{ first_name, last_name, email, expires_at }` | `ACCESS_LINK_INVALID`, `RATE_LIMITED` |

New error codes in `packages/contracts/src/errors.ts`: `ACCESS_LINK_INVALID` (404) and `REGISTRATION_CLOSED` (403), each with `errors.<CODE>` messages in `ba` and `en`.

### 15.5.1 `AccessRequestSchema`
`first_name`, `last_name` (trim, 1 to 100) · `email` (trim, lower-case, max 254, email) · `phone` (trim, 6 to 40, `/^[0-9 +/()-]+$/`) · `firm_name` (trim, 1 to 200) · `city` (optional, max 100) · `sp_count_band` (enum, exported as `SP_COUNT_BANDS`) · `current_tool` (optional, max 200) · `contact_channel` (enum, exported as `CONTACT_CHANNELS`) · `message` (optional, max 1000) · `locale` (`ba` \| `en` \| `sr`) · `consent` (`z.literal(true)`) · `captcha_token` (optional, as in `SignUpSchema`) · `website` (optional string, max 200: the trap field). Error messages are message keys, as in `auth.ts`.

### 15.5.2 `AccessReviewSchema`
`{ id, status, created_at, first_name, last_name, email, phone, firm_name, city, sp_count_band, current_tool, contact_channel, message, operator_note, decided_at, registered_at, previous_declined_at, signup_expires_at }`. Never contains a token or a hash.

### 15.5.3 Change to `auth.sign_up`
`SignUpSchema` gains `access_token: z.string().min(1).max(200).optional()`; the operation's errors gain `REGISTRATION_CLOSED` and `ACCESS_LINK_INVALID`.

### 15.5.4 Change to `auth.me` (wizard prefill, business R-27.23a)
`MeSchema` gains `firm_prefill: z.object({ name: z.string(), phone: z.string(), city: z.string().nullable() }).nullable()`. It is non-null only when the user has **no context at all** (`contexts` is empty) and a `REGISTERED` request exists whose `email` equals the user's email (newest by `registered_at`). In every other case it is `null`. No new operation: `me` is already loaded before the wizard renders, so the values can be plain form defaults.

## 15.6 Service behaviour (`access-requests.service.ts`)
Every database call is `ctx.db.runCrossFirm('<reason>', ...)`. Each new call site is added to the allowlist test that lists `runCrossFirm` uses.

**submit**
1. Captcha gate (`security.gate.check('always', ...)`), then rate limits: `access:ip:<ip>` 5 per hour, `access:email:<email>` 3 per 24 hours. Over the limit: `RATE_LIMITED`.
2. If `website` is non-empty: return `{ ok: true }` and do nothing else.
3. In one transaction, under `pg_advisory_xact_lock(hashtextextended('access:<email>', 0))`:
   - a **verified** `user` with this email exists → no row; after commit send the "already have an account" mail;
   - an open request is `PENDING` → update its form fields and `updated_at`; send nothing;
   - an open request is `APPROVED` → new sign-up token and `signup_expires_at`; after commit send the approval mail again;
   - otherwise → insert a `PENDING` row with a new review token (`previous_declined_at` = `decided_at` of the newest `DECLINED` row for this email, if any); after commit send the operator alert and the requester confirmation.
4. Always return `{ ok: true }`. Mail is sent after the transaction commits; a mail failure is logged at `error` and swallowed. Each new request also logs one `info` line with the review link.

**review_preview**: rate limit `access:review:ip:<ip>` 30 per 15 minutes. Look up by `hashToken(token)` with `review_expires_at > now()`; not found → `ACCESS_LINK_INVALID`. Read-only.

**decide**: same lookup and rate limit, row locked `FOR UPDATE`.
| Action | Allowed from | Effect |
|---|---|---|
| `APPROVE` | `PENDING`, `DECLINED` | `status = APPROVED`, new sign-up token, `signup_expires_at = now() + INVITE_DAYS`, `decided_at = now()`. If another open request already exists for the email (possible when approving an old declined row) → `INVALID_STATE` |
| `NEW_LINK` | `APPROVED` | new sign-up token and expiry |
| `DECLINE` | `PENDING`, `APPROVED` | `status = DECLINED`, sign-up token and expiry cleared, `decided_at = now()` |
Any other combination, and every action on `REGISTERED` → `INVALID_STATE`. `note`, when present, replaces `operator_note`. `APPROVE` and `NEW_LINK` send the approval mail after commit and return `signup_link` (`<WEB_ORIGINS[0]>/signup?access=<token>`); `DECLINE` returns `signup_link: null` and sends nothing.

**signup_preview**: rate limit as review. Valid when `status = 'APPROVED'`, hash matches, `signup_expires_at > now()`. Anything else → `ACCESS_LINK_INVALID` (one error for wrong, expired, used and revoked).

**Used by registration** (exported methods, called from `RegistrationService`):
- `requireSignupAccess(tx, token, email)`: same validity check as `signup_preview`, inside the sign-up transaction; no valid row → `ACCESS_LINK_INVALID`; row email ≠ sign-up email → `VALIDATION_FAILED` on field `email` with key `signup.err_email_mismatch`.
- `markRegistered(db, email)`: `UPDATE access_request SET status='REGISTERED', registered_at=now(), signup_token_hash=NULL, signup_expires_at=NULL WHERE email=$1 AND status='APPROVED' RETURNING ...`; when a row was updated, send the operator the "finished registration" mail.

**Retention** `purgeOld(db, now)`: deletes rows with `status = 'DECLINED'`, and rows with `status = 'APPROVED'` whose `signup_expires_at < now()`, when `updated_at` is older than `ACCESS_RETENTION_MONTHS`. Registered as a repeatable job in the module, like `auth.cleanup_unverified` in `registration.module.ts`: name `access.purge_old`, cron `23 3 * * *`, tz `Europe/Sarajevo`.

**Logging**: one structured `info` line per event, like `auth.signed_up`: `access.requested`, `access.updated`, `access.approved`, `access.link_reissued`, `access.declined`, `access.registered`. Fields: request id, email **domain** only, ip, `request_id`. The firm-scoped audit table is not used: no firm exists yet.

## 15.7 Changes to registration (`registration.service.ts`)
- `signUp`: when `env.REGISTRATION_MODE === 'request'` and `input.access_token` is missing → `AppError('REGISTRATION_CLOSED')`, before the captcha and rate-limit checks. When a token is present (either mode) call `requireSignupAccess` inside the existing transaction, right after the advisory lock. The rest is unchanged.
- `verify`: after the code is accepted and the cookies are set, call `markRegistered(ctx.db, input.email)`. A failure there is logged and does not fail the verification.
- `changeEmail`: when an `APPROVED` request exists for `input.email` → `AppError('INVALID_STATE')` (business R-27.22).
- `onboardingState` (the extras of `auth.me`): also returns `firm_prefill`, read in the same `runCrossFirm` transaction through a new service method `prefillFor(tx, email)` of the access-requests service. Skip the query when the user already has a context. The type `OnboardingState` and the place that builds the `me` response gain the field.
- Invitation acceptance (`invitations.service.ts`) is not touched.

## 15.8 Mail (`packages/email`, sent with `deliverMail`)
Five composers in `templates.ts`, following `invitationEmail` (subject and body from message keys, `userBlocks`, `para`); plain layout, no new React Email component needed.

| Composer | To | Locale | Category | Keys (`email.access_*`) |
|---|---|---|---|---|
| `accessRequestAlertEmail` | each `OPERATOR_EMAILS` | `ba` | `access_alert` | `alert_subject`, `alert_body` (all fields, review link) |
| `accessRequestReceivedEmail` | requester | request `locale` | `access_received` | `received_subject`, `received_body` |
| `accessApprovedEmail` | requester | request `locale` | `access_approved` | `approved_subject`, `approved_body` (sign-up link, expiry date) |
| `accessAlreadyRegisteredEmail` | requester | request `locale` | `access_exists` | `exists_subject`, `exists_body` (sign-in link) |
| `accessRegisteredAlertEmail` | each `OPERATOR_EMAILS` | `ba` | `access_alert` | `registered_subject`, `registered_body` |

Mails to the requester set `reply-to` to the first `OPERATOR_EMAILS` address when one exists (extend the mail type if it has no reply-to field yet). The alert goes through a small function `alertOperators(...)` in the module so a second channel can be added behind it later.

## 15.9 CLI (`apps/api/src/cli/access.ts`)
Scripts in `apps/api/package.json`, same runner as `db:seed:dev`:
- `access:list [status]` prints id, status, created, name, firm, email, phone.
- `access:approve <email>` approves the open or newest declined request and prints the sign-up link.
- `access:decline <email>`.
- `access:delete <email>` deletes every request of that email (business R-27.27).
They call the same service methods as the operations, so the rules cannot drift.

## 15.10 Web (`apps/web`)
- `src/api/access.ts`: one function per operation, as `src/api/auth.ts`.
- `src/features/access/request-access-page.tsx` and `src/features/access/access-review-page.tsx`; thin routes `src/routes/request-access.tsx` and `src/routes/access-review.tsx`. Both paths join `PUBLIC_PATHS` in `src/routes/__root.tsx`.
- Both pages use `AuthLayout`. Forms: React Hook Form + `zodResolver(AccessRequestSchema)`. Controls only from `@sp/ui` (`Field`, `Input`, `Select`, `Textarea`, `Checkbox`, `Button`); if `Textarea` is missing in `@sp/ui`, add it there first. The trap field is a visually hidden `Input` with `tabIndex={-1}` and `autoComplete="off"`.
- State in the URL: the confirmation is `/request-access?sent=1`; the review page reads `?token=`; sign-up reads `?access=`.
- `public_config` is one query (`['public-config']`, `staleTime: Infinity`).
- **Sign-in page**: in `request` mode the bottom link reads `login.request_access` and goes to `/request-access`; in `open` mode it is unchanged.
- **`/signup`**: `open` mode without `?access=` → unchanged. `request` mode without `?access=` → redirect to `/request-access`. With `?access=` (either mode) → call `signup_preview`; on success prefill the form, render the email `Input` read-only, send `access_token` with `signUp`; on `ACCESS_LINK_INVALID` show the "link no longer valid" state with a button to `/request-access`.
- **`/verify`**: the "change email" control is hidden when the user arrived from a sign-up link (carry `access=1` in the search params from `/signup`).
- **Firm wizard step 1** (`src/features/onboarding/onboarding-page.tsx`): in the `defaultValues` branch used when no firm exists yet, `name`, `phone` and `city` come from `me.firm_prefill` (empty string when it is `null`); `email` stays `me.user.email`; `jib`, `address`, `municipality` stay empty. The branch used when a firm exists is not changed. No effect, no `reset`, no extra query.
- **Review page**: a definition list of the request, a status badge from the existing status tokens, the note `Textarea`, and the buttons allowed for the state (15.6 table). After `APPROVE` or `NEW_LINK` it shows `signup_link` read-only with a copy button and the expiry date. `REGISTERED` is read-only.
- Messages: every string is a key in `packages/messages/src/ba.registration.ts` and `en.registration.ts` under `access_request.*`, `access_review.*`, `email.access_*`, `login.request_access`, `signup.err_email_mismatch`, `signup.link_invalid_*`, `errors.ACCESS_LINK_INVALID`, `errors.REGISTRATION_CLOSED`.

## 15.11 Security notes
- The review token is a bearer credential for approving one request. It can do nothing else, expires, and is useless after `REGISTERED`. The operator mailbox is therefore the trust boundary; a platform-admin sign-in replaces it when an admin UI exists.
- Approval is a POST from the page, never a GET, so link prefetching by mail clients cannot approve (business R-27.16).
- `submit` gives the same answer for every email, so it cannot be used to find out who has an account. The cost is one outbound mail per request, bounded by the rate limits.
- The server enforces the mode (`REGISTRATION_CLOSED`); the web redirect is only convenience.

## 15.12 Tests
`apps/api/src/access-requests/access-requests.e2e.test.ts` (harness with `REGISTRATION_MODE: 'request'`, `CAPTCHA_DRIVER: 'stub'`, `OPERATOR_EMAILS` set), one test per acceptance criterion AC-27.1 to AC-27.11 (AC-27.4a included: `GET /me` after verification returns `firm_prefill`, and returns `null` after `firm.create` and for a user who signed up in `open` mode), reading the links out of `h.mail` as the registration suite reads the code. Plus: contract tests for the new schemas in `packages/contracts`, template tests in `packages/email`, and the messages check. AC-27.12 is the existing registration suite running with `REGISTRATION_MODE: 'open'`. AC-27.13 is a browser pass recorded in `docs/ui-verification.md`.

## 15.13 Build order
1. Contracts and error codes. 2. Schema and migration 0030. 3. Env. 4. Service, operations, module, mail composers, messages. 5. Registration changes. 6. API tests green. 7. CLI. 8. Web api module, pages, sign-in and sign-up changes. 9. Browser pass in `ba` and `en`, desktop and phone. 10. `deploy/railway/README.md`, `STATUS.md`, `pnpm check`.
