# 10 · Testing, CI, observability, definition of done

## 10.1 Test pyramid
| Level | Tool | What |
|---|---|---|
| Unit (pure) | Vitest | `packages/domain`: every RS formula, due-date and holiday shifts, proration by days, matching scorer, money rounding, format functions. Tables of cases taken from the business spec and the accountant's sign-off examples. Target 100% branch coverage of `packages/domain` |
| Integration | Vitest + Testcontainers (real Postgres 17 with RLS applied, Redis) | Operations end to end through Fastify `inject`, repositories, outbox relay, queue processors, filter compiler, config `asOf` lookups |
| Tenancy | Testcontainers | Catalog test (RLS on every table), isolation tests per SP-owned table, sp_user restriction, ACCOUNTANT assignment, cross-firm id returns 404 |
| Contract | Vitest | Registry ↔ OpenAPI ↔ generated client in sync; list definitions vs operation allowlists; message catalogs `ba`/`en` parity |
| Component | Vitest + Testing Library + user-event + MSW (handlers generated from contracts) | Behaviour hooks, forms, DataGrid behaviours (keyboard, resize, persistence with fake adapter), FilterBuilder editors |
| Accessibility | axe-core in component and E2E tests | Grid, review queue, dialogs |
| E2E | Playwright against a seeded stack | Business acceptance criteria per slice; golden path "issue invoice → upload statement → auto-match → income book → month close → obligations email" |
| Golden files | Vitest | PDF text/positions for each form, slips, invoice; XML against the authority schema |
| Visual | Playwright screenshots | 09 §9.5 |
| Load (pre-release) | k6 | Monthly overview 100 SPs < 2 s; 200-line match < 5 s without AI; email run 100 SPs < 5 min; activity search < 100 ms |

Rules: every business acceptance criterion (AC-x.y) maps to at least one automated test named with its id. External services (VorxOS, Resend, Stripe, Anthropic, R2) are faked at the **port** level in tests; one nightly job runs a smoke test against real sandbox accounts.

## 10.2 CI (GitHub Actions + Turborepo cache)
Jobs on every PR: `format:check`, `lint --max-warnings 0` (includes FE rules, boundaries, no-literals, Figure rule, no-native-controls, no-localStorage-outside-adapter, no-float-money), `typecheck`, unit + integration (Testcontainers), contract checks, `messages:check`, migration check (no destructive change without expand/contract), build, Playwright E2E on a Railway PR environment. `main` deploys to staging; production deploy is a manual promotion with migration run as a Railway release command (migrations run before the new `api`/`worker` start; they are backward compatible with the previous release).

## 10.3 Observability
- **Logs:** pino JSON from api and worker to Railway logs, always with `request_id`, `trace_id`, `firm_id`, `sp_id`, `actor`; no personal data (JMBG, account numbers, names) in logs: a serializer redacts known fields.
- **Sentry** in web, api, worker: errors, performance traces, release health; trace context propagated through job data and SSE-triggering events.
- **Metrics/alerts (MVP minimum):** failed jobs per queue, VorxOS queue depth and age, matching auto-resolve rate, review queue age, email bounce rate, API p95, outbox lag. Alerts to the platform admin by email/Sentry.
- **Product telemetry for business M-1…M-4:** events for time-in-monthly-checklist, auto-resolved share, reversed auto decisions (`decision.reversed`), email-run duration, stored in Postgres (`metric_event`), no third-party analytics in the MVP.

## 10.4 Security checks in CI and release
Dependency audit and lockfile review, secret scanning, `eslint-plugin-security` on the api, OWASP ZAP baseline against staging weekly, CSP and security headers on the SPA host, CORS allowlist for the web origin only, upload hook coverage test, RLS catalog test (blocking).

## 10.5 Definition of done (per slice)
Migration + RLS policies + catalog test green · operations in the registry with permissions and audit · events through the outbox · list definitions for every list, using the DataGrid · messages in `ba` and `en` · figures via the Figure family · business acceptance criteria as tests · accessibility check on new screens · `pnpm check` green · docs of any new decision recorded in 90.

## 10.6 Working agreements for AI-built slices (as commerce)
- Root `CLAUDE.md` states the hard rules (index §Hard rules) and the "before you build a slice" reading list (this folder + the business slice).
- `apps/web/CLAUDE.md` states the five principles (06 §6.1) and the DataGrid rule.
- A PostToolUse hook runs ESLint on each edited `.ts/.tsx` file and returns errors to the agent.
- `/code-review` on every PR checks FE rules and the 06 §6.11 checklist.
- Build order follows the business index (01…24); MCP read-only is the last slice.
