# 04 · Auth and access

## 4.1 Better Auth, one user table
- **Better Auth** on our Postgres through the Drizzle adapter, called **in-process** behind our own operations (its routes are not exposed). Server-side sessions in the database, httpOnly + Secure + SameSite=Lax cookies, CSRF token on mutating requests.
- **One `user` table.** Access comes from membership rows, so one person can be an accountant of one firm and, if invited, hold another role elsewhere:
  - `firm_member (user_id, firm_id, role OWNER|ACCOUNTANT, status)`
  - `sp_user (user_id, firm_id, sp_id, status)` (the SP owner's login)
  - `platform_admin (user_id)` (no UI in the MVP; used by seeds, support tooling and CLI)
- The active context of a session is `(firm_id, role, sp_id?)`. A user with several memberships picks one in a context switcher (accountants working for two biroi are supported by the model; the UI ships a simple workspace switcher).

## 4.2 Roles and what each may do (business 01.4, extended)
| Capability | OWNER | ACCOUNTANT | sp_user |
|---|---|---|---|
| Firm profile, billing, team, assign SPs | ✔ | | |
| Onboard SP, edit SP data, set service fee | ✔ | ✔ (assigned) | |
| **Invite an SP user** | ✔ | ✔ (assigned SPs) | |
| Work in an SP workspace | ✔ all SPs | ✔ assigned | ✔ own SP only |
| Close a month, run "email all SPs" | ✔ | ✔ (own SPs) | |
| Firm settings, subscription, team, other SPs | ✔ | | ✘ |
| Edit SP bank accounts, activity type, service fee | ✔ | ✔ | ✘ (read-only) |
| Audit log | ✔ all | own actions | own SP, read-only |
- **Decided 2026-12-07:** the SP gets a full workspace for their own SP (everything an accountant can do inside that SP, except the rows marked ✘), but **only an accountant or owner can invite** them. There is no SP self-registration.
- The permission catalog (`packages/contracts/permissions`) lists atomic permissions (`invoices:write`, `statements:upload`, `matching:resolve`, `sp:edit_fee` …). Roles are defined as sets in code. A generator script emits the catalog to SQL/docs and a test fails when an operation references an unknown permission.
- **Conflict rule:** when the accountant and the SP both change the same entity, `expected_version` + the audit log decide, and every write carries `actor` so the UI can show "Izmijenio: SP / Računovođa".

## 4.3 SP invitation
1. Accountant opens the SP → "Pozovi preduzetnika" → enters email.
2. API creates an `invitation` row (kind `SP_USER`, status `PENDING`) with a 256-bit one-time token (only its SHA-256 is stored, 14-day expiry per the business spec, single use) and sends the invite through the `EmailTransport` port (Resend in production) after the transaction commits. `sp_user.user_id` is NOT NULL, so the `sp_user` row (status `ACTIVE`) is created only when the invitation is accepted; "INVITED" is derived from a pending invitation. Firm members are invited the same way (kind `MEMBER`, creating `firm_member` on acceptance).
3. SP sets a password (min 10 characters today; zxcvbn ≥ 3 deferred) and, if the firm requires it, enrolls TOTP. Status becomes `ACTIVE`.
4. Accountant can revoke, resend or disable at any time; disabling ends all sessions.
Audit events for every step; the invitation email names the firm and the accountant.

## 4.4 Passwords, 2FA, sessions
- Argon2id (64 MiB, 3 passes, 1 lane), zxcvbn ≥ 3, breached-password check optional later.
- TOTP available to everyone, **enforceable per firm** (`firm.require_2fa`); recovery codes; passkeys later (Better Auth plugin) without a model change.
- Session idle timeout `auth.session_idle_hours = 12`; absolute lifetime 30 days; "sign out everywhere".
- Rate limits and **Turnstile** captcha: sign-up, password reset, resend; login after 3 failures per account/IP.

## 4.5 Authorization checks, in order (never client-only)
1. Session valid → actor.
2. Firm match (`sp.firm_id = session.firm_id`) → also enforced by RLS as defence in depth.
3. SP access: OWNER ✔, ACCOUNTANT only if assigned, sp_user only if `sp_id` equals own.
4. Permission for the operation.
5. State-machine rules inside the service (e.g. closed month, frozen obligation).
Every denial returns 403 `FORBIDDEN` (or 404 for cross-firm ids so existence is not leaked) and is counted in metrics.

## 4.6 MCP (read-only, built last, part of the MVP)
- Endpoint `/mcp` on the api service, `@modelcontextprotocol/sdk` low-level `Server` with `StreamableHTTPServerTransport`, one server per session.
- **OAuth 2.1 + PKCE** with dynamic client registration and a consent screen in the web app; tokens are bound to the user's active context and **narrowed**: an accountant's token sees only assigned SPs, an sp_user's only their SP.
- **Only operations marked `mcp: { expose: true }` and `method: GET`-like (read) are exposed.** The generator refuses to expose a mutating operation in the MVP.
- Tools run on the `app_readonly` role inside the same scoped transaction (RLS applies), are rate-limited per token, and every call writes an audit event with `source = mcp`.
- Starter toolset: list/get SPs, monthly overview, statements and lines, review items, invoices, obligations, income book, expenses. Output is trimmed and masked (no JMBG, no full bank account numbers unless the user's role may reveal them).
- Write tools (with proposed-action confirmation, as commerce) are a post-MVP extension and need no model change.

## 4.7 Service accounts and webhooks
- Provider webhooks (Stripe, Resend, VorxOS) are verified by signature, run as a `system` actor, are idempotent on the provider event id, and write audit events.
- Workers act as `system` with the firm and SP id of the job payload; they enter `runInScope` with those ids.
