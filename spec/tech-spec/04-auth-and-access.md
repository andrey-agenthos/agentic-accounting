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
- Endpoint `POST /api/mcp` on the api service (under `/api` because the web server proxies only that to the api), `@modelcontextprotocol/sdk` low-level `Server` with `StreamableHTTPServerTransport`, stateless, one server per request. The public URL is `https://<web domain>/api/mcp`.
- **OAuth 2.1 + PKCE** with dynamic client registration and a consent screen in the web app; tokens are bound to the user's active context and **narrowed**: an accountant's token sees only assigned SPs, an sp_user's only their SP. Built as our own layer (`apps/api/src/oauth`), not a Better Auth plugin, because Better Auth's routes are never mounted:
  - Discovery: `/.well-known/oauth-authorization-server` (RFC 8414; also answered at `/openid-configuration`) and `/.well-known/oauth-protected-resource[/api/mcp]` (RFC 9728). The issuer is `API_BASE_URL` (the web origin); nginx and the Vite dev server proxy these paths to the api. A 401 from `/api/mcp` carries `WWW-Authenticate: Bearer resource_metadata=…`.
  - `POST /api/oauth/register` (RFC 7591): public clients only (`token_endpoint_auth_method: none`, no secret); redirect URIs must be https, http on a loopback host (any port at use, RFC 8252), or a native app's private-use scheme; never javascript/data/file or a fragment.
  - Authorization endpoint `/oauth/authorize` is a page of the web app: the user signs in there if needed, sees the client name, the origin it returns to, that access is read only and masked, picks one context (firm as OWNER/ACCOUNTANT, or one SP as its user) and allows or denies. A bad request (unknown client, unregistered redirect, no S256 challenge, other scope or resource) is shown on the page and never redirected. Allow returns `code`, `state` and `iss` (RFC 9207); deny returns `error=access_denied`.
  - `POST /api/oauth/token` (form or JSON): `authorization_code` with PKCE S256 only, the code single use (deleted before it is checked, so a failed attempt burns it), 10 minutes; `refresh_token` with rotation, and a reused refresh token revokes the whole grant. Access tokens are opaque (`spa_…`), 1 hour; refresh tokens (`spr_…`) 30 days. `POST /api/oauth/revoke` (RFC 7009): a refresh token ends its grant, an access token only itself.
  - Tables `oauth_client`, `oauth_code`, `oauth_grant`, `oauth_token`: global like the auth tables (resolved before a firm is known, reached through `authDb()`), codes and tokens stored as SHA-256 only. The grant's bound context is `context_firm_id`/`context_sp_id`; every MCP call checks it again against the live memberships, so leaving a firm or losing the SP ends access at once.
  - Register and token share the per-IP sign-in rate limit. The web session is a cookie only (no Better Auth bearer plugin), and `/api/mcp` accepts no session in any form.
  - Account page, tab "Connected apps": the live grants (client, firm or SP, connected, last used) with revoke. Granting and revoking write `oauth.granted` / `oauth.revoked` audit events in the bound firm.
- **Only operations marked `mcp: { expose: true }` and `method: GET`-like (read) are exposed.** The generator refuses to expose a mutating operation in the MVP.
- Tools run on the `app_readonly` role inside the same scoped transaction (RLS applies), are rate-limited per token, and every call writes an audit event with `source = mcp`.
- Starter toolset: list/get SPs, monthly overview, statements and lines, review items, invoices, obligations, income book, expenses. Output is trimmed and masked (no JMBG, no full bank account numbers unless the user's role may reveal them).
- Masking (built, `apps/api/src/mcp/mcp.mask.ts`), applied to every tool output by field name and keeping the last four characters: `jmbg` always; a `*tax_id` that is a JMBG (13 digits, valid control digit, first digit 0-3) always, a company JIB stays; `counterparty_account` (a third party's account) always; the SP's own `account_number` and `iban` unless the role has `bank_accounts:read`. A new output field that carries one of these needs a name the masker knows, or a rule added there.
- A read whose handler provisions rows on first use (default settings row, seeded categories, the monthly credit grant) declares an idempotent `provision` step on its binding (`r.scoped(op, handler, { provision })`). The MCP executor runs it in its own transaction after the access check, then the handler in the READ ONLY one. The HTTP pipeline ignores it.
- Rate limit: `MCP_RATE_LIMIT_PER_MIN` requests per user per minute (default 120), counted per HTTP request, in process until Redis exists.
- Tests: `mcp.e2e.test.ts` has one call per exposed tool and fails when a flagged read has none, and asserts that no output contains a JMBG or a third party's account in full; it gets its tokens through the real OAuth flow (`test/oauth-flow.ts`). `oauth.e2e.test.ts` covers discovery, registration rules, the consent operations, code and PKCE checks, refresh rotation and reuse, revocation, context narrowing and connected apps.
- Write tools (with proposed-action confirmation, as commerce) are a post-MVP extension and need no model change.

## 4.7 Service accounts and webhooks
- Provider webhooks (Stripe, Resend, VorxOS) are verified by signature, run as a `system` actor, are idempotent on the provider event id, and write audit events.
- Workers act as `system` with the firm and SP id of the job payload; they enter `runInScope` with those ids.

## 4.8 Owner sign-up, email OTP and Google (decided 2026-12-07)
Business 05 §5.1 is the product view; this is the design.
> **Changed by [15](15-access-requests.md) (decided 2026-12-15):** `auth.sign_up` takes an optional `access_token` and answers `REGISTRATION_CLOSED` without a valid one while `REGISTRATION_MODE=request` (the default). `auth.verify_email` marks the access request `REGISTERED`. `auth.change_email` is refused for a sign-up that came through a sign-up link.
- **Sign-up is our own operation** (`auth.sign_up`, public, Turnstile-protected, rate limited per IP and email). It calls Better Auth in-process; `emailAndPassword.disableSignUp` stays `true` for Better Auth's own routes, which are still not mounted. Only this operation, invitation acceptance and the Google callback create users.
- **Username:** Better Auth `username` plugin (column `username` + `display_username`, unique, normalised to lower case, 3 to 30 characters of `a-z0-9._`). Sign-in takes `identifier` (email or username) and password. Invited users get a username generated from their email and may change it in settings.
- **Email verification by OTP:** Better Auth `emailOTP` plugin with `otpLength: 6`, `expiresIn: 600`, `allowedAttempts: 5`, `storeOTP: 'hashed'`, `sendVerificationOnSignUp: true`. Operations `auth.verify_email` (email + code) and `auth.resend_code` (60 s cooldown, 5 per hour per email, Turnstile). The mail goes through the `EmailTransport` port after commit. `requireEmailVerification` is on: an unverified user cannot sign in, and a correct code creates the session. Codes are compared in constant time and a wrong attempt is audited with the IP.
- **Unverified cleanup:** a repeatable BullMQ job deletes users with `email_verified = false` older than 24 h that own nothing. Signing up again with an address that has an unverified account replaces that account (new password, new code) instead of failing.
- **Google:** Better Auth `socialProviders.google`, scopes `openid email profile`. Account linking is on with `trustedProviders: ['google']` and links only on a **verified** provider email. Behaviour by case:
  - unknown email from the **sign-up** page: create user (email verified, no password, username generated), then wizard;
  - unknown email from the **sign-in** page: no user is created, the page says there is no account and links to sign-up;
  - existing user with the same email: link and sign in;
  - invited but not yet accepted email: sign in goes to the invitation (Google does not bypass acceptance).
  Terms acceptance is recorded on sign-up before the redirect to Google (the button is disabled until ticked). No other providers in the MVP.
- **Firm creation moves out of sign-up:** `user` exists without any `firm_member`. `firm.create` (wizard step 1) inserts `firm` and `firm_member(role OWNER, status ACTIVE)` and the trial row in one transaction. `GET /me` returns `{ user, active: null, pending_invitations }` for a user with no context, and the web app routes that to the wizard (or the invitation) instead of the current "context required" message.
- **Rate limits and audit:** sign-up, resend and verify share the rules in 4.4; every step writes an audit event (`auth.signed_up`, `auth.email_verified`, `auth.google_linked`, `firm.created`).

