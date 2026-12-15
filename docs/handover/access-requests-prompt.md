# Handover prompt: build access requests (gated registration)

Copy everything below the line into a new session opened in this repository.

---

You are building one feature in an existing monorepo: **access requests (gated registration)**. Public sign-up gets switched off by default. An accountant fills a "request access" form, the platform operator gets an alert email with a review link, approves on a small page, and the accountant receives a personal sign-up link that opens the existing sign-up form.

The feature is fully specified. Your job is to implement the spec exactly, not to design. When the spec and this prompt disagree, the spec wins; tell me about the disagreement in your final report.

## 1. Read these first, in this order, completely

1. `CLAUDE.md` (repo rules; they are mandatory)
2. `spec/business-spec/27-access-requests-gated-registration.md` (what it must do; the acceptance criteria AC-27.1 to AC-27.13 are your definition of done)
3. `spec/tech-spec/15-access-requests.md` (how to build it: table, operations, service rules, web pages, tests, build order)
4. `spec/business-spec/05-firm-registration-team-and-sp-onboarding.md` §5.1 and `spec/tech-spec/04-auth-and-access.md` §4.8 (the existing sign-up you are changing)
5. `spec/tech-spec/11-ui-conventions.md` (before touching any screen)

Then read the code you will copy patterns from. Do not write anything before you have read these:

| To learn | Read |
|---|---|
| How an operation is declared | `packages/contracts/src/auth.ts` |
| How public operations are registered | `apps/api/src/registration/registration.operations.ts` |
| Service style, rate limits, captcha gate, advisory lock, logging, mail after commit | `apps/api/src/registration/registration.service.ts` |
| Module wiring and a repeatable job | `apps/api/src/registration/registration.module.ts` |
| One-time tokens (`hashToken`, `randomBytes`), link building | `apps/api/src/invitations/invitations.service.ts` |
| A platform table with no firm, and its grants | `packages/db/drizzle/0015_email_events.sql` and the matching file in `packages/db/src/schema/` |
| Mail composers | `packages/email/src/templates.ts` (`invitationEmail`) |
| Sending mail | `deliverMail` in `apps/api/src/platform/email.ts` |
| E2E test style and reading mail in tests | `apps/api/src/registration/registration.e2e.test.ts`, `apps/api/src/test/harness.ts` |
| A public web page with a form | `apps/web/src/features/auth/signup-page.tsx`, `login-page.tsx`, `auth-layout.tsx` |
| A page that works from a token in the URL | `apps/web/src/features/invite/invite-page.tsx` |
| Web data functions | `apps/web/src/api/auth.ts` |
| Public routes | `apps/web/src/routes/__root.tsx` (`PUBLIC_PATHS`), `apps/web/src/routes/signup.tsx` |
| Message catalogs | `packages/messages/src/ba.registration.ts`, `en.registration.ts` |

## 2. Setup

- Use Node 24 for every command: `export PATH=$HOME/.nvm/versions/node/v24.23.0/bin:$PATH`. The default Node 22 crashes the database tests.
- Start Postgres: `docker compose up -d postgres`.
- Work on a new branch: `git checkout -b access-requests`. Do not commit to `main`. Do not push. Do not open a pull request. Do not deploy.

## 3. Build in this order (tech 15 §15.13). Finish and check each step before the next.

**Step 1: contracts.** Create `packages/contracts/src/access-requests.ts` with the schemas and five operations of tech 15 §15.5; export it from `packages/contracts/src/index.ts` the same way the other files are exported. Add `access_token` to `SignUpSchema` and the two new errors to `authSignUp`. Add error codes `ACCESS_LINK_INVALID` (404) and `REGISTRATION_CLOSED` (403) in `packages/contracts/src/errors.ts`, copying how an existing code is defined. Check: `pnpm --filter @sp/contracts test` and `pnpm typecheck`.

**Step 2: database.** Create `packages/db/src/schema/access.ts` with the `access_request` table exactly as tech 15 §15.3 (columns, checks, the four indexes). Export it from `packages/db/src/schema/index.ts`. Run `pnpm --filter @sp/db db:generate`. The new file must be numbered `0030`. Open it and append the hand-written `REVOKE` / `GRANT` block from §15.3. Do not edit any older migration. Check: `pnpm --filter @sp/db db:migrate` then `pnpm --filter @sp/db test`. The table list inside `packages/db/src/rls.test.ts` must **not** change; if that test now fails, you added a `firm_id` column by mistake.

**Step 3: environment.** Add the four variables of tech 15 §15.2 to `apps/api/src/env.ts`. `OPERATOR_EMAILS` is optional and must never stop the process from starting.

**Step 4: api module.** Create `apps/api/src/access-requests/` with `access-requests.service.ts`, `access-requests.operations.ts`, `access-requests.module.ts`, and register the module where `RegistrationModule` is registered (`apps/api/src/app.module.ts`). Implement the service exactly as tech 15 §15.6, including the state table for `decide`. Add the five mail composers of §15.8 to `packages/email/src/templates.ts` and every message key in **both** `ba.registration.ts` and `en.registration.ts`. Take the Bosnian wording from business 27 where it is quoted; write the rest in the same tone.

**Step 5: registration changes.** Make the changes of tech 15 §15.7 in `registration.service.ts` (sign-up, verify, change-email, and `firm_prefill` in `onboardingState`) and nothing else in that file. Add `firm_prefill` to `MeSchema` (tech 15 §15.5.4) and to the place that builds the `auth.me` response. In `registration.e2e.test.ts`, add `REGISTRATION_MODE: 'open'` to the env passed to `startHarness`, so those tests keep testing open sign-up.

**Step 6: api tests.** Create `apps/api/src/access-requests/access-requests.e2e.test.ts` with one test per acceptance criterion AC-27.1 to AC-27.11, named with the criterion id. Start the harness with `REGISTRATION_MODE: 'request'`, `CAPTCHA_DRIVER: 'stub'`, `RATE_LIMIT: 'on'` and `OPERATOR_EMAILS: 'operator@example.test'`. Read links out of `h.mail`, as the registration suite reads the code. Check: `pnpm --filter @sp/api test`. All suites green, including the old registration suite.

**Step 7: CLI.** `apps/api/src/cli/access.ts` plus the four scripts of tech 15 §15.9 in `apps/api/package.json`. The CLI calls the service; it holds no rules of its own.

**Step 8: web.** Follow tech 15 §15.10 line by line: `src/api/access.ts`, the two pages in `src/features/access/`, the two thin route files, `PUBLIC_PATHS`, the sign-in link, the `/signup` behaviour, the `/verify` change, and the firm wizard prefill. The wizard change is three default values in `apps/web/src/features/onboarding/onboarding-page.tsx` and nothing more: do not add an effect, a `reset` call or a new query there.

**Step 9: look at it in a browser.** Start the api (`pnpm --filter @sp/api start`) and the web app (`pnpm --filter @sp/web dev`). Walk the whole flow yourself: submit a request, take the review link from the api log, approve, open the sign-up link, sign up, enter the code from the log, reach the firm wizard and confirm step 1 shows the firm name, phone and city from the request. Repeat at phone width (375 px) and in English. Record what you opened in `docs/ui-verification.md` in the format already used there.

**Step 10: finish.** Add the new variables to the table in `deploy/railway/README.md`. In `STATUS.md`, change row 22 from "Not started" to the honest state using the status rules at the top of that file (with `EMAIL_DRIVER=log` it is a **Stub**, not Done). Run `pnpm check`; it must be green with zero lint warnings.

## 4. Rules you must not break

1. English in all code, file names, identifiers and comments. Bosnian only in the `ba` catalog.
2. No visible string in JSX or in the api: every string is a message key present in both `ba` and `en`.
3. Controls only from `@sp/ui` (`Field`, `Input`, `Textarea`, `Select`, `Checkbox`, `Button`, `PasswordInput`). No native `<select>`, `<textarea>`, `<input type="checkbox">`. Never import Radix in `apps/web`.
4. Forms use React Hook Form with `zodResolver` and the schema from `@sp/contracts`. No second copy of validation rules in the web app.
5. Page state lives in the URL: `?sent=1`, `?token=`, `?access=`. Not in component state.
6. No hand-written HTTP routes. Every endpoint is an operation defined in `packages/contracts` and registered through the registry.
7. Database access only through `ctx.db.runCrossFirm('<reason>', ...)` for this feature (the table has no firm). No pool, no raw `pg`. If a test lists the allowed `runCrossFirm` call sites (search the test files for `runCrossFirm`), add yours to it.
8. Tokens: 256 random bits, only the SHA-256 hash stored, sent to the api in the POST **body**. Reuse `hashToken` from the invitations service. A token or hash never appears in an operation output, except `signup_link` returned by `decide`.
9. `access_requests.submit` returns `{ ok: true }` for every valid input, whatever the email's state. Never reveal whether an email is known.
10. `review_preview` and `signup_preview` never change data. Approval happens only in `decide`.
11. Mail is sent after the transaction commits. A mail failure is logged and never fails the request.
12. Do not touch invitation acceptance (`invitations.service.ts`) or sign-in. In the firm wizard change only the three default values of step 1.
13. Do not add anything from business 27 §27.11 ("Not in this version"): no list screen, no reminders, no Telegram or Slack, no demo link, no decline email.
14. Do not add dependencies. Everything needed is already installed.
15. Do not change files under `spec/`. If you think the spec is wrong or incomplete, stop and ask.

## 5. When you are unsure

- A pattern question ("how do I do X here?"): find the closest existing code from the table in section 1 and copy its approach.
- A rule question the two spec files do not answer: stop and ask me. Do not guess and do not invent behaviour.
- A failing check you cannot fix in three attempts: stop, show me the exact output, and say what you tried.

## 6. Done means

- [ ] Every acceptance criterion AC-27.1 to AC-27.11, and AC-27.4a, has a passing api test named after it.
- [ ] AC-27.12: the old registration suite passes with `REGISTRATION_MODE: 'open'`.
- [ ] AC-27.13: you opened all three screens (`/request-access`, `/access-review`, `/signup?access=`) in `ba` and `en`, at desktop and phone width, and recorded it.
- [ ] `pnpm check` is green.
- [ ] `STATUS.md` and `deploy/railway/README.md` are updated.
- [ ] Work is committed on the `access-requests` branch, not pushed.

## 7. Final report (write this to me at the end)

1. What you built, as a list of files created and files changed.
2. The output of `pnpm check` (last lines) and the test counts.
3. Each acceptance criterion with pass or fail.
4. Anything you could not do, skipped, or were unsure about, stated plainly. A skipped item reported honestly is fine; a skipped item reported as done is not.
5. Any place where the spec and the existing code disagreed, and what you did.
